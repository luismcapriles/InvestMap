/**
 * Chicago crime heatmap loader (Phase 3h, Part 1). Pulls the last
 * CHICAGO_OVERLAY_WINDOW_MONTHS of the City of Chicago Data Portal's
 * "Crimes - 2001 to Present" dataset (Socrata id ijzp-q8t2 — confirmed live
 * and current before use) into `chicago_crimes`.
 *
 * VISUAL OVERLAY ONLY: this table is never joined to tracts and never read
 * by anything that feeds the Investment Grade or any tract score — only by
 * the viewport API route that draws the heatmap layer on the map.
 *
 * Full replace every run (TRUNCATE then insert): the pull window slides
 * forward each time this runs, so there's no incremental append and no
 * risk of a stale out-of-window row lingering.
 *
 * Rows without a geocoded location are skipped (can't be plotted). Paged
 * in batches of PAGE_SIZE via Socrata's $limit/$offset, inserted in the
 * same batches via a single multi-row statement per page (226k+ rows is
 * too many for one-row-at-a-time inserts to finish in reasonable time).
 *
 * Run with: npm run load:chicago-crimes
 */
import { getPool } from "../src/lib/db";
import { CHICAGO_OVERLAY_WINDOW_MONTHS } from "../src/lib/chicagoOverlays";

const DATASET_ID = "ijzp-q8t2";
const BASE_URL = `https://data.cityofchicago.org/resource/${DATASET_ID}.json`;
const SOURCE = "City of Chicago Data Portal — Crimes - 2001 to Present (Socrata ijzp-q8t2)";
const PAGE_SIZE = 5000;

interface CrimeRow {
  id: string;
  date: string;
  primary_type?: string;
  description?: string;
  location_description?: string;
  arrest?: boolean;
  latitude?: string;
  longitude?: string;
}

function windowStart(): Date {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - CHICAGO_OVERLAY_WINDOW_MONTHS);
  return d;
}

async function fetchPage(whereClause: string, offset: number): Promise<CrimeRow[]> {
  const params = new URLSearchParams({
    $select: "id,date,primary_type,description,location_description,arrest,latitude,longitude",
    $where: whereClause,
    $order: "date",
    $limit: String(PAGE_SIZE),
    $offset: String(offset),
  });
  const res = await fetch(`${BASE_URL}?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Chicago crimes API request failed: HTTP ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as CrimeRow[];
}

const BATCH_INSERT_SQL = `
  INSERT INTO chicago_crimes (id, occurred_at, primary_type, description, location_description, arrest, geom, source)
  SELECT id, occurred_at, primary_type, description, location_description, arrest,
         ST_SetSRID(ST_MakePoint(lon, lat), 4326), $9
  FROM unnest($1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::double precision[], $8::double precision[])
    AS t(id, occurred_at, primary_type, description, location_description, arrest, lon, lat)
  ON CONFLICT (id) DO UPDATE SET
    occurred_at = EXCLUDED.occurred_at,
    primary_type = EXCLUDED.primary_type,
    description = EXCLUDED.description,
    location_description = EXCLUDED.location_description,
    arrest = EXCLUDED.arrest,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function insertBatch(pool: ReturnType<typeof getPool>, rows: CrimeRow[]): Promise<number> {
  const geocoded = rows.filter((r) => r.latitude && r.longitude);
  if (geocoded.length === 0) return 0;

  await pool.query(BATCH_INSERT_SQL, [
    geocoded.map((r) => r.id),
    geocoded.map((r) => r.date),
    geocoded.map((r) => r.primary_type ?? null),
    geocoded.map((r) => r.description ?? null),
    geocoded.map((r) => r.location_description ?? null),
    geocoded.map((r) => r.arrest ?? null),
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
  // toISOString() adds — strip it (the API treats these as naive local
  // timestamps, not UTC-suffixed ones).
  const whereClause = `date >= '${start.toISOString().replace("Z", "")}' AND latitude IS NOT NULL`;

  console.log(
    `Pulling Chicago crimes from ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} (last ${CHICAGO_OVERLAY_WINDOW_MONTHS} months)...`
  );

  await pool.query("TRUNCATE chicago_crimes");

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
     VALUES ('chicago_crimes', $1, $2, $3, $4)
     ON CONFLICT (layer_id) DO UPDATE SET
       window_start = EXCLUDED.window_start,
       window_end = EXCLUDED.window_end,
       row_count = EXCLUDED.row_count,
       source = EXCLUDED.source,
       pulled_at = now();`,
    [start.toISOString(), end.toISOString(), totalLoaded, SOURCE]
  );

  console.log(`\nLoaded ${totalLoaded.toLocaleString()} geocoded Chicago crimes into chicago_crimes.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Chicago crimes loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
