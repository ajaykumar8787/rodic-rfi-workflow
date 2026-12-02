import fs from 'node:fs';
import path from 'node:path';
import { Pool, PoolClient } from 'pg';

export interface DbExecResult {
  changes: number;
  lastInsertRowid?: number;
}

export interface DbClient {
  readonly dialect: 'sqlite' | 'postgres';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<DbExecResult>;
  insertReturningId(sql: string, params?: unknown[]): Promise<number>;
  execRaw(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Replace ? placeholders with $1, $2, ... outside single-quoted SQL literals.
 */
function toPostgresParams(sql: string): string {
  let out = '';
  let idx = 1;
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      out += `$${idx++}`;
    } else {
      out += ch;
    }
  }
  return out;
}

type SqliteDatabaseSync = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
  close(): void;
};

export class SqliteDbClient implements DbClient {
  public readonly dialect = 'sqlite' as const;
  private db: SqliteDatabaseSync;
  private txChain: Promise<void> = Promise.resolve();

  constructor(sqlitePath: string) {
    if (sqlitePath !== ':memory:') {
      fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (path: string) => SqliteDatabaseSync;
    };
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  async execute(sql: string, params: unknown[] = []): Promise<DbExecResult> {
    const res = this.db.prepare(sql).run(...params);
    return {
      changes: Number(res.changes),
      lastInsertRowid: Number(res.lastInsertRowid),
    };
  }

  async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
    const row = this.db.prepare(sql).get(...params) as { id: number | bigint } | undefined;
    if (!row || row.id === undefined) {
      throw new Error('Expected RETURNING id from INSERT statement');
    }
    return Number(row.id);
  }

  async execRaw(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.txChain;
    this.txChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const txProxy: DbClient = {
        dialect: 'sqlite',
        query: (sql, params) => this.query(sql, params),
        get: (sql, params) => this.get(sql, params),
        execute: (sql, params) => this.execute(sql, params),
        insertReturningId: (sql, params) => this.insertReturningId(sql, params),
        execRaw: (sql) => this.execRaw(sql),
        transaction: (inner) => inner(txProxy),
        close: async () => {},
      };
      const result = await fn(txProxy);
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure if already rolled back
      }
      throw err;
    } finally {
      release();
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export class PostgresDbClient implements DbClient {
  public readonly dialect = 'postgres' as const;
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(toPostgresParams(sql), params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async execute(sql: string, params: unknown[] = []): Promise<DbExecResult> {
    const res = await this.pool.query(toPostgresParams(sql), params);
    return { changes: res.rowCount ?? 0 };
  }

  async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
    const res = await this.pool.query(toPostgresParams(sql), params);
    const id = res.rows[0]?.id;
    if (id === undefined) {
      throw new Error('Expected RETURNING id from INSERT statement');
    }
    return Number(id);
  }

  async execRaw(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txProxy: DbClient = {
        dialect: 'postgres',
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const r = await client.query(toPostgresParams(sql), params);
          return r.rows as R[];
        },
        get: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const r = await client.query(toPostgresParams(sql), params);
          return r.rows[0] as R | undefined;
        },
        execute: async (sql: string, params: unknown[] = []) => {
          const r = await client.query(toPostgresParams(sql), params);
          return { changes: r.rowCount ?? 0 };
        },
        insertReturningId: async (sql: string, params: unknown[] = []) => {
          const r = await client.query(toPostgresParams(sql), params);
          const id = r.rows[0]?.id;
          if (id === undefined) {
            throw new Error('Expected RETURNING id from INSERT statement');
          }
          return Number(id);
        },
        execRaw: async (sql: string) => {
          await client.query(sql);
        },
        transaction: (inner) => inner(txProxy),
        close: async () => {},
      };
      const result = await fn(txProxy);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createDbClient(options: { databaseUrl?: string; sqlitePath: string }): DbClient {
  if (options.databaseUrl && options.databaseUrl.startsWith('postgres')) {
    return new PostgresDbClient(options.databaseUrl);
  }
  return new SqliteDbClient(options.sqlitePath);
}
