/**
 * Applies db/schema.sql to the database. Idempotent — safe to re-run.
 * Run with: npm run db:migrate
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "../src/lib/db";

async function main() {
  const schemaPath = join(__dirname, "..", "db", "schema.sql");
  const schema = readFileSync(schemaPath, "utf8");

  console.log("Applying schema...");
  const pool = getPool();
  await pool.query(schema);
  console.log("Schema applied: tracts, acs_demographics tables ready.");

  await pool.end();
}

main().catch((err) => {
  console.error("Migration failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
