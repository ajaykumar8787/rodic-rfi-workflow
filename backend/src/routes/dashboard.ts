import { Router } from 'express';
import { DbClient } from '../db/client';
import { totalPackagePhysicalLength } from '../domain/chainage';
import {
  computeLayerAtRiskKm,
  computeLayerKmDone,
  computePlannedVsActual,
  computeStripView,
  computeStuckStretches,
  MonthlyPlanRecord,
} from '../domain/progress';
import { LayerRecord, RfiRecord } from '../domain/rfiRules';
import { requireAuth } from '../middleware/auth';
import { parsePackageRuleConfig } from '../services/rfiService';

export function createDashboardRouter(db: DbClient): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const packageId = Number(req.query.package_id);
      if (!packageId) {
        res.status(400).json({ error: 'package_id query parameter is required.' });
        return;
      }

      const pkgRow = await db.get<Record<string, unknown>>(
        'SELECT * FROM packages WHERE id = ?',
        [packageId]
      );
      if (!pkgRow) {
        res.status(404).json({ error: 'Package not found' });
        return;
      }

      const pkg = parsePackageRuleConfig(pkgRow as never);
      const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
      const totalPackageKm = Number(
        (totalPackagePhysicalLength(pkg.end_chainage_m, equations) / 1000).toFixed(3)
      );

      const asOnStr = typeof req.query.as_on === 'string' && req.query.as_on ? req.query.as_on : null;
      const asOnDate = asOnStr ? new Date(`${asOnStr}T23:59:59.999Z`) : new Date();
      if (Number.isNaN(asOnDate.getTime())) {
        res.status(400).json({ error: 'Invalid as_on date. Expected YYYY-MM-DD.' });
        return;
      }

      const layers = await db.query<LayerRecord>(
        'SELECT * FROM layers WHERE package_id = ? ORDER BY layer_order ASC',
        [packageId]
      );
      const rfis = await db.query<RfiRecord>('SELECT * FROM rfis WHERE package_id = ?', [packageId]);
      const plans = await db.query<MonthlyPlanRecord>(
        'SELECT * FROM monthly_plans WHERE package_id = ?',
        [packageId]
      );

      const plannedVsActual = computePlannedVsActual(layers, rfis, plans, asOnDate);
      const stripView = computeStripView(pkg, layers, rfis, asOnStr ? asOnDate : undefined);
      const stuck = computeStuckStretches(pkg, layers, rfis, asOnDate);

      const layerSummary = plannedVsActual.map((pva) => {
        const layerRfis = rfis.filter((r) => r.layer_id === pva.layer_id);
        const kmDone = computeLayerKmDone(layerRfis, asOnDate);
        const atRiskKm = computeLayerAtRiskKm(layerRfis, asOnDate);
        return {
          ...pva,
          km_done: kmDone,
          at_risk_km: atRiskKm,
          total_package_km: totalPackageKm,
          percent_done:
            totalPackageKm > 0 ? Number(((kmDone / totalPackageKm) * 100).toFixed(1)) : 0,
        };
      });

      const statusCounts = rfis.reduce<Record<string, number>>((acc, r) => {
        acc[r.status] = (acc[r.status] || 0) + 1;
        return acc;
      }, {});

      res.json({
        package: {
          ...pkg,
          name: pkgRow.name,
          contractor_name: pkgRow.contractor_name,
          total_package_km: totalPackageKm,
        },
        as_on_date: asOnDate.toISOString(),
        layer_summary: layerSummary,
        strip_view: stripView,
        stuck_stretches: stuck,
        status_counts: statusCounts,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
