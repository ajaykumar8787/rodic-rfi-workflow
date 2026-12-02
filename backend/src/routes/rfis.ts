import { Router } from 'express';
import { z } from 'zod';
import { DbClient } from '../db/client';
import { formatLinearRange, fromLinearMeters } from '../domain/chainage';
import { RfiStatus } from '../domain/stateMachine';
import { requireAuth } from '../middleware/auth';
import {
  createRfi,
  parsePackageRuleConfig,
  resubmitRejectedRfi,
  revokeApprovedRfi,
  transitionRfi,
} from '../services/rfiService';

function enrichRfiRow(row: Record<string, unknown>, equations: { back_m: number; ahead_m: number }[], pkgEndM: number) {
  const linFrom = Number(row.linear_from_m);
  const linTo = Number(row.linear_to_m);
  const fromMeta = fromLinearMeters(linFrom, equations, pkgEndM);
  const toMeta = fromLinearMeters(linTo, equations, pkgEndM);

  let approvedRangeLabel: string | null = null;
  if (row.approved_linear_from_m !== null && row.approved_linear_to_m !== null) {
    approvedRangeLabel = formatLinearRange(
      Number(row.approved_linear_from_m),
      Number(row.approved_linear_to_m),
      equations,
      pkgEndM
    );
  }

  return {
    ...row,
    id: Number(row.id),
    package_id: Number(row.package_id),
    layer_id: Number(row.layer_id),
    version: Number(row.version),
    at_risk: Boolean(row.at_risk),
    is_split_pending_resubmit: Boolean(row.is_split_pending_resubmit),
    length_m: linTo - linFrom,
    approved_length_m:
      row.approved_linear_from_m !== null && row.approved_linear_to_m !== null
        ? Number(row.approved_linear_to_m) - Number(row.approved_linear_from_m)
        : 0,
    from_label: fromMeta.formatted,
    to_label: toMeta.formatted,
    range_label: `${fromMeta.formatted} to ${toMeta.formatted}`,
    approved_range_label: approvedRangeLabel,
  };
}

export function createRfisRouter(db: DbClient): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const packageId = req.query.package_id ? Number(req.query.package_id) : null;
      const layerId = req.query.layer_id ? Number(req.query.layer_id) : null;
      const status = typeof req.query.status === 'string' ? req.query.status : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (packageId) {
        conditions.push('r.package_id = ?');
        params.push(packageId);
      }
      if (layerId) {
        conditions.push('r.layer_id = ?');
        params.push(layerId);
      }
      if (status) {
        conditions.push('r.status = ?');
        params.push(status);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await db.query<Record<string, unknown>>(
        `SELECT r.*,
                p.code as package_code, p.end_chainage_m as pkg_end_m,
                p.enable_realignment, p.realignment_equations,
                l.code as layer_code, l.name as layer_name, l.layer_order,
                u_c.name as created_by_name,
                u_e.name as engineer_name
         FROM rfis r
         JOIN packages p ON p.id = r.package_id
         JOIN layers l ON l.id = r.layer_id
         JOIN users u_c ON u_c.id = r.created_by
         LEFT JOIN users u_e ON u_e.id = r.assigned_engineer_id
         ${whereSql}
         ORDER BY r.id DESC`,
        params
      );

      const rfis = rows.map((row) => {
        const pkgCfg = parsePackageRuleConfig({
          id: Number(row.package_id),
          code: String(row.package_code),
          name: '',
          contractor_name: '',
          start_chainage_m: 0,
          end_chainage_m: Number(row.pkg_end_m),
          enable_curing_time: 0,
          enable_revoked_approval: 1,
          enable_realignment: Number(row.enable_realignment),
          realignment_equations: String(row.realignment_equations || '[]'),
          enable_min_length: 0,
          min_length_m: 100,
        });
        const eqs = pkgCfg.enable_realignment ? pkgCfg.realignment_equations : [];
        return enrichRfiRow(row, eqs, pkgCfg.end_chainage_m);
      });

      res.json({ rfis });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const row = await db.get<Record<string, unknown>>(
        `SELECT r.*,
                p.code as package_code, p.end_chainage_m as pkg_end_m,
                p.enable_realignment, p.realignment_equations,
                l.code as layer_code, l.name as layer_name, l.layer_order,
                u_c.name as created_by_name,
                u_e.name as engineer_name
         FROM rfis r
         JOIN packages p ON p.id = r.package_id
         JOIN layers l ON l.id = r.layer_id
         JOIN users u_c ON u_c.id = r.created_by
         LEFT JOIN users u_e ON u_e.id = r.assigned_engineer_id
         WHERE r.id = ?`,
        [id]
      );
      if (!row) {
        res.status(404).json({ error: 'RFI not found' });
        return;
      }

      const eqs = Number(row.enable_realignment)
        ? (JSON.parse(String(row.realignment_equations || '[]')) as {
            back_m: number;
            ahead_m: number;
          }[])
        : [];

      const logs = await db.query(
        `SELECT * FROM audit_logs WHERE entity_type = 'RFI' AND entity_id = ? ORDER BY id ASC`,
        [id]
      );

      res.json({
        rfi: enrichRfiRow(row, eqs, Number(row.pkg_end_m)),
        audit_logs: logs,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireAuth, async (req, res, next) => {
    try {
      const schema = z.object({
        package_id: z.number().int().positive(),
        layer_id: z.number().int().positive(),
        chainage_from: z.union([z.string(), z.number()]),
        chainage_to: z.union([z.string(), z.number()]),
        from_zone: z.number().int().min(0).optional(),
        to_zone: z.number().int().min(0).optional(),
        description: z.string().optional(),
        submit_immediately: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid RFI input' });
        return;
      }

      const rfi = await createRfi(db, req.user!, parsed.data);
      res.status(201).json({ rfi });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/transition', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        target_status: z.enum([
          'Draft',
          'Submitted',
          'Scheduled',
          'Inspected',
          'Approved',
          'Rejected',
          'Partly approved',
          'Revoked',
        ]),
        expected_version: z.number().int().optional(),
        scheduled_for: z.string().optional(),
        inspection_notes: z.string().optional(),
        rejection_reason: z.string().optional(),
        approved_from: z.union([z.string(), z.number()]).optional(),
        approved_to: z.union([z.string(), z.number()]).optional(),
        approved_from_zone: z.number().int().min(0).optional(),
        approved_to_zone: z.number().int().min(0).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transition payload' });
        return;
      }

      const result = await transitionRfi(db, req.user!, id, {
        ...parsed.data,
        target_status: parsed.data.target_status as RfiStatus,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/resubmit', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        description: z.string().optional(),
        expected_version: z.number().int().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid resubmit payload' });
        return;
      }

      const rfi = await resubmitRejectedRfi(db, req.user!, id, parsed.data);
      res.json({ rfi });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/revoke', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        reason: z.string().min(3),
        expected_version: z.number().int().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Revocation reason (min 3 chars) is required.' });
        return;
      }

      const result = await revokeApprovedRfi(db, req.user!, id, parsed.data);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
