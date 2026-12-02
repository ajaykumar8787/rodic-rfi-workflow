import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { DbClient } from '../db/client';
import { parseChainage } from '../domain/chainage';
import { MonthlyPlanRecord } from '../domain/progress';
import { LayerRecord, RfiRecord } from '../domain/rfiRules';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildWeeklyProgressPdf } from '../services/pdfReport';
import { parsePackageRuleConfig, writeAuditLog } from '../services/rfiService';

export function createPackagesRouter(db: DbClient): Router {
  const router = Router();

  router.get('/', requireAuth, async (_req, res, next) => {
    try {
      const rows = await db.query<Record<string, unknown>>('SELECT * FROM packages ORDER BY id ASC');
      const packages = await Promise.all(
        rows.map(async (row) => {
          const layers = await db.query<LayerRecord>(
            'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
            [row.id]
          );
          let equations = [];
          try {
            equations = JSON.parse(String(row.realignment_equations || '[]'));
          } catch {
            equations = [];
          }
          return {
            ...row,
            id: Number(row.id),
            start_chainage_m: Number(row.start_chainage_m),
            end_chainage_m: Number(row.end_chainage_m),
            enable_curing_time: Boolean(row.enable_curing_time),
            enable_revoked_approval: Boolean(row.enable_revoked_approval),
            enable_realignment: Boolean(row.enable_realignment),
            realignment_equations: equations,
            enable_min_length: Boolean(row.enable_min_length),
            min_length_m: Number(row.min_length_m),
            layers,
          };
        })
      );
      res.json({ packages });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireAuth, requireRole('Admin'), async (req, res, next) => {
    try {
      const schema = z.object({
        code: z.string().min(2).max(24),
        name: z.string().min(2),
        contractor_name: z.string().min(2),
        start_chainage: z.union([z.string(), z.number()]).default('0+000'),
        end_chainage: z.union([z.string(), z.number()]).default('20+000'),
        layers: z
          .array(
            z.object({
              code: z.string().min(1),
              name: z.string().min(1),
              curing_hours: z.number().int().min(0).default(0),
            })
          )
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid package input' });
        return;
      }

      const startM = parseChainage(parsed.data.start_chainage);
      const endM = parseChainage(parsed.data.end_chainage);
      if (endM <= startM) {
        res.status(400).json({ error: 'End chainage must be greater than start chainage.' });
        return;
      }

      const defaultLayers = parsed.data.layers || [
        { code: 'EMB', name: 'Embankment', curing_hours: 0 },
        { code: 'SG', name: 'Subgrade', curing_hours: 0 },
        { code: 'GSB', name: 'Granular Sub-Base', curing_hours: 24 },
        { code: 'WMM', name: 'Wet Mix Macadam', curing_hours: 24 },
        { code: 'DBM', name: 'Dense Bituminous Macadam', curing_hours: 72 },
        { code: 'BC', name: 'Bituminous Concrete', curing_hours: 0 },
      ];

      const pkgId = await db.transaction(async (tx) => {
        const nowIso = new Date().toISOString();
        const id = await tx.insertReturningId(
          `INSERT INTO packages (
            code, name, contractor_name, start_chainage_m, end_chainage_m, created_at
          ) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
          [
            parsed.data.code.trim().toUpperCase(),
            parsed.data.name.trim(),
            parsed.data.contractor_name.trim(),
            startM,
            endM,
            nowIso,
          ]
        );

        for (let i = 0; i < defaultLayers.length; i++) {
          const l = defaultLayers[i];
          await tx.execute(
            `INSERT INTO layers (package_id, code, name, layer_order, curing_hours) VALUES (?, ?, ?, ?, ?)`,
            [id, l.code.trim().toUpperCase(), l.name.trim(), i + 1, l.curing_hours]
          );
        }

        await writeAuditLog(tx, {
          entityType: 'PACKAGE',
          entityId: id,
          entityRef: parsed.data.code.trim().toUpperCase(),
          action: 'CREATE_PACKAGE',
          fieldName: 'package',
          oldValue: null,
          newValue: `${parsed.data.name} (${startM}m - ${endM}m)`,
          actor: req.user!,
        });

        return id;
      });

      const created = await db.get('SELECT * FROM packages WHERE id = ?', [pkgId]);
      const layers = await db.query(
        'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
        [pkgId]
      );
      res.status(201).json({ package: { ...created, layers } });
    } catch (err) {
      next(err);
    }
  });

  // Update Variant Rules (A: Curing Time, B: Revoked Approval, C: Realignment, D: Min Length)
  router.patch('/:id/rules', requireAuth, requireRole('Admin'), async (req, res, next) => {
    try {
      const packageId = Number(req.params.id);
      const schema = z.object({
        enable_curing_time: z.boolean().optional(),
        enable_revoked_approval: z.boolean().optional(),
        enable_realignment: z.boolean().optional(),
        realignment_equations: z
          .array(
            z.object({
              back_m: z.number().int().nonnegative(),
              ahead_m: z.number().int().nonnegative(),
            })
          )
          .optional(),
        enable_min_length: z.boolean().optional(),
        min_length_m: z.number().int().positive().optional(),
        layer_curing_hours: z
          .array(z.object({ layer_id: z.number().int(), curing_hours: z.number().int().min(0) }))
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid rules payload' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const existing = await tx.get<Record<string, unknown>>(
          'SELECT * FROM packages WHERE id = ?',
          [packageId]
        );
        if (!existing) {
          res.status(404).json({ error: 'Package not found' });
          return null;
        }

        const nextCuring =
          parsed.data.enable_curing_time ?? Boolean(existing.enable_curing_time);
        const nextRevoke =
          parsed.data.enable_revoked_approval ?? Boolean(existing.enable_revoked_approval);
        const nextReal =
          parsed.data.enable_realignment ?? Boolean(existing.enable_realignment);
        const nextEqs =
          parsed.data.realignment_equations !== undefined
            ? JSON.stringify(parsed.data.realignment_equations)
            : String(existing.realignment_equations || '[]');
        const nextMinEn =
          parsed.data.enable_min_length ?? Boolean(existing.enable_min_length);
        const nextMinLen = parsed.data.min_length_m ?? Number(existing.min_length_m);

        await tx.execute(
          `UPDATE packages
           SET enable_curing_time = ?,
               enable_revoked_approval = ?,
               enable_realignment = ?,
               realignment_equations = ?,
               enable_min_length = ?,
               min_length_m = ?
           WHERE id = ?`,
          [
            nextCuring ? 1 : 0,
            nextRevoke ? 1 : 0,
            nextReal ? 1 : 0,
            nextEqs,
            nextMinEn ? 1 : 0,
            nextMinLen,
            packageId,
          ]
        );

        if (parsed.data.layer_curing_hours) {
          for (const lc of parsed.data.layer_curing_hours) {
            await tx.execute(
              'UPDATE layers SET curing_hours = ? WHERE id = ? AND package_id = ?',
              [lc.curing_hours, lc.layer_id, packageId]
            );
          }
        }

        await writeAuditLog(tx, {
          entityType: 'PACKAGE',
          entityId: packageId,
          entityRef: String(existing.code),
          action: 'UPDATE_VARIANT_RULES',
          fieldName: 'rules',
          oldValue: JSON.stringify({
            enable_curing_time: Boolean(existing.enable_curing_time),
            enable_revoked_approval: Boolean(existing.enable_revoked_approval),
            enable_realignment: Boolean(existing.enable_realignment),
            enable_min_length: Boolean(existing.enable_min_length),
          }),
          newValue: JSON.stringify({
            enable_curing_time: nextCuring,
            enable_revoked_approval: nextRevoke,
            enable_realignment: nextReal,
            enable_min_length: nextMinEn,
            min_length_m: nextMinLen,
          }),
          actor: req.user!,
          reason: 'Updated package variant rules',
        });

        const updated = await tx.get<Record<string, unknown>>(
          'SELECT * FROM packages WHERE id = ?',
          [packageId]
        );
        const layers = await tx.query<LayerRecord>(
          'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
          [packageId]
        );
        return { ...updated, layers };
      });

      if (result) {
        res.json({ package: result });
      }
    } catch (err) {
      next(err);
    }
  });

  // Update layer order
  router.put('/:id/layers/order', requireAuth, requireRole('Admin'), async (req, res, next) => {
    try {
      const packageId = Number(req.params.id);
      const schema = z.object({
        ordered_layer_ids: z.array(z.number().int()).min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ordered_layer_ids array is required.' });
        return;
      }

      const layers = await db.transaction(async (tx) => {
        const existingLayers = await tx.query<LayerRecord>(
          'SELECT * FROM layers WHERE package_id = ?',
          [packageId]
        );
        if (existingLayers.length !== parsed.data.ordered_layer_ids.length) {
          throw new Error('ordered_layer_ids must contain all layers of this package.');
        }

        // Offset temporarily to avoid unique constraint collision on (package_id, layer_order)
        for (let i = 0; i < parsed.data.ordered_layer_ids.length; i++) {
          await tx.execute('UPDATE layers SET layer_order = ? WHERE id = ? AND package_id = ?', [
            1000 + i,
            parsed.data.ordered_layer_ids[i],
            packageId,
          ]);
        }
        for (let i = 0; i < parsed.data.ordered_layer_ids.length; i++) {
          await tx.execute('UPDATE layers SET layer_order = ? WHERE id = ? AND package_id = ?', [
            i + 1,
            parsed.data.ordered_layer_ids[i],
            packageId,
          ]);
        }

        return tx.query<LayerRecord>(
          'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
          [packageId]
        );
      });

      res.json({ layers });
    } catch (err) {
      next(err);
    }
  });

  // Admin: list & create users
  router.get('/users/list', requireAuth, requireRole('Admin'), async (_req, res, next) => {
    try {
      const users = await db.query(
        'SELECT id, name, email, role, company, created_at FROM users ORDER BY id ASC'
      );
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  router.post('/users', requireAuth, requireRole('Admin'), async (req, res, next) => {
    try {
      const schema = z.object({
        name: z.string().min(2),
        email: z.string().email(),
        password: z.string().min(6).default('password123'),
        role: z.enum(['Contractor', 'Engineer', 'PM', 'Admin']),
        company: z.string().min(2).default('Rodic Infrastructure'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data' });
        return;
      }
      const pwHash = bcrypt.hashSync(parsed.data.password, 10);
      const nowIso = new Date().toISOString();
      const id = await db.insertReturningId(
        `INSERT INTO users (name, email, password_hash, role, company, created_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        [
          parsed.data.name.trim(),
          parsed.data.email.trim().toLowerCase(),
          pwHash,
          parsed.data.role,
          parsed.data.company.trim(),
          nowIso,
        ]
      );
      const user = await db.get(
        'SELECT id, name, email, role, company, created_at FROM users WHERE id = ?',
        [id]
      );
      res.status(201).json({ user });
    } catch (err) {
      next(err);
    }
  });

  // Stretch Goal: Weekly Progress PDF per package
  router.get('/:id/weekly-report.pdf', requireAuth, async (req, res, next) => {
    try {
      const packageId = Number(req.params.id);
      const pkgRow = await db.get<Record<string, unknown>>(
        'SELECT * FROM packages WHERE id = ?',
        [packageId]
      );
      if (!pkgRow) {
        res.status(404).json({ error: 'Package not found' });
        return;
      }

      const pkg = {
        ...parsePackageRuleConfig(pkgRow as never),
        name: String(pkgRow.name),
        contractor_name: String(pkgRow.contractor_name),
      };
      const layers = await db.query<LayerRecord>(
        'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
        [packageId]
      );
      const rfis = await db.query<RfiRecord>('SELECT * FROM rfis WHERE package_id = ?', [packageId]);
      const plans = await db.query<MonthlyPlanRecord>(
        'SELECT * FROM monthly_plans WHERE package_id = ?',
        [packageId]
      );

      const asOnStr = typeof req.query.as_on === 'string' ? req.query.as_on : '';
      const asOnDate = asOnStr ? new Date(`${asOnStr}T23:59:59.999Z`) : new Date();

      const pdfBuffer = await buildWeeklyProgressPdf({
        pkg,
        layers,
        rfis,
        plans,
        asOnDate,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${pkg.code}-weekly-progress-${asOnDate.toISOString().slice(0, 10)}.pdf"`
      );
      res.send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
