import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DbClient, SqliteDbClient } from '../src/db/client';
import { initializeSchema } from '../src/db/schema';
import { seedDatabaseIfEmpty } from '../src/db/seed';

describe('RFI Workflow Integration & Panel Scenarios', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let contractorToken = '';
  let engineerToken = '';
  let adminToken = '';
  let pmToken = '';

  beforeAll(async () => {
    db = new SqliteDbClient(':memory:');
    await initializeSchema(db);
    await seedDatabaseIfEmpty(db);
    app = createApp(db);

    const login = async (email: string) => {
      const res = await request(app).post('/api/auth/login').send({ email, password: 'password123' });
      expect(res.status).toBe(200);
      return res.body.token as string;
    };

    contractorToken = await login('contractor@rodic.dev');
    engineerToken = await login('engineer1@rodic.dev');
    adminToken = await login('admin@rodic.dev');
    pmToken = await login('pm@rodic.dev');
  });

  afterAll(async () => {
    await db.close();
  });

  async function raiseAndDecideRfi(params: {
    packageId: number;
    layerId: number;
    from: string;
    to: string;
    fromZone?: number;
    toZone?: number;
    decision: 'Approved' | 'Rejected' | 'Partly approved';
    approvedFrom?: string;
    approvedTo?: string;
    rejectionReason?: string;
  }) {
    const createRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: params.packageId,
        layer_id: params.layerId,
        chainage_from: params.from,
        chainage_to: params.to,
        from_zone: params.fromZone ?? 0,
        to_zone: params.toZone ?? 0,
        submit_immediately: true,
      });
    expect(createRes.status).toBe(201);
    const rfiId = createRes.body.rfi.id;

    const schRes = await request(app)
      .post(`/api/rfis/${rfiId}/transition`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ target_status: 'Scheduled', expected_version: createRes.body.rfi.version });
    expect(schRes.status).toBe(200);

    const inspRes = await request(app)
      .post(`/api/rfis/${rfiId}/transition`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        target_status: 'Inspected',
        expected_version: schRes.body.rfi.version,
        inspection_notes: 'Site check done',
      });
    expect(inspRes.status).toBe(200);

    const decRes = await request(app)
      .post(`/api/rfis/${rfiId}/transition`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        target_status: params.decision,
        expected_version: inspRes.body.rfi.version,
        approved_from: params.approvedFrom,
        approved_to: params.approvedTo,
        rejection_reason: params.rejectionReason,
      });
    return decRes;
  }

  it('executes the exact panel test scenario: missing stretch error, partial approval 0.3 km, split revision, and overlap protection', async () => {
    // Lookup PKG-1 layers
    const pkgsRes = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${contractorToken}`);
    const pkg1 = pkgsRes.body.packages.find((p: { code: string }) => p.code === 'PKG-1');
    const gsbLayer = pkg1.layers.find((l: { code: string }) => l.code === 'GSB');
    const wmmLayer = pkg1.layers.find((l: { code: string }) => l.code === 'WMM');

    // Baseline WMM km done in seed: 3.5 + 0.5 = 4.0 km
    const dashBefore = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    const wmmBefore = dashBefore.body.layer_summary.find((l: { code: string }) => l.code === 'WMM').km_done;

    // 1. Approve GSB on 10+000 to 10+500 and 10+700 to 11+000
    const gsb1 = await raiseAndDecideRfi({
      packageId: pkg1.id,
      layerId: gsbLayer.id,
      from: '10+000',
      to: '10+500',
      decision: 'Approved',
    });
    expect(gsb1.status).toBe(200);

    const gsb2 = await raiseAndDecideRfi({
      packageId: pkg1.id,
      layerId: gsbLayer.id,
      from: '10+700',
      to: '11+000',
      decision: 'Approved',
    });
    expect(gsb2.status).toBe(200);

    // 2. Raise WMM RFI for 10+000 to 11+000 -> MUST be refused naming 10+500 to 10+700
    const badWmm = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: pkg1.id,
        layer_id: wmmLayer.id,
        chainage_from: '10+000',
        chainage_to: '11+000',
        submit_immediately: true,
      });
    expect(badWmm.status).toBe(400);
    expect(badWmm.body.error).toContain('GSB not approved on 10+500 to 10+700');

    // 3. Raise WMM for 10+000 to 10+500 and partly approve 10+000 to 10+300
    const partialWmm = await raiseAndDecideRfi({
      packageId: pkg1.id,
      layerId: wmmLayer.id,
      from: '10+000',
      to: '10+500',
      decision: 'Partly approved',
      approvedFrom: '10+000',
      approvedTo: '10+300',
      rejectionReason: 'Compaction failed on 10+300 to 10+500',
    });
    expect(partialWmm.status).toBe(200);
    expect(partialWmm.body.rfi.status).toBe('Partly approved');
    expect(partialWmm.body.splitChildren).toHaveLength(1);
    const splitChild = partialWmm.body.splitChildren[0];
    expect(splitChild.rfi_no).toBe(`${partialWmm.body.rfi.base_rfi_no}/R1`);
    expect(splitChild.status).toBe('Rejected');
    expect(splitChild.chainage_from_m).toBe(10300);
    expect(splitChild.chainage_to_m).toBe(10500);

    // Verify WMM km done increased by exactly 0.3 km!
    const dashAfter = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    const wmmAfter = dashAfter.body.layer_summary.find((l: { code: string }) => l.code === 'WMM').km_done;
    expect(Number((wmmAfter - wmmBefore).toFixed(3))).toBe(0.3);

    // 4. Attempting an overlapping WMM RFI on 10+200 to 10+400 must fail (overlaps 10+000..10+300)
    const overlapRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: pkg1.id,
        layer_id: wmmLayer.id,
        chainage_from: '10+200',
        chainage_to: '10+400',
      });
    expect(overlapRes.status).toBe(409);
    expect(overlapRes.body.error).toContain('Overlap detected');

    // 5. Contractor resubmits split child /R1 -> Submitted, Engineer inspects & approves
    const resubRes = await request(app)
      .post(`/api/rfis/${splitChild.id}/resubmit`)
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({ description: 'Re-rolled & density tested' });
    expect(resubRes.status).toBe(200);
    expect(resubRes.body.rfi.status).toBe('Submitted');

    // 6. Verify audit trail recorded every action on parent & split child
    const auditRes = await request(app)
      .get(`/api/audit?entity_type=RFI&entity_id=${partialWmm.body.rfi.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.logs.length).toBe(4);

    const childAuditRes = await request(app)
      .get(`/api/audit?entity_type=RFI&entity_id=${splitChild.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(childAuditRes.status).toBe(200);
    expect(childAuditRes.body.logs.length).toBe(2);
  });

  it('supports Variant B (Revoked approval -> flags upper layers at risk and drops progress) and historical as_on query', async () => {
    const pkgsRes = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${adminToken}`);
    const pkg1 = pkgsRes.body.packages.find((p: { code: string }) => p.code === 'PKG-1');

    const rfisRes = await request(app)
      .get(`/api/rfis?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${engineerToken}`);
    // PKG-1/GSB/0001 covers 0+000 to 4+000; upper layers WMM/DBM/BC overlap 0+000 to 4+000
    const gsb1 = rfisRes.body.rfis.find((r: { rfi_no: string }) => r.rfi_no === 'PKG-1/GSB/0001');

    const dashBefore = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    const gsbKmBefore = dashBefore.body.layer_summary.find((l: { code: string }) => l.code === 'GSB').km_done;

    const revokeRes = await request(app)
      .post(`/api/rfis/${gsb1.id}/revoke`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ reason: 'CBR lab re-test failed at 1+800', expected_version: gsb1.version });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.rfi.status).toBe('Revoked');
    expect(revokeRes.body.flaggedUpperRfis.length).toBeGreaterThan(0);

    const dashAfter = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    const gsbKmAfter = dashAfter.body.layer_summary.find((l: { code: string }) => l.code === 'GSB').km_done;
    expect(Number((gsbKmBefore - gsbKmAfter).toFixed(3))).toBe(4.0);

    // Historical Stretch Goal: querying as_on yesterday (before today's revocation) still shows GSB 0+000..4+000 as approved!
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
    const dashYesterday = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}&as_on=${yesterday}`)
      .set('Authorization', `Bearer ${pmToken}`);
    const gsbKmYesterday = dashYesterday.body.layer_summary.find((l: { code: string }) => l.code === 'GSB').km_done;
    expect(gsbKmYesterday).toBeGreaterThanOrEqual(6.5);
  });

  it('supports Variant A (Curing time) and Variant D (Minimum 100m except gap fill) on PKG-2', async () => {
    const pkgsRes = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${adminToken}`);
    const pkg2 = pkgsRes.body.packages.find((p: { code: string }) => p.code === 'PKG-2');
    const embLayer = pkg2.layers.find((l: { code: string }) => l.code === 'EMB');
    const sgLayer = pkg2.layers.find((l: { code: string }) => l.code === 'SG');
    const gsbLayer = pkg2.layers.find((l: { code: string }) => l.code === 'GSB');
    const wmmLayer = pkg2.layers.find((l: { code: string }) => l.code === 'WMM');

    // Variant D: 60m RFI with no surrounding approved gaps must be rejected
    const shortRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: pkg2.id,
        layer_id: embLayer.id,
        chainage_from: '1+000',
        chainage_to: '1+060',
      });
    expect(shortRes.status).toBe(400);
    expect(shortRes.body.error).toContain('Minimum RFI length is 100 m');

    // Approve 1+000..1+200 and 1+260..1+500 on EMB -> gap 1+200..1+260 is 60m between two approved stretches -> ALLOWED!
    await raiseAndDecideRfi({
      packageId: pkg2.id,
      layerId: embLayer.id,
      from: '1+000',
      to: '1+200',
      decision: 'Approved',
    });
    await raiseAndDecideRfi({
      packageId: pkg2.id,
      layerId: embLayer.id,
      from: '1+260',
      to: '1+500',
      decision: 'Approved',
    });
    const gapFillRes = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: pkg2.id,
        layer_id: embLayer.id,
        chainage_from: '1+200',
        chainage_to: '1+260',
        submit_immediately: true,
      });
    expect(gapFillRes.status).toBe(201);

    // Variant A: Approve SG then GSB on 1+000..1+200, then immediately try WMM -> blocked by GSB 24h curing time!
    await raiseAndDecideRfi({
      packageId: pkg2.id,
      layerId: sgLayer.id,
      from: '1+000',
      to: '1+200',
      decision: 'Approved',
    });
    await raiseAndDecideRfi({
      packageId: pkg2.id,
      layerId: gsbLayer.id,
      from: '1+000',
      to: '1+200',
      decision: 'Approved',
    });
    const curingBlocked = await request(app)
      .post('/api/rfis')
      .set('Authorization', `Bearer ${contractorToken}`)
      .send({
        package_id: pkg2.id,
        layer_id: wmmLayer.id,
        chainage_from: '1+000',
        chainage_to: '1+200',
      });
    expect(curingBlocked.status).toBe(400);
    expect(curingBlocked.body.error).toContain('Curing time not elapsed');
  });

  it('computes stuck stretches (>30d next layer & >48h inspection) and generates weekly PDF report', async () => {
    const pkgsRes = await request(app)
      .get('/api/packages')
      .set('Authorization', `Bearer ${pmToken}`);
    const pkg1 = pkgsRes.body.packages.find((p: { code: string }) => p.code === 'PKG-1');

    const dash = await request(app)
      .get(`/api/dashboard?package_id=${pkg1.id}`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.stuck_stretches.stalledNextLayer.length).toBeGreaterThan(0);
    expect(dash.body.stuck_stretches.pendingInspection.length).toBeGreaterThan(0);

    const pdfRes = await request(app)
      .get(`/api/packages/${pkg1.id}/weekly-report.pdf`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
  });
});
