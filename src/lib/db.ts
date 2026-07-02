import { Pool } from "pg";
import { config } from "dotenv";
import { join } from "node:path";

// Next.js loads .env.local automatically for the app itself, but standalone
// loader/migration scripts (run via tsx) are separate processes and need it
// loaded explicitly. Calling this twice (e.g. also inside Next.js) is a no-op
// for vars that are already set.
config({ path: join(process.cwd(), ".env.local"), quiet: true });

/**
 * Shared Postgres connection pool (Supabase + PostGIS). Only ever imported
 * from Route Handlers and standalone loader scripts (both server-side) —
 * never from a Client Component — so DATABASE_URL never reaches the browser.
 */
let pool: Pool | null = null;

export function getPool(): Pool {
  if (pool) return pool;

  const host = process.env.PGHOST;
  const password = process.env.PGPASSWORD;
  if (!host || !password) {
    throw new Error(
      "PGHOST and/or PGPASSWORD are not set. Add your Supabase database host and password to .env.local."
    );
  }

  // Passed as discrete fields (not a single connection URL) so special
  // characters in the password never need URL-encoding.
  pool = new Pool({
    host,
    port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
    user: process.env.PGUSER || "postgres",
    password,
    database: process.env.PGDATABASE || "postgres",
    ssl: { rejectUnauthorized: false },
    max: 5,
  });
  return pool;
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const result = await getPool().query(text, params);
  return result.rows as T[];
}
