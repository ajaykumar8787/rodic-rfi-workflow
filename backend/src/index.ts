import { createApp } from './app';
import { config } from './config';
import { createDbClient } from './db/client';
import { initializeSchema } from './db/schema';
import { seedDatabaseIfEmpty } from './db/seed';

async function main() {
  const db = createDbClient({
    databaseUrl: config.databaseUrl,
    sqlitePath: config.sqlitePath,
  });

  await initializeSchema(db);
  await seedDatabaseIfEmpty(db);

  const app = createApp(db);
  app.listen(config.port, () => {
    console.log(
      `[RODIC RFI Server] Listening on http://localhost:${config.port} (DB: ${db.dialect})`
    );
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
