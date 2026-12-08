/**
 * Builds a fresh, isolated `intentos_test` database once per run so tests
 * never touch the demo database.
 *
 * Import order matters: scripts/seed.ts loads .env.local with `override: true`
 * at module scope, so the database name must be set AFTER that import, not
 * before it.
 */
export async function setup(): Promise<void> {
  const { runSeed } = await import('../scripts/seed');
  const { disconnectDB } = await import('../src/lib/db/connect');

  process.env.MONGODB_DB_NAME = 'intentos_test';
  await runSeed({ quiet: true });
  await disconnectDB();
}
