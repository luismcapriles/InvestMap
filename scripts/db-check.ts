/**
 * Confirms the app can reach the Supabase Postgres database and that PostGIS
 * is enabled, before any data loading happens. Run with: npm run db:check
 */
import { getPool } from "../src/lib/db";

async function main() {
  console.log("Connecting to database...");
  const pool = getPool();

  const { rows } = await pool.query<{ version: string }>("SELECT postgis_version() AS version");
  console.log(`Connected. PostGIS version: ${rows[0].version}`);

  await pool.end();
}

main().catch((err) => {
  console.error("Database check failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
