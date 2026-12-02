import path from 'node:path';

export const config = {
  port: Number(process.env.PORT || 3001),
  jwtSecret: process.env.JWT_SECRET || 'rodic-rfi-super-secret-dev-key-change-in-prod',
  databaseUrl: process.env.DATABASE_URL || '',
  sqlitePath: process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data', 'rodic_rfi.db'),
  nodeEnv: process.env.NODE_ENV || 'development',
};
