import { Router } from 'express';
import { z } from 'zod';
import { DbClient } from '../db/client';
import { LayerRecord } from '../domain/rfiRules';
import { requireAuth, requireRole } from '../middleware/auth';
import { writeAuditLog } from '../services/rfiService';

export function createPlansRouter(db: DbClient): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const packageId = Number(req.query.package_id);
      if (!packageId) {
        res.status(400).json({ error: 'package_id query parameter is required.' });
        return;
      }

      const plans = await db.query(
        `SELECT mp.*, l.code as layer_code, l.name as layer_name, l.layer_order
         FROM monthly_plans mp
         JOIN layers l ON l.id = mp.layer_id
         WHERE mp.package_id = ?
         ORDER BY mp.month ASC, l.layer_order ASC`,
        [packageId]
      );
      res.json({ plans });
    } catch (err) {
      next(err);
    }
  });

  // Upload monthly plan (JSON items or CSV string: month,layer_code,planned_km)
  router.post('/upload', requireAuth, requireRole('PM', 'Admin'), async (req, res, next) => {
    try {
      const schema = z.object({
        package_id: z.number().int().positive(),
        csv: z.string().optional(),
        entries: z
          .array(
            z.object({
              layer_code: z.string().min(1),
              month: z.string().regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM'),
              planned_km: z.number().nonnegative(),
            })
          )
          .optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan payload' });
        return;
      }

      let entries = parsed.data.entries || [];
      if (parsed.data.csv) {
        const lines = parsed.data.csv
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        const parsedRows: { month: string; layer_code: string; planned_km: number }[] = [];
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (i === 0 && line.toLowerCase().includes('month')) continue;
          const parts = line.split(',').map((p) => p.trim());
          if (parts.length < 3) {
            res.status(400).json({ error: `Invalid CSV row ${i + 1}: "${line}". Expected month,layer_code,planned_km` });
            return;
          }
          const [month, layerCode, kmStr] = parts;
          if (!/^\d{4}-\d{2}$/.test(month)) {
            res.status(400).json({ error: `Invalid month "${month}" on row ${i + 1}. Expected YYYY-MM.` });
            return;
          }
          const km = Number(kmStr);
          if (!Number.isFinite(km) || km < 0) {
            res.status(400).json({ error: `Invalid planned_km "${kmStr}" on row ${i + 1}.` });
            return;
          }
          parsedRows.push({ month, layer_code: layerCode.toUpperCase(), planned_km: km });
        }
        entries = parsedRows;
      }

      if (entries.length === 0) {
        res.status(400).json({ error: 'Provide either entries[] or non-empty csv.' });
        return;
      }

      const count = await db.transaction(async (tx) => {
        const layers = await tx.query<LayerRecord>(
          'SELECT * FROM layers WHERE package_id = ?',
          [parsed.data.package_id]
        );
        const layerByCode = new Map(layers.map((l) => [l.code.toUpperCase(), l]));
        const nowIso = new Date().toISOString();

        for (const e of entries) {
          const layer = layerByCode.get(e.layer_code.toUpperCase());
          if (!layer) {
            throw new Error(`Unknown layer code '${e.layer_code}' for package ${parsed.data.package_id}`);
          }

          const existing = await tx.get<{ id: number }>(
            'SELECT id FROM monthly_plans WHERE package_id = ? AND layer_id = ? AND month = ?',
            [parsed.data.package_id, layer.id, e.month]
          );

          if (existing) {
            await tx.execute(
              'UPDATE monthly_plans SET planned_km = ?, updated_by = ?, updated_at = ? WHERE id = ?',
              [e.planned_km, req.user!.id, nowIso, existing.id]
            );
          } else {
            await tx.execute(
              `INSERT INTO monthly_plans (package_id, layer_id, month, planned_km, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              [parsed.data.package_id, layer.id, e.month, e.planned_km, req.user!.id, nowIso]
            );
          }
        }

        await writeAuditLog(tx, {
          entityType: 'MONTHLY_PLAN',
          entityId: parsed.data.package_id,
          entityRef: `PKG-${parsed.data.package_id}`,
          action: 'UPLOAD_MONTHLY_PLAN',
          fieldName: 'entries',
          oldValue: null,
          newValue: `${entries.length} plan entries upserted`,
          actor: req.user!,
          createdAt: nowIso,
        });

        return entries.length;
      });

      res.json({ updated_count: count });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
