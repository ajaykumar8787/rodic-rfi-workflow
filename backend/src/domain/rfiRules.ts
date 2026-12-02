import {
  formatLinearRange,
  Interval,
  intervalsOverlap,
  mergeIntervals,
  RealignmentEquation,
  subtractIntervals,
} from './chainage';
import { OPEN_STATUSES, RfiStatus } from './stateMachine';

export interface PackageRuleConfig {
  id: number;
  code: string;
  start_chainage_m: number;
  end_chainage_m: number;
  enable_curing_time: boolean;
  enable_revoked_approval: boolean;
  enable_realignment: boolean;
  realignment_equations: RealignmentEquation[];
  enable_min_length: boolean;
  min_length_m: number;
}

export interface LayerRecord {
  id: number;
  package_id: number;
  code: string;
  name: string;
  layer_order: number;
  curing_hours: number;
}

export interface RfiRecord {
  id: number;
  rfi_no: string;
  base_rfi_no: string;
  revision: number;
  parent_rfi_id: number | null;
  superseded_by_rfi_id: number | null;
  is_split_pending_resubmit: number;
  package_id: number;
  layer_id: number;
  chainage_from_m: number;
  chainage_to_m: number;
  from_zone: number;
  to_zone: number;
  linear_from_m: number;
  linear_to_m: number;
  approved_from_m: number | null;
  approved_to_m: number | null;
  approved_linear_from_m: number | null;
  approved_linear_to_m: number | null;
  status: RfiStatus;
  description: string;
  inspection_notes: string;
  rejection_reason: string;
  revocation_reason: string;
  at_risk: number;
  at_risk_reason: string;
  created_by: number;
  assigned_engineer_id: number | null;
  version: number;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  scheduled_at: string | null;
  scheduled_for: string | null;
  inspected_at: string | null;
  approved_at: string | null;
  revoked_at: string | null;
}

export class RuleViolationError extends Error {
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'RuleViolationError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Extract the valid approved linear interval for an RFI (as of an optional timestamp).
 */
export function getApprovedLinearInterval(
  rfi: RfiRecord,
  asOnDate?: Date
): Interval | null {
  if (rfi.status === 'Revoked') {
    // If querying historically before revocation, it was still approved at that time
    if (asOnDate && rfi.approved_at && rfi.revoked_at) {
      const appTime = new Date(rfi.approved_at).getTime();
      const revTime = new Date(rfi.revoked_at).getTime();
      const refTime = asOnDate.getTime();
      if (appTime <= refTime && refTime < revTime) {
        if (rfi.approved_linear_from_m !== null && rfi.approved_linear_to_m !== null) {
          return { start: rfi.approved_linear_from_m, end: rfi.approved_linear_to_m };
        }
        return { start: rfi.linear_from_m, end: rfi.linear_to_m };
      }
    }
    return null;
  }

  if (rfi.status !== 'Approved' && rfi.status !== 'Partly approved') {
    return null;
  }

  if (asOnDate && rfi.approved_at) {
    if (new Date(rfi.approved_at).getTime() > asOnDate.getTime()) {
      return null;
    }
  }

  if (rfi.status === 'Partly approved') {
    if (rfi.approved_linear_from_m !== null && rfi.approved_linear_to_m !== null) {
      return { start: rfi.approved_linear_from_m, end: rfi.approved_linear_to_m };
    }
    return null;
  }

  return { start: rfi.linear_from_m, end: rfi.linear_to_m };
}

/**
 * Validate layer-below approval, same-layer non-overlap, curing time (Variant A),
 * and minimum length (Variant D) for an RFI range.
 */
export function validateRfiChainageRules(params: {
  pkg: PackageRuleConfig;
  targetLayer: LayerRecord;
  belowLayer: LayerRecord | null;
  sameLayerRfis: RfiRecord[];
  belowLayerRfis: RfiRecord[];
  linearFrom: number;
  linearTo: number;
  excludeRfiId?: number;
  now?: Date;
}): void {
  const {
    pkg,
    targetLayer,
    belowLayer,
    sameLayerRfis,
    belowLayerRfis,
    linearFrom,
    linearTo,
    excludeRfiId,
    now = new Date(),
  } = params;

  const equations = pkg.enable_realignment ? pkg.realignment_equations : [];

  if (linearFrom >= linearTo) {
    throw new RuleViolationError('End chainage must be strictly greater than start chainage.');
  }

  // 1. Check layer-below coverage (Core Requirement 2)
  if (belowLayer) {
    const belowApprovedIntervals: Interval[] = [];
    for (const r of belowLayerRfis) {
      const iv = getApprovedLinearInterval(r);
      if (iv) belowApprovedIntervals.push(iv);
    }

    const missing = subtractIntervals({ start: linearFrom, end: linearTo }, belowApprovedIntervals);
    if (missing.length > 0) {
      const missingFormatted = missing.map((m) =>
        formatLinearRange(m.start, m.end, equations, pkg.end_chainage_m)
      );
      throw new RuleViolationError(
        `${belowLayer.code} not approved on ${missingFormatted.join(', ')}`,
        400,
        {
          rule: 'LAYER_ORDER',
          belowLayer: belowLayer.code,
          missingStretches: missing.map((m) => ({
            linear_from_m: m.start,
            linear_to_m: m.end,
            label: formatLinearRange(m.start, m.end, equations, pkg.end_chainage_m),
          })),
        }
      );
    }

    // 2. Variant A: Curing time check on covering lower-layer approved RFIs
    if (pkg.enable_curing_time && belowLayer.curing_hours > 0) {
      const requiredMs = belowLayer.curing_hours * 3600 * 1000;
      const targetIv = { start: linearFrom, end: linearTo };
      for (const r of belowLayerRfis) {
        const iv = getApprovedLinearInterval(r);
        if (!iv || !intervalsOverlap(targetIv, iv) || !r.approved_at) continue;
        const approvedTime = new Date(r.approved_at).getTime();
        const readyTime = approvedTime + requiredMs;
        if (now.getTime() < readyTime) {
          const remainingHours = ((readyTime - now.getTime()) / 3600000).toFixed(1);
          const stretchLabel = formatLinearRange(
            Math.max(linearFrom, iv.start),
            Math.min(linearTo, iv.end),
            equations,
            pkg.end_chainage_m
          );
          throw new RuleViolationError(
            `Curing time not elapsed: ${belowLayer.code} on ${stretchLabel} requires ${belowLayer.curing_hours}h curing (${remainingHours}h remaining, ready at ${new Date(readyTime).toISOString()}).`,
            400,
            { rule: 'CURING_TIME', readyAt: new Date(readyTime).toISOString() }
          );
        }
      }
    }
  }

  // 3. Same-layer non-overlap check (Core Requirement 2)
  const targetIv = { start: linearFrom, end: linearTo };
  const sameLayerApproved: Interval[] = [];
  for (const r of sameLayerRfis) {
    if (excludeRfiId !== undefined && r.id === excludeRfiId) continue;

    if (OPEN_STATUSES.includes(r.status)) {
      const openIv = { start: r.linear_from_m, end: r.linear_to_m };
      if (intervalsOverlap(targetIv, openIv)) {
        const overlapLabel = formatLinearRange(
          Math.max(targetIv.start, openIv.start),
          Math.min(targetIv.end, openIv.end),
          equations,
          pkg.end_chainage_m
        );
        throw new RuleViolationError(
          `Overlap detected on ${targetLayer.code}: ${overlapLabel} overlaps with open RFI ${r.rfi_no} (${r.status}).`,
          409,
          { rule: 'OVERLAP', conflictingRfi: r.rfi_no }
        );
      }
    }

    const appIv = getApprovedLinearInterval(r);
    if (appIv) {
      sameLayerApproved.push(appIv);
      if (intervalsOverlap(targetIv, appIv)) {
        const overlapLabel = formatLinearRange(
          Math.max(targetIv.start, appIv.start),
          Math.min(targetIv.end, appIv.end),
          equations,
          pkg.end_chainage_m
        );
        throw new RuleViolationError(
          `Overlap detected on ${targetLayer.code}: ${overlapLabel} overlaps with approved RFI ${r.rfi_no} (${r.status}).`,
          409,
          { rule: 'OVERLAP', conflictingRfi: r.rfi_no }
        );
      }
    }
  }

  // 4. Variant D: Minimum length check (e.g., >= 100m unless filling a shorter gap between approved stretches)
  if (pkg.enable_min_length && pkg.min_length_m > 0) {
    const lengthM = linearTo - linearFrom;
    if (lengthM < pkg.min_length_m) {
      const mergedApproved = mergeIntervals(sameLayerApproved);
      const touchesLeft = mergedApproved.some((iv) => iv.end === linearFrom);
      const touchesRight = mergedApproved.some((iv) => iv.start === linearTo);
      if (!(touchesLeft && touchesRight)) {
        throw new RuleViolationError(
          `Minimum RFI length is ${pkg.min_length_m} m (got ${lengthM} m). Shorter RFIs are only permitted when filling a gap shorter than ${pkg.min_length_m} m between two approved stretches.`,
          400,
          { rule: 'MIN_LENGTH', minLengthM: pkg.min_length_m, actualLengthM: lengthM }
        );
      }
    }
  }
}

/**
 * Compute rejected remainder intervals when partially approving [appFrom, appTo] within [rfiFrom, rfiTo].
 */
export function computePartialSplit(
  rfiFrom: number,
  rfiTo: number,
  appFrom: number,
  appTo: number
): { approved: Interval; rejectedParts: Interval[] } {
  if (appFrom >= appTo) {
    throw new RuleViolationError('Approved sub-range end must be greater than start.');
  }
  if (appFrom < rfiFrom || appTo > rfiTo) {
    throw new RuleViolationError('Approved sub-range must lie strictly inside the RFI chainage range.');
  }
  if (appFrom === rfiFrom && appTo === rfiTo) {
    throw new RuleViolationError(
      'Approved sub-range covers the entire RFI. Use full Approval instead of Partial approval.'
    );
  }

  const rejectedParts = subtractIntervals(
    { start: rfiFrom, end: rfiTo },
    [{ start: appFrom, end: appTo }]
  );

  return {
    approved: { start: appFrom, end: appTo },
    rejectedParts,
  };
}
