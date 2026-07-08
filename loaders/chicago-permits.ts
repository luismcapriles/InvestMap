/**
 * Chicago building permits loader (Phase 3h, Part 2). Pulls the last
 * CHICAGO_OVERLAY_WINDOW_MONTHS of the City of Chicago Data Portal's
 * "Building Permits" dataset (Socrata id ydr8-5enu — confirmed live and
 * current before use) into `chicago_permits`.
 *
 * VISUAL OVERLAY ONLY — see loaders/chicago-crimes.ts's header for the
 * shared conventions (full replace every run, why the window slides, why
 * rows without a geocoded location are skipped) this loader follows too.
 *
 * Run with: npm run load:chicago-permits
 */
import { getPool } from "../src/lib/db";
import { CHICAGO_OVERLAY_WINDOW_MONTHS } from "../src/lib/chicagoOverlays";

const DATASET_ID = "ydr8-5enu";
const BASE_URL = `https://data.cityofchicago.org/resource/${DATASET_ID}.json`;
const SOURCE = "City of Chicago Data Portal — Building Permits (Socrata ydr8-5enu)";
const PAGE_SIZE = 5000;

interface PermitRow {
  id: string;
  permit_: string;
  permit_type?: string;
  work_description?: string;
  issue_date: string;
  latitude?: string;
  longitude?: string;
}

function windowStart(): Date {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - CHICAGO_OVERLAY_WINDOW_MONTHS);
  return d;
}

async function fetchPage(whereClause: string, offset: number): Promise<PermitRow[]> {
  const params = new URLSearchParams({
    $select: "id,permit_,permit_type,work_description,issue_date,latitude,longitude",
    $where: whereClause,
    $order: "issue_date",
    $limit: String(PAGE_SIZE),
    $offset: String(offset),
  });
  const res = await fetch(`${BASE_URL}?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Chicago permits API request failed: HTTP ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PermitRow[];
}

const BATCH_INSERT_SQL = `
  INSERT INTO chicago_permits (id, permit_number, permit_type, work_description, issued_at, geom, source)
  SELECT id, permit_number, permit_type, work_description, issued_at,
         ST_SetSRID(ST_MakePoint(lon, lat), 4326), $8
  FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::double precision[], $7::double precision[])
    AS t(id, permit_number, permit_type, work_description, issued_at, lon, lat)
  ON CONFLICT (id) DO UPDATE SET
    permit_number = EXCLUDED.permit_number,
    permit_type = EXCLUDED.permit_type,
    work_description = EXCLUDED.work_description,
    issued_at = EXCLUDED.issued_at,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function insertBatch(pool: ReturnType<typeof getPool>, rows: PermitRow[]): Promise<number> {
  const geocoded = rows.filter((r) => r.latitude && r.longitude);
  if (geocoded.length === 0) return 0;

  await pool.query(BATCH_INSERT_SQL, [
    geocoded.map((r) => r.id),
    geocoded.map((r) => r.permit_ ?? null),
    geocoded.map((r) => r.permit_type ?? null),
    geocoded.map((r) => r.work_description ?? null),
    geocoded.map((r) => r.issue_date),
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
  const whereClause = `issue_date >= '${start.toISOString().replace("Z", "")}' AND latitude IS NOT NULL`;

  console.log(
    `Pulling Chicago building permits from ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (last ${CHICAGO_OVERLAY_WINDOW_MONTHS} months)...`
  );

  await pool.query("TRUNCATE chicago_permits");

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
     VALUES ('chicago_permits', $1, $2, $3, $4)
     ON CONFLICT (layer_id) DO UPDATE SET
       window_start = EXCLUDED.window_start,
       window_end = EXCLUDED.window_end,
       row_count = EXCLUDED.row_count,
       source = EXCLUDED.source,
       pulled_at = now();`,
    [start.toISOString(), end.toISOString(), totalLoaded, SOURCE]
  );

  console.log(`\nLoaded ${totalLoaded.toLocaleString()} geocoded Chicago building permits into chicago_permits.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Chicago permits loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
