import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DbClient, SqliteDbClient } from '../src/db/client';
import { initializeSchema } from '../src/db/schema';
import { seedDatabaseIfEmpty } from '../src/db/seed';

describe('Concurrency Control: Two Engineers Acting Simultaneously', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let eng1Token = '';
  let eng2Token = '';

  beforeAll(async () => {
    db = new SqliteDbClient(':memory:');
    await initializeSchema(db);
    await seedDatabaseIfEmpty(db);
    app = createApp(db);

    const r1 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'engineer1@rodic.dev', password: 'password123' });
    const r2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'engineer2@rodic.dev', password: 'password123' });

    eng1Token = r1.body.token;
    eng2Token = r2.body.token;
  });

  afterAll(async () => {
    await db.close();
  });

  it('allows exactly ONE engineer to succeed and returns 409 Conflict to the second engineer on simultaneous approval', async () => {
    const rfisRes = await request(app)
      .get('/api/rfis?status=Inspected')
      .set('Authorization', `Bearer ${eng1Token}`);
    const target = rfisRes.body.rfis[0];
    expect(target).toBeDefined();
    expect(target.status).toBe('Inspected');

    // Both engineers fire approval at the exact same instant with the same version
    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/rfis/${target.id}/transition`)
        .set('Authorization', `Bearer ${eng1Token}`)
        .send({ target_status: 'Approved', expected_version: target.version }),
      request(app)
        .post(`/api/rfis/${target.id}/transition`)
        .set('Authorization', `Bearer ${eng2Token}`)
        .send({ target_status: 'Approved', expected_version: target.version }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const conflictRes = res1.status === 409 ? res1 : res2;
    expect(conflictRes.body.error).toContain('Conflict:');
  });
});
