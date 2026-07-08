/**
 * Chicago building/code violations loader (Phase 3h, Part 2). Pulls the
 * last CHICAGO_OVERLAY_WINDOW_MONTHS of the City of Chicago Data Portal's
 * "Building Violations" dataset (Socrata id 22u3-xenr — confirmed live and
 * current before use) into `chicago_violations`.
 *
 * VISUAL OVERLAY ONLY — see loaders/chicago-crimes.ts's header for the
 * shared conventions (full replace every run, why the window slides, why
 * rows without a geocoded location are skipped) this loader follows too.
 *
 * Run with: npm run load:chicago-violations
 */
import { getPool } from "../src/lib/db";
import { CHICAGO_OVERLAY_WINDOW_MONTHS } from "../src/lib/chicagoOverlays";

const DATASET_ID = "22u3-xenr";
const BASE_URL = `https://data.cityofchicago.org/resource/${DATASET_ID}.json`;
const SOURCE = "City of Chicago Data Portal — Building Violations (Socrata 22u3-xenr)";
const PAGE_SIZE = 5000;

interface ViolationRow {
  id: string;
  violation_code?: string;
  violation_description?: string;
  violation_date: string;
  latitude?: string;
  longitude?: string;
}

function windowStart(): Date {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - CHICAGO_OVERLAY_WINDOW_MONTHS);
  return d;
}

async function fetchPage(whereClause: string, offset: number): Promise<ViolationRow[]> {
  const params = new URLSearchParams({
    $select: "id,violation_code,violation_description,violation_date,latitude,longitude",
    $where: whereClause,
    $order: "violation_date",
    $limit: String(PAGE_SIZE),
    $offset: String(offset),
  });
  const res = await fetch(`${BASE_URL}?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Chicago violations API request failed: HTTP ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as ViolationRow[];
}

const BATCH_INSERT_SQL = `
  INSERT INTO chicago_violations (id, violation_code, violation_description, occurred_at, geom, source)
  SELECT id, violation_code, violation_description, occurred_at,
         ST_SetSRID(ST_MakePoint(lon, lat), 4326), $7
  FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[], $5::double precision[], $6::double precision[])
    AS t(id, violation_code, violation_description, occurred_at, lon, lat)
  ON CONFLICT (id) DO UPDATE SET
    violation_code = EXCLUDED.violation_code,
    violation_description = EXCLUDED.violation_description,
    occurred_at = EXCLUDED.occurred_at,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function insertBatch(pool: ReturnType<typeof getPool>, rows: ViolationRow[]): Promise<number> {
  const geocoded = rows.filter((r) => r.latitude && r.longitude);
  if (geocoded.length === 0) return 0;

  await pool.query(BATCH_INSERT_SQL, [
    geocoded.map((r) => r.id),
    geocoded.map((r) => r.violation_code ?? null),
    geocoded.map((r) => r.violation_description ?? null),
    geocoded.map((r) => r.violation_date),
    geocoded.map((r) => Number(r.longitude)),
    geocoded.map((r) => Number(r.latitude)),
    SOURCE,
  ]);
  return geocoded.length;
}

async function main() {
  const pool = getPool();
  const start = windowStart();
  const end = new Date();
  // Socrata's floating_timestamp comparison rejects the trailing "Z" that
  // toISOString() adds.
  const whereClause = `violation_date >= '${start.toISOString().replace("Z", "")}' AND latitude IS NOT NULL`;

  console.log(
    `Pulling Chicago building violations from ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (last ${CHICAGO_OVERLAY_WINDOW_MONTHS} months)...`
  );

  await pool.query("TRUNCATE chicago_violations");

  let offset = 0;
  let totalLoaded = 0;
  for (;;) {
    const page = await fetchPage(whereClause, offset);
    if (page.length === 0) break;

    const inserted = await insertBatch(pool, page);
    totalLoaded += inserted;
    offset += page.length;
    console.log(`  ...fetched ${offset.toLocaleString()} rows so far (${totalLoaded.toLocaleString()} geocoded and loaded).`);

    if (page.length < PAGE_SIZE) break;
  }

  await pool.query(
    `INSERT INTO chicago_overlay_loads (layer_id, window_start, window_end, row_count, source)
     VALUES ('chicago_violations', $1, $2, $3, $4)
     ON CONFLICT (layer_id) DO UPDATE SET
       window_start = EXCLUDED.window_start,
       window_end = EXCLUDED.window_end,
       row_count = EXCLUDED.row_count,
       source = EXCLUDED.source,
       pulled_at = now();`,
    [start.toISOString(), end.toISOString(), totalLoaded, SOURCE]
  );

  console.log(`\nLoaded ${totalLoaded.toLocaleString()} geocoded Chicago building violations into chicago_violations.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Chicago violations loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
