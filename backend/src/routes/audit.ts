import { Router } from 'express';
import { DbClient } from '../db/client';
import { requireAuth } from '../middleware/auth';

export function createAuditRouter(db: DbClient): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const entityType = typeof req.query.entity_type === 'string' ? req.query.entity_type : null;
      const entityId = req.query.entity_id ? Number(req.query.entity_id) : null;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (entityType) {
        conditions.push('entity_type = ?');
        params.push(entityType);
      }
      if (entityId) {
        conditions.push('entity_id = ?');
        params.push(entityId);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const logs = await db.query(
        `SELECT * FROM audit_logs ${whereSql} ORDER BY id DESC LIMIT ?`,
        [...params, limit]
      );

      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
