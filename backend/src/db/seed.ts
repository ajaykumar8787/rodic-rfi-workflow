import bcrypt from 'bcryptjs';
import { DbClient } from './client';

function daysAgoIso(days: number, hoursOffset = 0): string {
  const ms = Date.now() - days * 24 * 3600 * 1000 - hoursOffset * 3600 * 1000;
  return new Date(ms).toISOString();
}

function monthKeyOffset(offsetMonths: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offsetMonths);
  return d.toISOString().slice(0, 7);
}

export async function seedDatabaseIfEmpty(db: DbClient): Promise<void> {
  const userCount = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM users');
  if (Number(userCount?.cnt || 0) > 0) {
    return;
  }

  await db.transaction(async (tx) => {
    const pwHash = bcrypt.hashSync('password123', 10);
    const nowIso = new Date().toISOString();

    const contractorId = await tx.insertReturningId(
      `INSERT INTO users (name, email, password_hash, role, company, created_at)
       VALUES (?, ?, ?, 'Contractor', ?, ?) RETURNING id`,
      ['Ramesh Infra Pvt Ltd', 'contractor@rodic.dev', pwHash, 'Ramesh Infra Pvt Ltd', nowIso]
    );
    const eng1Id = await tx.insertReturningId(
      `INSERT INTO users (name, email, password_hash, role, company, created_at)
       VALUES (?, ?, ?, 'Engineer', ?, ?) RETURNING id`,
      ['Er. A. Sharma', 'engineer1@rodic.dev', pwHash, 'Rodic Consultants', nowIso]
    );
    await tx.insertReturningId(
      `INSERT INTO users (name, email, password_hash, role, company, created_at)
       VALUES (?, ?, ?, 'Engineer', ?, ?) RETURNING id`,
      ['Er. P. Verma', 'engineer2@rodic.dev', pwHash, 'Rodic Consultants', nowIso]
    );
    const pmId = await tx.insertReturningId(
      `INSERT INTO users (name, email, password_hash, role, company, created_at)
       VALUES (?, ?, ?, 'PM', ?, ?) RETURNING id`,
      ['S. Nair (PM)', 'pm@rodic.dev', pwHash, 'Rodic Consultants', nowIso]
    );
    const adminId = await tx.insertReturningId(
      `INSERT INTO users (name, email, password_hash, role, company, created_at)
       VALUES (?, ?, ?, 'Admin', ?, ?) RETURNING id`,
      ['System Admin', 'admin@rodic.dev', pwHash, 'Rodic Consultants', nowIso]
    );

    // Package 1: Core Package (20 km, 0+000 to 20+000)
    const pkg1Id = await tx.insertReturningId(
      `INSERT INTO packages (
        code, name, contractor_name, start_chainage_m, end_chainage_m,
        enable_curing_time, enable_revoked_approval, enable_realignment, realignment_equations,
        enable_min_length, min_length_m, created_at
      ) VALUES (?, ?, ?, 0, 20000, 0, 1, 0, '[]', 0, 100, ?) RETURNING id`,
      ['PKG-1', 'NH-48 Six-Laning Package 1', 'Ramesh Infra Pvt Ltd', nowIso]
    );

    // Package 2: Variants Showcase Package (Realignment 14+600 -> 14+450, Curing Time, Min 100m)
    const pkg2Id = await tx.insertReturningId(
      `INSERT INTO packages (
        code, name, contractor_name, start_chainage_m, end_chainage_m,
        enable_curing_time, enable_revoked_approval, enable_realignment, realignment_equations,
        enable_min_length, min_length_m, created_at
      ) VALUES (?, ?, ?, 0, 20000, 1, 1, 1, ?, 1, 100, ?) RETURNING id`,
      [
        'PKG-2',
        'NH-48 Package 2 (Realignment & Curing)',
        'Ramesh Infra Pvt Ltd',
        JSON.stringify([{ back_m: 14600, ahead_m: 14450 }]),
        nowIso,
      ]
    );

    const layerDefs = [
      { code: 'EMB', name: 'Embankment', order: 1, curing: 0 },
      { code: 'SG', name: 'Subgrade', order: 2, curing: 0 },
      { code: 'GSB', name: 'Granular Sub-Base', order: 3, curing: 24 },
      { code: 'WMM', name: 'Wet Mix Macadam', order: 4, curing: 24 },
      { code: 'DBM', name: 'Dense Bituminous Macadam', order: 5, curing: 72 },
      { code: 'BC', name: 'Bituminous Concrete', order: 6, curing: 0 },
    ];

    const pkg1Layers: Record<string, number> = {};
    const pkg2Layers: Record<string, number> = {};

    for (const ld of layerDefs) {
      pkg1Layers[ld.code] = await tx.insertReturningId(
        `INSERT INTO layers (package_id, code, name, layer_order, curing_hours)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        [pkg1Id, ld.code, ld.name, ld.order, ld.curing]
      );
      pkg2Layers[ld.code] = await tx.insertReturningId(
        `INSERT INTO layers (package_id, code, name, layer_order, curing_hours)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        [pkg2Id, ld.code, ld.name, ld.order, ld.curing]
      );
    }

    // Helper to insert seeded RFI + audit entry
    async function seedRfi(p: {
      rfiNo: string;
      baseNo: string;
      rev?: number;
      parentId?: number | null;
      splitPending?: number;
      pkgId: number;
      layerId: number;
      fromM: number;
      toM: number;
      fromZone?: number;
      toZone?: number;
      linearFrom: number;
      linearTo: number;
      appFrom?: number | null;
      appTo?: number | null;
      appLinFrom?: number | null;
      appLinTo?: number | null;
      status: string;
      desc: string;
      inspNotes?: string;
      rejReason?: string;
      createdDaysAgo: number;
      submittedDaysAgo?: number;
      submittedHoursOffset?: number;
      approvedDaysAgo?: number;
    }): Promise<number> {
      const createdAt = daysAgoIso(p.createdDaysAgo);
      const submittedAt =
        p.submittedDaysAgo !== undefined
          ? daysAgoIso(p.submittedDaysAgo, p.submittedHoursOffset || 0)
          : null;
      const approvedAt = p.approvedDaysAgo !== undefined ? daysAgoIso(p.approvedDaysAgo) : null;

      const id = await tx.insertReturningId(
        `INSERT INTO rfis (
          rfi_no, base_rfi_no, revision, parent_rfi_id, is_split_pending_resubmit,
          package_id, layer_id, chainage_from_m, chainage_to_m, from_zone, to_zone,
          linear_from_m, linear_to_m, approved_from_m, approved_to_m,
          approved_linear_from_m, approved_linear_to_m,
          status, description, inspection_notes, rejection_reason,
          created_by, assigned_engineer_id, version, created_at, updated_at,
          submitted_at, approved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?) RETURNING id`,
        [
          p.rfiNo,
          p.baseNo,
          p.rev ?? 0,
          p.parentId ?? null,
          p.splitPending ?? 0,
          p.pkgId,
          p.layerId,
          p.fromM,
          p.toM,
          p.fromZone ?? 0,
          p.toZone ?? 0,
          p.linearFrom,
          p.linearTo,
          p.appFrom ?? null,
          p.appTo ?? null,
          p.appLinFrom ?? null,
          p.appLinTo ?? null,
          p.status,
          p.desc,
          p.inspNotes ?? '',
          p.rejReason ?? '',
          contractorId,
          p.status === 'Draft' || p.status === 'Submitted' ? null : eng1Id,
          createdAt,
          approvedAt || submittedAt || createdAt,
          submittedAt,
          approvedAt,
        ]
      );

      await tx.execute(
        `INSERT INTO audit_logs (
          entity_type, entity_id, entity_ref, action, field_name,
          old_value, new_value, actor_id, actor_name, actor_role, reason, created_at
        ) VALUES ('RFI', ?, ?, 'SEED_RFI', 'status', NULL, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          p.rfiNo,
          p.status,
          approvedAt ? eng1Id : contractorId,
          approvedAt ? 'Er. A. Sharma' : 'Ramesh Infra Pvt Ltd',
          approvedAt ? 'Engineer' : 'Contractor',
          p.desc,
          approvedAt || submittedAt || createdAt,
        ]
      );

      return id;
    }

    // --- PKG-1 Seed RFIs ---
    // Embankment: 0+000 to 09+500 + 10+000 to 11+500 (ready for panel GSB/WMM test!)
    await seedRfi({
      rfiNo: 'PKG-1/EMB/0001',
      baseNo: 'PKG-1/EMB/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.EMB,
      fromM: 0,
      toM: 4000,
      linearFrom: 0,
      linearTo: 4000,
      appFrom: 0,
      appTo: 4000,
      appLinFrom: 0,
      appLinTo: 4000,
      status: 'Approved',
      desc: 'Embankment compaction 0+000 to 4+000 (MDD >= 97%)',
      inspNotes: 'FDD tests passed across 8 test pits.',
      createdDaysAgo: 78,
      submittedDaysAgo: 77,
      approvedDaysAgo: 75,
    });
    await seedRfi({
      rfiNo: 'PKG-1/EMB/0002',
      baseNo: 'PKG-1/EMB/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.EMB,
      fromM: 4000,
      toM: 8000,
      linearFrom: 4000,
      linearTo: 8000,
      appFrom: 4000,
      appTo: 8000,
      appLinFrom: 4000,
      appLinTo: 8000,
      status: 'Approved',
      desc: 'Embankment lifts 4+000 to 8+000',
      inspNotes: 'Approved as per MoRTH Cl. 305.',
      createdDaysAgo: 58,
      submittedDaysAgo: 57,
      approvedDaysAgo: 55,
    });
    await seedRfi({
      rfiNo: 'PKG-1/EMB/0003',
      baseNo: 'PKG-1/EMB/0003',
      pkgId: pkg1Id,
      layerId: pkg1Layers.EMB,
      fromM: 8000,
      toM: 9500,
      linearFrom: 8000,
      linearTo: 9500,
      appFrom: 8000,
      appTo: 9500,
      appLinFrom: 8000,
      appLinTo: 9500,
      status: 'Approved',
      desc: 'Embankment 8+000 to 9+500 (next layer stalled >30d demo)',
      inspNotes: 'Compaction verified.',
      createdDaysAgo: 45,
      submittedDaysAgo: 44,
      approvedDaysAgo: 42,
    });
    await seedRfi({
      rfiNo: 'PKG-1/EMB/0004',
      baseNo: 'PKG-1/EMB/0004',
      pkgId: pkg1Id,
      layerId: pkg1Layers.EMB,
      fromM: 10000,
      toM: 11500,
      linearFrom: 10000,
      linearTo: 11500,
      appFrom: 10000,
      appTo: 11500,
      appLinFrom: 10000,
      appLinTo: 11500,
      status: 'Approved',
      desc: 'Embankment 10+000 to 11+500',
      inspNotes: 'Approved.',
      createdDaysAgo: 12,
      submittedDaysAgo: 11,
      approvedDaysAgo: 10,
    });

    // Subgrade
    await seedRfi({
      rfiNo: 'PKG-1/SG/0001',
      baseNo: 'PKG-1/SG/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.SG,
      fromM: 0,
      toM: 4000,
      linearFrom: 0,
      linearTo: 4000,
      appFrom: 0,
      appTo: 4000,
      appLinFrom: 0,
      appLinTo: 4000,
      status: 'Approved',
      desc: 'Subgrade CBR >= 8% (0+000 to 4+000)',
      inspNotes: 'Approved.',
      createdDaysAgo: 68,
      submittedDaysAgo: 67,
      approvedDaysAgo: 65,
    });
    await seedRfi({
      rfiNo: 'PKG-1/SG/0002',
      baseNo: 'PKG-1/SG/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.SG,
      fromM: 4000,
      toM: 7500,
      linearFrom: 4000,
      linearTo: 7500,
      appFrom: 4000,
      appTo: 7500,
      appLinFrom: 4000,
      appLinTo: 7500,
      status: 'Approved',
      desc: 'Subgrade 4+000 to 7+500 (6+500..7+500 GSB unstarted >30d)',
      inspNotes: 'Approved.',
      createdDaysAgo: 48,
      submittedDaysAgo: 47,
      approvedDaysAgo: 45,
    });
    await seedRfi({
      rfiNo: 'PKG-1/SG/0003',
      baseNo: 'PKG-1/SG/0003',
      pkgId: pkg1Id,
      layerId: pkg1Layers.SG,
      fromM: 10000,
      toM: 11500,
      linearFrom: 10000,
      linearTo: 11500,
      appFrom: 10000,
      appTo: 11500,
      appLinFrom: 10000,
      appLinTo: 11500,
      status: 'Approved',
      desc: 'Subgrade 10+000 to 11+500 (ready for GSB)',
      inspNotes: 'Approved.',
      createdDaysAgo: 7,
      submittedDaysAgo: 6,
      approvedDaysAgo: 5,
    });

    // GSB
    await seedRfi({
      rfiNo: 'PKG-1/GSB/0001',
      baseNo: 'PKG-1/GSB/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.GSB,
      fromM: 0,
      toM: 4000,
      linearFrom: 0,
      linearTo: 4000,
      appFrom: 0,
      appTo: 4000,
      appLinFrom: 0,
      appLinTo: 4000,
      status: 'Approved',
      desc: 'GSB Grading-I 200mm (0+000 to 4+000)',
      inspNotes: 'Gradation & FDD approved.',
      createdDaysAgo: 53,
      submittedDaysAgo: 52,
      approvedDaysAgo: 50,
    });
    await seedRfi({
      rfiNo: 'PKG-1/GSB/0002',
      baseNo: 'PKG-1/GSB/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.GSB,
      fromM: 4000,
      toM: 6500,
      linearFrom: 4000,
      linearTo: 6500,
      appFrom: 4000,
      appTo: 6500,
      appLinFrom: 4000,
      appLinTo: 6500,
      status: 'Approved',
      desc: 'GSB 4+000 to 6+500',
      inspNotes: 'Approved.',
      createdDaysAgo: 28,
      submittedDaysAgo: 27,
      approvedDaysAgo: 25,
    });

    // WMM (includes full approved, partial approved + split child, and >48h submitted)
    await seedRfi({
      rfiNo: 'PKG-1/WMM/0001',
      baseNo: 'PKG-1/WMM/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.WMM,
      fromM: 0,
      toM: 3500,
      linearFrom: 0,
      linearTo: 3500,
      appFrom: 0,
      appTo: 3500,
      appLinFrom: 0,
      appLinTo: 3500,
      status: 'Approved',
      desc: 'WMM 250mm in two layers (0+000 to 3+500)',
      inspNotes: 'Approved.',
      createdDaysAgo: 41,
      submittedDaysAgo: 40,
      approvedDaysAgo: 38,
    });
    const wmm2Id = await seedRfi({
      rfiNo: 'PKG-1/WMM/0002',
      baseNo: 'PKG-1/WMM/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.WMM,
      fromM: 3500,
      toM: 4500,
      linearFrom: 3500,
      linearTo: 4500,
      appFrom: 3500,
      appTo: 4000,
      appLinFrom: 3500,
      appLinTo: 4000,
      status: 'Partly approved',
      desc: 'WMM 3+500 to 4+500',
      inspNotes: '3+500 to 4+000 density passed; 4+000 to 4+500 edge rutting observed.',
      rejReason: 'Edge compaction below 98% MDD on 4+000 to 4+500',
      createdDaysAgo: 17,
      submittedDaysAgo: 16,
      approvedDaysAgo: 15,
    });
    await seedRfi({
      rfiNo: 'PKG-1/WMM/0002/R1',
      baseNo: 'PKG-1/WMM/0002',
      rev: 1,
      parentId: wmm2Id,
      splitPending: 1,
      pkgId: pkg1Id,
      layerId: pkg1Layers.WMM,
      fromM: 4000,
      toM: 4500,
      linearFrom: 4000,
      linearTo: 4500,
      status: 'Rejected',
      desc: 'Split from PKG-1/WMM/0002: WMM 3+500 to 4+500',
      rejReason: 'Edge compaction below 98% MDD on 4+000 to 4+500',
      createdDaysAgo: 15,
    });
    await seedRfi({
      rfiNo: 'PKG-1/WMM/0003',
      baseNo: 'PKG-1/WMM/0003',
      pkgId: pkg1Id,
      layerId: pkg1Layers.WMM,
      fromM: 4500,
      toM: 5500,
      linearFrom: 4500,
      linearTo: 5500,
      status: 'Submitted',
      desc: 'WMM 4+500 to 5+500 (submitted >72h ago for pending alert)',
      createdDaysAgo: 3,
      submittedDaysAgo: 3,
      submittedHoursOffset: 4,
    });

    // DBM
    await seedRfi({
      rfiNo: 'PKG-1/DBM/0001',
      baseNo: 'PKG-1/DBM/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.DBM,
      fromM: 0,
      toM: 3000,
      linearFrom: 0,
      linearTo: 3000,
      appFrom: 0,
      appTo: 3000,
      appLinFrom: 0,
      appLinTo: 3000,
      status: 'Approved',
      desc: 'DBM 80mm VG-40 (0+000 to 3+000)',
      inspNotes: 'Core density 98.4%, bitumen content 4.55%.',
      createdDaysAgo: 23,
      submittedDaysAgo: 22,
      approvedDaysAgo: 20,
    });
    await seedRfi({
      rfiNo: 'PKG-1/DBM/0002',
      baseNo: 'PKG-1/DBM/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.DBM,
      fromM: 3000,
      toM: 3500,
      linearFrom: 3000,
      linearTo: 3500,
      status: 'Scheduled',
      desc: 'DBM 3+000 to 3+500',
      createdDaysAgo: 3,
      submittedDaysAgo: 2,
      submittedHoursOffset: 12,
    });

    // BC (includes an Inspected RFI ready to test simultaneous two-engineer approval!)
    await seedRfi({
      rfiNo: 'PKG-1/BC/0001',
      baseNo: 'PKG-1/BC/0001',
      pkgId: pkg1Id,
      layerId: pkg1Layers.BC,
      fromM: 0,
      toM: 2000,
      linearFrom: 0,
      linearTo: 2000,
      appFrom: 0,
      appTo: 2000,
      appLinFrom: 0,
      appLinTo: 2000,
      status: 'Approved',
      desc: 'BC 40mm Wearing Course (0+000 to 2+000)',
      inspNotes: 'Riding quality IRI < 1.8 m/km. Approved.',
      createdDaysAgo: 12,
      submittedDaysAgo: 11,
      approvedDaysAgo: 10,
    });
    await seedRfi({
      rfiNo: 'PKG-1/BC/0002',
      baseNo: 'PKG-1/BC/0002',
      pkgId: pkg1Id,
      layerId: pkg1Layers.BC,
      fromM: 2000,
      toM: 2500,
      linearFrom: 2000,
      linearTo: 2500,
      status: 'Inspected',
      desc: 'BC 2+000 to 2+500 (ready for Engineer decision / simultaneous browser test)',
      inspNotes: 'Core extraction & Marshall stability completed on site.',
      createdDaysAgo: 2,
      submittedDaysAgo: 1,
    });

    // --- PKG-2 Seed RFIs (Realignment 14+600 -> 14+450 showcase) ---
    await seedRfi({
      rfiNo: 'PKG-2/EMB/0001',
      baseNo: 'PKG-2/EMB/0001',
      pkgId: pkg2Id,
      layerId: pkg2Layers.EMB,
      fromM: 14000,
      toM: 14600,
      fromZone: 0,
      toZone: 0,
      linearFrom: 14000,
      linearTo: 14600,
      appFrom: 14000,
      appTo: 14600,
      appLinFrom: 14000,
      appLinTo: 14600,
      status: 'Approved',
      desc: 'Embankment Pre-Jump 14+000 to 14+600 (Zone 0)',
      inspNotes: 'Approved up to equation point 14+600 BK.',
      createdDaysAgo: 20,
      submittedDaysAgo: 19,
      approvedDaysAgo: 18,
    });
    await seedRfi({
      rfiNo: 'PKG-2/EMB/0002',
      baseNo: 'PKG-2/EMB/0002',
      pkgId: pkg2Id,
      layerId: pkg2Layers.EMB,
      fromM: 14450,
      toM: 15000,
      fromZone: 1,
      toZone: 1,
      linearFrom: 14600,
      linearTo: 15150,
      appFrom: 14450,
      appTo: 15000,
      appLinFrom: 14600,
      appLinTo: 15150,
      status: 'Approved',
      desc: 'Embankment Post-Jump 14+450 to 15+000 (Zone 1, physical 550m)',
      inspNotes: 'Approved across realignment equation 14+450 AH.',
      createdDaysAgo: 16,
      submittedDaysAgo: 15,
      approvedDaysAgo: 14,
    });

    // Monthly plans for PKG-1 across 5 months (-2, -1, 0, +1, +2)
    const months = [
      monthKeyOffset(-2),
      monthKeyOffset(-1),
      monthKeyOffset(0),
      monthKeyOffset(1),
      monthKeyOffset(2),
    ];
    const planMatrix: Record<string, number[]> = {
      EMB: [4.5, 4.0, 3.5, 4.0, 4.0],
      SG: [3.5, 4.0, 3.5, 4.5, 4.5],
      GSB: [2.5, 3.5, 3.5, 4.5, 6.0],
      WMM: [1.5, 3.0, 3.5, 5.0, 7.0],
      DBM: [1.0, 2.5, 3.0, 5.5, 8.0],
      BC: [0.5, 2.0, 2.5, 6.0, 9.0],
    };

    for (const [code, vals] of Object.entries(planMatrix)) {
      for (let i = 0; i < months.length; i++) {
        await tx.execute(
          `INSERT INTO monthly_plans (package_id, layer_id, month, planned_km, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [pkg1Id, pkg1Layers[code], months[i], vals[i], pmId, nowIso]
        );
      }
    }

    // Seed an admin audit log
    await tx.execute(
      `INSERT INTO audit_logs (
        entity_type, entity_id, entity_ref, action, field_name,
        old_value, new_value, actor_id, actor_name, actor_role, reason, created_at
      ) VALUES ('PACKAGE', ?, 'PKG-1', 'SEED_SYSTEM', 'layers', NULL, 'EMB,SG,GSB,WMM,DBM,BC', ?, 'System Admin', 'Admin', 'Initial baseline packages and 6-layer hierarchy configured', ?)`,
      [pkg1Id, adminId, daysAgoIso(80)]
    );
  });
}
