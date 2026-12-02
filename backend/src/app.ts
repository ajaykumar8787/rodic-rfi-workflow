import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { DbClient } from './db/client';
import { RuleViolationError } from './domain/rfiRules';
import { StateTransitionError } from './domain/stateMachine';
import { createAuditRouter } from './routes/audit';
import { createAuthRouter } from './routes/auth';
import { createDashboardRouter } from './routes/dashboard';
import { createPackagesRouter } from './routes/packages';
import { createPlansRouter } from './routes/plans';
import { createRfisRouter } from './routes/rfis';
import { ConflictError } from './services/rfiService';

export function createApp(db: DbClient) {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', dialect: db.dialect, timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/packages', createPackagesRouter(db));
  app.use('/api/rfis', createRfisRouter(db));
  app.use('/api/plans', createPlansRouter(db));
  app.use('/api/dashboard', createDashboardRouter(db));
  app.use('/api/audit', createAuditRouter(db));

  // Optionally serve built frontend static bundle when present (local production one-command start)
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  // Centralized error handler preserving exact status codes & reasons
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RuleViolationError) {
      res.status(err.statusCode).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    if (err instanceof StateTransitionError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }

    const msg = err.message || 'Internal server error';
    if (msg.includes('UNIQUE constraint failed') || msg.includes('duplicate key')) {
      res.status(409).json({ error: `Duplicate record conflict: ${msg}` });
      return;
    }

    console.error('[Unhandled Error]', err);
    res.status(500).json({ error: msg });
  });

  return app;
}
