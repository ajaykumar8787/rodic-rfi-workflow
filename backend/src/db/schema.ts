import { DbClient } from './client';

export async function initializeSchema(db: DbClient): Promise<void> {
  const pk =
    db.dialect === 'postgres' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';

  await db.execRaw(`
    CREATE TABLE IF NOT EXISTS users (
      id ${pk},
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('Contractor', 'Engineer', 'PM', 'Admin')),
      company TEXT NOT NULL DEFAULT 'Rodic Infrastructure',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS packages (
      id ${pk},
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      contractor_name TEXT NOT NULL,
      start_chainage_m INTEGER NOT NULL DEFAULT 0,
      end_chainage_m INTEGER NOT NULL DEFAULT 20000,
      enable_curing_time INTEGER NOT NULL DEFAULT 0,
      enable_revoked_approval INTEGER NOT NULL DEFAULT 1,
      enable_realignment INTEGER NOT NULL DEFAULT 0,
      realignment_equations TEXT NOT NULL DEFAULT '[]',
      enable_min_length INTEGER NOT NULL DEFAULT 0,
      min_length_m INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS layers (
      id ${pk},
      package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      layer_order INTEGER NOT NULL,
      curing_hours INTEGER NOT NULL DEFAULT 0,
      UNIQUE(package_id, code),
      UNIQUE(package_id, layer_order)
    );

    CREATE TABLE IF NOT EXISTS rfis (
      id ${pk},
      rfi_no TEXT NOT NULL UNIQUE,
      base_rfi_no TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      parent_rfi_id INTEGER REFERENCES rfis(id),
      superseded_by_rfi_id INTEGER REFERENCES rfis(id),
      is_split_pending_resubmit INTEGER NOT NULL DEFAULT 0,
      package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
      layer_id INTEGER NOT NULL REFERENCES layers(id) ON DELETE CASCADE,
      chainage_from_m INTEGER NOT NULL,
      chainage_to_m INTEGER NOT NULL,
      from_zone INTEGER NOT NULL DEFAULT 0,
      to_zone INTEGER NOT NULL DEFAULT 0,
      linear_from_m INTEGER NOT NULL,
      linear_to_m INTEGER NOT NULL,
      approved_from_m INTEGER,
      approved_to_m INTEGER,
      approved_linear_from_m INTEGER,
      approved_linear_to_m INTEGER,
      status TEXT NOT NULL CHECK (status IN (
        'Draft', 'Submitted', 'Scheduled', 'Inspected',
        'Approved', 'Rejected', 'Partly approved', 'Revoked'
      )),
      description TEXT NOT NULL DEFAULT '',
      inspection_notes TEXT NOT NULL DEFAULT '',
      rejection_reason TEXT NOT NULL DEFAULT '',
      revocation_reason TEXT NOT NULL DEFAULT '',
      at_risk INTEGER NOT NULL DEFAULT 0,
      at_risk_reason TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id),
      assigned_engineer_id INTEGER REFERENCES users(id),
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      submitted_at TEXT,
      scheduled_at TEXT,
      scheduled_for TEXT,
      inspected_at TEXT,
      approved_at TEXT,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_rfis_pkg_layer ON rfis(package_id, layer_id);
    CREATE INDEX IF NOT EXISTS idx_rfis_status ON rfis(status);

    CREATE TABLE IF NOT EXISTS monthly_plans (
      id ${pk},
      package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
      layer_id INTEGER NOT NULL REFERENCES layers(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      planned_km DOUBLE PRECISION NOT NULL,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL,
      UNIQUE(package_id, layer_id, month)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id ${pk},
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      entity_ref TEXT NOT NULL,
      action TEXT NOT NULL,
      field_name TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      actor_id INTEGER REFERENCES users(id),
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
  `);
}
