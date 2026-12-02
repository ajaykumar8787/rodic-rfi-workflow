import { DbClient } from '../db/client';
import {
  formatChainage,
  formatLinearRange,
  fromLinearMeters,
  intervalsOverlap,
  parseChainage,
  RealignmentEquation,
  toLinearMeters,
} from '../domain/chainage';
import {
  computePartialSplit,
  getApprovedLinearInterval,
  LayerRecord,
  PackageRuleConfig,
  RfiRecord,
  RuleViolationError,
  validateRfiChainageRules,
} from '../domain/rfiRules';
import { RfiStatus, StateTransitionError, validateTransition } from '../domain/stateMachine';
import { AuthUser } from '../middleware/auth';

export class ConflictError extends Error {
  public readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

interface RawPackageRow {
  id: number;
  code: string;
  name: string;
  contractor_name: string;
  start_chainage_m: number;
  end_chainage_m: number;
  enable_curing_time: number;
  enable_revoked_approval: number;
  enable_realignment: number;
  realignment_equations: string;
  enable_min_length: number;
  min_length_m: number;
}

export function parsePackageRuleConfig(row: RawPackageRow): PackageRuleConfig {
  let equations: RealignmentEquation[] = [];
  try {
    equations = JSON.parse(row.realignment_equations || '[]') as RealignmentEquation[];
  } catch {
    equations = [];
  }
  return {
    id: Number(row.id),
    code: row.code,
    start_chainage_m: Number(row.start_chainage_m),
    end_chainage_m: Number(row.end_chainage_m),
    enable_curing_time: Boolean(row.enable_curing_time),
    enable_revoked_approval: Boolean(row.enable_revoked_approval),
    enable_realignment: Boolean(row.enable_realignment),
    realignment_equations: equations,
    enable_min_length: Boolean(row.enable_min_length),
    min_length_m: Number(row.min_length_m),
  };
}

export async function writeAuditLog(
  tx: DbClient,
  params: {
    entityType: string;
    entityId: number;
    entityRef: string;
    action: string;
    fieldName: string;
    oldValue: string | null;
    newValue: string | null;
    actor: AuthUser;
    reason?: string;
    createdAt?: string;
  }
): Promise<void> {
  await tx.execute(
    `INSERT INTO audit_logs (
      entity_type, entity_id, entity_ref, action, field_name,
      old_value, new_value, actor_id, actor_name, actor_role, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.entityType,
      params.entityId,
      params.entityRef,
      params.action,
      params.fieldName,
      params.oldValue,
      params.newValue,
      params.actor.id,
      params.actor.name,
      params.actor.role,
      params.reason || '',
      params.createdAt || new Date().toISOString(),
    ]
  );
}

async function getPackageAndLayers(
  tx: DbClient,
  packageId: number,
  layerId: number
): Promise<{
  pkg: PackageRuleConfig;
  targetLayer: LayerRecord;
  belowLayer: LayerRecord | null;
  allLayers: LayerRecord[];
}> {
  const pkgRow = await tx.get<RawPackageRow>('SELECT * FROM packages WHERE id = ?', [packageId]);
  if (!pkgRow) {
    throw new RuleViolationError(`Package ${packageId} not found`, 404);
  }
  const pkg = parsePackageRuleConfig(pkgRow);

  const allLayers = await tx.query<LayerRecord>(
    'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
    [packageId]
  );

  const targetLayer = allLayers.find((l) => Number(l.id) === Number(layerId));
  if (!targetLayer) {
    throw new RuleViolationError(`Layer ${layerId} not found in package ${pkg.code}`, 404);
  }

  const targetIdx = allLayers.findIndex((l) => Number(l.id) === Number(layerId));
  const belowLayer = targetIdx > 0 ? allLayers[targetIdx - 1] : null;

  return { pkg, targetLayer, belowLayer, allLayers };
}

function resolveLinearBounds(
  pkg: PackageRuleConfig,
  chainageFromInput: string | number,
  chainageToInput: string | number,
  fromZone = 0,
  toZone = 0
): {
  fromM: number;
  toM: number;
  fromZone: number;
  toZone: number;
  linearFrom: number;
  linearTo: number;
} {
  const fromM = parseChainage(chainageFromInput);
  const toM = parseChainage(chainageToInput);

  if (fromM < pkg.start_chainage_m || toM > pkg.end_chainage_m) {
    throw new RuleViolationError(
      `Chainage must stay within package ${pkg.code} bounds (${formatChainage(pkg.start_chainage_m)} to ${formatChainage(pkg.end_chainage_m)}).`
    );
  }

  const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
  const effectiveFromZone = pkg.enable_realignment ? fromZone : 0;
  const effectiveToZone = pkg.enable_realignment ? toZone : 0;

  let linearFrom: number;
  let linearTo: number;
  try {
    linearFrom = toLinearMeters(fromM, effectiveFromZone, equations, pkg.end_chainage_m);
    linearTo = toLinearMeters(toM, effectiveToZone, equations, pkg.end_chainage_m);
  } catch (err) {
    throw new RuleViolationError((err as Error).message, 400);
  }

  if (linearFrom >= linearTo) {
    throw new RuleViolationError('End chainage must be strictly after start chainage.');
  }

  return {
    fromM,
    toM,
    fromZone: effectiveFromZone,
    toZone: effectiveToZone,
    linearFrom,
    linearTo,
  };
}

export async function createRfi(
  db: DbClient,
  actor: AuthUser,
  input: {
    package_id: number;
    layer_id: number;
    chainage_from: string | number;
    chainage_to: string | number;
    from_zone?: number;
    to_zone?: number;
    description?: string;
    submit_immediately?: boolean;
  }
): Promise<RfiRecord> {
  if (actor.role !== 'Contractor') {
    throw new StateTransitionError(
      `Role '${actor.role}' cannot raise RFIs. Required role: Contractor.`,
      403
    );
  }

  return db.transaction(async (tx) => {
    const { pkg, targetLayer, belowLayer } = await getPackageAndLayers(
      tx,
      input.package_id,
      input.layer_id
    );

    const bounds = resolveLinearBounds(
      pkg,
      input.chainage_from,
      input.chainage_to,
      input.from_zone ?? 0,
      input.to_zone ?? 0
    );

    const sameLayerRfis = await tx.query<RfiRecord>(
      'SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?',
      [pkg.id, targetLayer.id]
    );
    const belowLayerRfis = belowLayer
      ? await tx.query<RfiRecord>('SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?', [
          pkg.id,
          belowLayer.id,
        ])
      : [];

    const now = new Date();
    validateRfiChainageRules({
      pkg,
      targetLayer,
      belowLayer,
      sameLayerRfis,
      belowLayerRfis,
      linearFrom: bounds.linearFrom,
      linearTo: bounds.linearTo,
      now,
    });

    const countRow = await tx.get<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM rfis WHERE package_id = ? AND layer_id = ? AND revision = 0',
      [pkg.id, targetLayer.id]
    );
    const nextSeq = Number(countRow?.cnt || 0) + 1;
    const baseRfiNo = `${pkg.code}/${targetLayer.code}/${String(nextSeq).padStart(4, '0')}`;
    const nowIso = now.toISOString();

    const initialStatus: RfiStatus = input.submit_immediately ? 'Submitted' : 'Draft';
    const submittedAt = input.submit_immediately ? nowIso : null;

    const newId = await tx.insertReturningId(
      `INSERT INTO rfis (
        rfi_no, base_rfi_no, revision, package_id, layer_id,
        chainage_from_m, chainage_to_m, from_zone, to_zone, linear_from_m, linear_to_m,
        status, description, created_by, version, created_at, updated_at, submitted_at
      ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?) RETURNING id`,
      [
        baseRfiNo,
        baseRfiNo,
        pkg.id,
        targetLayer.id,
        bounds.fromM,
        bounds.toM,
        bounds.fromZone,
        bounds.toZone,
        bounds.linearFrom,
        bounds.linearTo,
        initialStatus,
        input.description || '',
        actor.id,
        nowIso,
        nowIso,
        submittedAt,
      ]
    );

    const created = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [newId]))!;
    await writeAuditLog(tx, {
      entityType: 'RFI',
      entityId: created.id,
      entityRef: created.rfi_no,
      action: 'CREATE_RFI',
      fieldName: 'status',
      oldValue: null,
      newValue: initialStatus,
      actor,
      reason: `Range ${formatLinearRange(
        bounds.linearFrom,
        bounds.linearTo,
        pkg.enable_realignment ? pkg.realignment_equations : [],
        pkg.end_chainage_m
      )}`,
      createdAt: nowIso,
    });

    return created;
  });
}

async function fetchRfiLocked(tx: DbClient, rfiId: number): Promise<RfiRecord> {
  const sql =
    tx.dialect === 'postgres'
      ? 'SELECT * FROM rfis WHERE id = ? FOR UPDATE'
      : 'SELECT * FROM rfis WHERE id = ?';
  const rfi = await tx.get<RfiRecord>(sql, [rfiId]);
  if (!rfi) {
    throw new RuleViolationError(`RFI ${rfiId} not found`, 404);
  }
  return rfi;
}

function assertVersionMatch(rfi: RfiRecord, expectedVersion?: number): void {
  if (expectedVersion !== undefined && Number(rfi.version) !== Number(expectedVersion)) {
    throw new ConflictError(
      `Conflict: RFI ${rfi.rfi_no} was already modified by another user (current status: '${rfi.status}', version ${rfi.version}). Please refresh and try again.`
    );
  }
}

export async function transitionRfi(
  db: DbClient,
  actor: AuthUser,
  rfiId: number,
  input: {
    target_status: RfiStatus;
    expected_version?: number;
    scheduled_for?: string;
    inspection_notes?: string;
    rejection_reason?: string;
    approved_from?: string | number;
    approved_to?: string | number;
    approved_from_zone?: number;
    approved_to_zone?: number;
  }
): Promise<{ rfi: RfiRecord; splitChildren?: RfiRecord[] }> {
  return db.transaction(async (tx) => {
    const rfi = await fetchRfiLocked(tx, rfiId);

    // Check optimistic lock version first so concurrent browser tabs always get a clear 409 conflict
    assertVersionMatch(rfi, input.expected_version);

    // If two engineers hit the same decision endpoint without version, still treat duplicate decision as 409 Conflict
    if (
      actor.role === 'Engineer' &&
      ['Approved', 'Rejected', 'Partly approved'].includes(input.target_status) &&
      ['Approved', 'Rejected', 'Partly approved'].includes(rfi.status)
    ) {
      throw new ConflictError(
        `Conflict: RFI ${rfi.rfi_no} was already decided by another engineer (status is '${rfi.status}').`
      );
    }
    if (
      actor.role === 'Engineer' &&
      input.target_status === 'Scheduled' &&
      rfi.status === 'Scheduled'
    ) {
      throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was already scheduled by another engineer.`);
    }
    if (
      actor.role === 'Engineer' &&
      input.target_status === 'Inspected' &&
      rfi.status === 'Inspected'
    ) {
      throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was already inspected by another engineer.`);
    }

    validateTransition(rfi.status, input.target_status, actor.role);

    const { pkg, targetLayer, belowLayer } = await getPackageAndLayers(
      tx,
      rfi.package_id,
      rfi.layer_id
    );
    const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
    const now = new Date();
    const nowIso = now.toISOString();

    if (input.target_status === 'Submitted') {
      if (rfi.status === 'Rejected' && !rfi.is_split_pending_resubmit) {
        throw new RuleViolationError(
          'Use the resubmit action to create a new revision (/R1, /R2) for a rejected RFI.'
        );
      }
      // Re-validate layer & overlap rules on submit
      const sameLayerRfis = await tx.query<RfiRecord>(
        'SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?',
        [pkg.id, targetLayer.id]
      );
      const belowLayerRfis = belowLayer
        ? await tx.query<RfiRecord>('SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?', [
            pkg.id,
            belowLayer.id,
          ])
        : [];
      validateRfiChainageRules({
        pkg,
        targetLayer,
        belowLayer,
        sameLayerRfis,
        belowLayerRfis,
        linearFrom: rfi.linear_from_m,
        linearTo: rfi.linear_to_m,
        excludeRfiId: rfi.id,
        now,
      });

      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Submitted',
             is_split_pending_resubmit = 0,
             description = COALESCE(?, description),
             submitted_at = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [input.inspection_notes || null, nowIso, nowIso, rfi.id, rfi.version]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: rfi.status === 'Rejected' ? 'RESUBMIT_SPLIT_REVISION' : 'SUBMIT_RFI',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: 'Submitted',
        actor,
        reason: input.inspection_notes || '',
        createdAt: nowIso,
      });

      const updated = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))!;
      return { rfi: updated };
    }

    if (input.target_status === 'Scheduled') {
      const scheduledFor = input.scheduled_for || nowIso;
      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Scheduled',
             assigned_engineer_id = ?,
             scheduled_at = ?,
             scheduled_for = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [actor.id, nowIso, scheduledFor, nowIso, rfi.id, rfi.version]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'SCHEDULE_INSPECTION',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: 'Scheduled',
        actor,
        reason: `Scheduled for ${scheduledFor}`,
        createdAt: nowIso,
      });

      return { rfi: (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))! };
    }

    if (input.target_status === 'Inspected') {
      const notes = (input.inspection_notes || '').trim();
      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Inspected',
             assigned_engineer_id = ?,
             inspection_notes = ?,
             inspected_at = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [actor.id, notes, nowIso, nowIso, rfi.id, rfi.version]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'COMPLETE_INSPECTION',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: 'Inspected',
        actor,
        reason: notes,
        createdAt: nowIso,
      });

      return { rfi: (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))! };
    }

    if (input.target_status === 'Approved') {
      // Defensive re-check that lower layer wasn't revoked before approval
      if (belowLayer) {
        const belowLayerRfis = await tx.query<RfiRecord>(
          'SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?',
          [pkg.id, belowLayer.id]
        );
        const sameLayerRfis = await tx.query<RfiRecord>(
          'SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?',
          [pkg.id, targetLayer.id]
        );
        validateRfiChainageRules({
          pkg,
          targetLayer,
          belowLayer,
          sameLayerRfis,
          belowLayerRfis,
          linearFrom: rfi.linear_from_m,
          linearTo: rfi.linear_to_m,
          excludeRfiId: rfi.id,
          now,
        });
      }

      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Approved',
             assigned_engineer_id = ?,
             approved_from_m = ?,
             approved_to_m = ?,
             approved_linear_from_m = ?,
             approved_linear_to_m = ?,
             inspection_notes = COALESCE(NULLIF(?, ''), inspection_notes),
             approved_at = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [
          actor.id,
          rfi.chainage_from_m,
          rfi.chainage_to_m,
          rfi.linear_from_m,
          rfi.linear_to_m,
          (input.inspection_notes || '').trim(),
          nowIso,
          nowIso,
          rfi.id,
          rfi.version,
        ]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'APPROVE_RFI',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: 'Approved',
        actor,
        reason: `Approved ${formatLinearRange(rfi.linear_from_m, rfi.linear_to_m, equations, pkg.end_chainage_m)}`,
        createdAt: nowIso,
      });

      return { rfi: (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))! };
    }

    if (input.target_status === 'Rejected') {
      const reason = (input.rejection_reason || '').trim();
      if (!reason) {
        throw new RuleViolationError('Rejection reason is required when rejecting an RFI.');
      }

      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Rejected',
             assigned_engineer_id = ?,
             rejection_reason = ?,
             inspection_notes = COALESCE(NULLIF(?, ''), inspection_notes),
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [
          actor.id,
          reason,
          (input.inspection_notes || '').trim(),
          nowIso,
          rfi.id,
          rfi.version,
        ]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'REJECT_RFI',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: 'Rejected',
        actor,
        reason,
        createdAt: nowIso,
      });

      return { rfi: (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))! };
    }

    if (input.target_status === 'Partly approved') {
      if (input.approved_from === undefined || input.approved_to === undefined) {
        throw new RuleViolationError(
          'approved_from and approved_to are required for partial approval.'
        );
      }
      const reason = (input.rejection_reason || '').trim();
      if (!reason) {
        throw new RuleViolationError(
          'A rejection reason is required for the rejected portion of a partial approval.'
        );
      }

      const appBounds = resolveLinearBounds(
        pkg,
        input.approved_from,
        input.approved_to,
        input.approved_from_zone ?? rfi.from_zone,
        input.approved_to_zone ?? rfi.to_zone
      );

      const { approved, rejectedParts } = computePartialSplit(
        rfi.linear_from_m,
        rfi.linear_to_m,
        appBounds.linearFrom,
        appBounds.linearTo
      );

      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Partly approved',
             assigned_engineer_id = ?,
             approved_from_m = ?,
             approved_to_m = ?,
             approved_linear_from_m = ?,
             approved_linear_to_m = ?,
             rejection_reason = ?,
             inspection_notes = COALESCE(NULLIF(?, ''), inspection_notes),
             approved_at = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [
          actor.id,
          appBounds.fromM,
          appBounds.toM,
          approved.start,
          approved.end,
          reason,
          (input.inspection_notes || '').trim(),
          nowIso,
          nowIso,
          rfi.id,
          rfi.version,
        ]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'PARTIAL_APPROVE_RFI',
        fieldName: 'status',
        oldValue: rfi.status,
        newValue: `Partly approved (${formatLinearRange(approved.start, approved.end, equations, pkg.end_chainage_m)})`,
        actor,
        reason,
        createdAt: nowIso,
      });

      // Spawn new revision RFI(s) in Rejected status for the rejected portion(s)
      const splitChildren: RfiRecord[] = [];
      const maxRevRow = await tx.get<{ max_rev: number }>(
        'SELECT COALESCE(MAX(revision), 0) as max_rev FROM rfis WHERE base_rfi_no = ?',
        [rfi.base_rfi_no]
      );
      const nextRev = Number(maxRevRow?.max_rev || 0) + 1;

      for (let i = 0; i < rejectedParts.length; i++) {
        const part = rejectedParts[i];
        const partFrom = fromLinearMeters(part.start, equations, pkg.end_chainage_m);
        const partTo = fromLinearMeters(part.end, equations, pkg.end_chainage_m);
        const suffix = rejectedParts.length === 1 ? `R${nextRev}` : `R${nextRev}-${i + 1}`;
        const childNo = `${rfi.base_rfi_no}/${suffix}`;

        const childId = await tx.insertReturningId(
          `INSERT INTO rfis (
            rfi_no, base_rfi_no, revision, parent_rfi_id, is_split_pending_resubmit,
            package_id, layer_id, chainage_from_m, chainage_to_m, from_zone, to_zone,
            linear_from_m, linear_to_m, status, description, rejection_reason,
            created_by, assigned_engineer_id, version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'Rejected', ?, ?, ?, ?, 1, ?, ?) RETURNING id`,
          [
            childNo,
            rfi.base_rfi_no,
            nextRev,
            rfi.id,
            rfi.package_id,
            rfi.layer_id,
            partFrom.chainage_m,
            partTo.chainage_m,
            partFrom.zone,
            partTo.zone,
            part.start,
            part.end,
            `Split from ${rfi.rfi_no}: ${rfi.description}`,
            reason,
            rfi.created_by,
            actor.id,
            nowIso,
            nowIso,
          ]
        );

        const childRow = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [childId]))!;
        splitChildren.push(childRow);

        await writeAuditLog(tx, {
          entityType: 'RFI',
          entityId: childRow.id,
          entityRef: childRow.rfi_no,
          action: 'SPLIT_REJECTED_REVISION',
          fieldName: 'status',
          oldValue: null,
          newValue: 'Rejected',
          actor,
          reason: `Split rejected portion ${formatLinearRange(part.start, part.end, equations, pkg.end_chainage_m)} from ${rfi.rfi_no}: ${reason}`,
          createdAt: nowIso,
        });
      }

      const updatedParent = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))!;
      return { rfi: updatedParent, splitChildren };
    }

    throw new StateTransitionError(`Unhandled target status '${input.target_status}'`, 400);
  });
}

/**
 * Contractor resubmits a Rejected RFI:
 * - If it was already spawned as a split child (/R1) waiting for resubmission, transitions it Rejected -> Submitted.
 * - Otherwise creates a brand new revision RFI (/R1, /R2, ...) in Submitted status and links superseded_by_rfi_id.
 */
export async function resubmitRejectedRfi(
  db: DbClient,
  actor: AuthUser,
  rfiId: number,
  input: {
    description?: string;
    expected_version?: number;
  }
): Promise<RfiRecord> {
  if (actor.role !== 'Contractor') {
    throw new StateTransitionError(
      `Role '${actor.role}' cannot resubmit an RFI. Required role: Contractor.`,
      403
    );
  }

  return db.transaction(async (tx) => {
    const rfi = await fetchRfiLocked(tx, rfiId);
    assertVersionMatch(rfi, input.expected_version);

    if (rfi.status !== 'Rejected') {
      throw new StateTransitionError(
        `Only a 'Rejected' RFI can be resubmitted. Current status: '${rfi.status}'.`,
        400
      );
    }

    if (rfi.superseded_by_rfi_id !== null) {
      throw new ConflictError(
        `Conflict: RFI ${rfi.rfi_no} has already been resubmitted as a newer revision.`
      );
    }

    const { pkg, targetLayer, belowLayer } = await getPackageAndLayers(
      tx,
      rfi.package_id,
      rfi.layer_id
    );
    const sameLayerRfis = await tx.query<RfiRecord>(
      'SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?',
      [pkg.id, targetLayer.id]
    );
    const belowLayerRfis = belowLayer
      ? await tx.query<RfiRecord>('SELECT * FROM rfis WHERE package_id = ? AND layer_id = ?', [
          pkg.id,
          belowLayer.id,
        ])
      : [];

    const now = new Date();
    const nowIso = now.toISOString();

    validateRfiChainageRules({
      pkg,
      targetLayer,
      belowLayer,
      sameLayerRfis,
      belowLayerRfis,
      linearFrom: rfi.linear_from_m,
      linearTo: rfi.linear_to_m,
      excludeRfiId: rfi.id,
      now,
    });

    if (rfi.is_split_pending_resubmit === 1) {
      const nextDesc = input.description
        ? `${rfi.description} | Rectification: ${input.description}`
        : rfi.description;
      const upd = await tx.execute(
        `UPDATE rfis
         SET status = 'Submitted',
             is_split_pending_resubmit = 0,
             description = ?,
             submitted_at = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ? AND version = ?`,
        [nextDesc, nowIso, nowIso, rfi.id, rfi.version]
      );
      if (upd.changes === 0) {
        throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
      }

      await writeAuditLog(tx, {
        entityType: 'RFI',
        entityId: rfi.id,
        entityRef: rfi.rfi_no,
        action: 'RESUBMIT_REVISION',
        fieldName: 'status',
        oldValue: 'Rejected',
        newValue: 'Submitted',
        actor,
        reason: input.description || 'Rectified and resubmitted',
        createdAt: nowIso,
      });

      return (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))!;
    }

    // Create next revision of the same base RFI number (e.g. PKG-1/GSB/0042/R1)
    const maxRevRow = await tx.get<{ max_rev: number }>(
      'SELECT COALESCE(MAX(revision), 0) as max_rev FROM rfis WHERE base_rfi_no = ?',
      [rfi.base_rfi_no]
    );
    const nextRev = Number(maxRevRow?.max_rev || 0) + 1;
    const revRfiNo = `${rfi.base_rfi_no}/R${nextRev}`;
    const newDesc = input.description
      ? `${rfi.description} | Rectification (R${nextRev}): ${input.description}`
      : rfi.description;

    const newId = await tx.insertReturningId(
      `INSERT INTO rfis (
        rfi_no, base_rfi_no, revision, parent_rfi_id, package_id, layer_id,
        chainage_from_m, chainage_to_m, from_zone, to_zone, linear_from_m, linear_to_m,
        status, description, created_by, version, created_at, updated_at, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?, ?, 1, ?, ?, ?) RETURNING id`,
      [
        revRfiNo,
        rfi.base_rfi_no,
        nextRev,
        rfi.id,
        rfi.package_id,
        rfi.layer_id,
        rfi.chainage_from_m,
        rfi.chainage_to_m,
        rfi.from_zone,
        rfi.to_zone,
        rfi.linear_from_m,
        rfi.linear_to_m,
        newDesc,
        actor.id,
        nowIso,
        nowIso,
        nowIso,
      ]
    );

    const upd = await tx.execute(
      `UPDATE rfis SET superseded_by_rfi_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      [newId, nowIso, rfi.id, rfi.version]
    );
    if (upd.changes === 0) {
      throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
    }

    await writeAuditLog(tx, {
      entityType: 'RFI',
      entityId: rfi.id,
      entityRef: rfi.rfi_no,
      action: 'SUPERSEDED_BY_REVISION',
      fieldName: 'superseded_by_rfi_id',
      oldValue: null,
      newValue: revRfiNo,
      actor,
      reason: input.description || 'Rectified and resubmitted',
      createdAt: nowIso,
    });

    await writeAuditLog(tx, {
      entityType: 'RFI',
      entityId: newId,
      entityRef: revRfiNo,
      action: 'RESUBMIT_REVISION',
      fieldName: 'status',
      oldValue: 'Rejected',
      newValue: 'Submitted',
      actor,
      reason: input.description || `Revision R${nextRev} of ${rfi.rfi_no}`,
      createdAt: nowIso,
    });

    return (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [newId]))!;
  });
}

/**
 * Variant B: Revoke an approved / partly approved RFI (e.g. failed lab test).
 * Flags every overlapping upper-layer RFI on that stretch as "at risk" and drops progress to match.
 */
export async function revokeApprovedRfi(
  db: DbClient,
  actor: AuthUser,
  rfiId: number,
  input: { reason: string; expected_version?: number }
): Promise<{ rfi: RfiRecord; flaggedUpperRfis: RfiRecord[] }> {
  if (actor.role !== 'Engineer') {
    throw new StateTransitionError(
      `Role '${actor.role}' cannot revoke an approval. Required role: Engineer.`,
      403
    );
  }
  const reason = (input.reason || '').trim();
  if (!reason) {
    throw new RuleViolationError('Revocation reason is required (e.g., failed lab test details).');
  }

  return db.transaction(async (tx) => {
    const rfi = await fetchRfiLocked(tx, rfiId);
    assertVersionMatch(rfi, input.expected_version);

    const { pkg, targetLayer, allLayers } = await getPackageAndLayers(
      tx,
      rfi.package_id,
      rfi.layer_id
    );
    if (!pkg.enable_revoked_approval) {
      throw new RuleViolationError(
        `Approval revocation (Variant B) is disabled on package ${pkg.code}. Enable it in Admin Rules if needed.`
      );
    }

    validateTransition(rfi.status, 'Revoked', actor.role);

    const appIv = getApprovedLinearInterval(rfi);
    if (!appIv) {
      throw new RuleViolationError('This RFI has no active approved stretch to revoke.');
    }

    const nowIso = new Date().toISOString();
    const upd = await tx.execute(
      `UPDATE rfis
       SET status = 'Revoked',
           revocation_reason = ?,
           revoked_at = ?,
           updated_at = ?,
           version = version + 1
       WHERE id = ? AND version = ?`,
      [reason, nowIso, nowIso, rfi.id, rfi.version]
    );
    if (upd.changes === 0) {
      throw new ConflictError(`Conflict: RFI ${rfi.rfi_no} was modified concurrently.`);
    }

    const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
    const stretchLabel = formatLinearRange(appIv.start, appIv.end, equations, pkg.end_chainage_m);

    await writeAuditLog(tx, {
      entityType: 'RFI',
      entityId: rfi.id,
      entityRef: rfi.rfi_no,
      action: 'REVOKE_APPROVAL',
      fieldName: 'status',
      oldValue: rfi.status,
      newValue: 'Revoked',
      actor,
      reason: `Revoked ${stretchLabel}: ${reason}`,
      createdAt: nowIso,
    });

    // Flag all upper-layer RFIs overlapping the revoked stretch as "at_risk = 1"
    const upperLayerIds = allLayers
      .filter((l) => l.layer_order > targetLayer.layer_order)
      .map((l) => l.id);

    const flaggedUpperRfis: RfiRecord[] = [];
    if (upperLayerIds.length > 0) {
      const upperRfis = await tx.query<RfiRecord>(
        `SELECT * FROM rfis WHERE package_id = ? AND layer_id IN (${upperLayerIds.map(() => '?').join(',')})`,
        [pkg.id, ...upperLayerIds]
      );

      const riskReason = `Lower layer ${targetLayer.code} (${rfi.rfi_no}) approval revoked on ${stretchLabel}: ${reason}`;
      for (const ur of upperRfis) {
        if (ur.status === 'Rejected' || ur.status === 'Revoked') continue;
        if (intervalsOverlap(appIv, { start: ur.linear_from_m, end: ur.linear_to_m })) {
          await tx.execute(
            `UPDATE rfis SET at_risk = 1, at_risk_reason = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
            [riskReason, nowIso, ur.id]
          );
          const updatedUr = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [ur.id]))!;
          flaggedUpperRfis.push(updatedUr);

          await writeAuditLog(tx, {
            entityType: 'RFI',
            entityId: ur.id,
            entityRef: ur.rfi_no,
            action: 'FLAG_AT_RISK',
            fieldName: 'at_risk',
            oldValue: String(ur.at_risk),
            newValue: '1',
            actor,
            reason: riskReason,
            createdAt: nowIso,
          });
        }
      }
    }

    const updated = (await tx.get<RfiRecord>('SELECT * FROM rfis WHERE id = ?', [rfi.id]))!;
    return { rfi: updated, flaggedUpperRfis };
  });
}
