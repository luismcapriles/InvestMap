/**
 * Tract-to-ZIP crosswalk loader: for every tract, finds its DOMINANT ZIP —
 * the ZIP code covering the largest share of that tract's own residential
 * addresses — and stores it in `tract_zip_crosswalk`. This is Part 1 (half
 * B) of the home value/rent layer; loaders/zip-metrics.ts (half A) loads
 * the actual Zillow figures per ZIP separately. Part 2 (a later step)
 * combines the two.
 *
 * Source: HUD's official USPS ZIP Code Crosswalk Files, via the HUD USER
 * API (confirmed live before use — huduser.gov/hudapi/public/usps). Uses
 * crosswalk type 6, "tract-zip": for this direction, HUD's own res_ratio is
 * defined relative to the TRACT (what share of the tract's residential
 * addresses fall in this ZIP), which is exactly "dominant ZIP for the
 * tract" — the reverse of the more commonly seen "zip-tract" direction
 * (type 1), whose ratio is relative to the ZIP instead and would answer a
 * different question ("which tract has most of this ZIP's addresses").
 *
 * Requires a free HUD USER API key (huduser.gov/hudapi/public/register),
 * set as HUD_API_KEY in .env.local — sent as an Authorization: Bearer
 * header, the same "server-only secret" pattern as CENSUS_API_KEY.
 *
 * AUTO-LATEST QUARTER: no year/quarter is passed in the request, so HUD
 * returns its own current default (latest available quarter) — read back
 * from the response and stored as crosswalk_vintage, rather than assumed.
 *
 * NEVER GUESSED: a tract with no crosswalk row at all (e.g. an
 * entirely-non-residential tract, like a Lake Michigan water tract) simply
 * gets no row in `tract_zip_crosswalk` — never a fabricated ZIP.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): HUD revises
 * this crosswalk quarterly, so a straight upsert could leave a tract's
 * stale dominant-ZIP row behind after boundaries or addresses shift.
 * Run with: npm run load:tract-zip-crosswalk
 */
import { getPool } from "../src/lib/db";

const HUD_USPS_API_URL = "https://www.huduser.gov/hudapi/public/usps";
const TRACT_ZIP_CROSSWALK_TYPE = 6;
const SOURCE = "U.S. Department of Housing and Urban Development (HUD), USPS ZIP Code Crosswalk Files (tract-to-ZIP), via the HUD USER API";

interface CrosswalkRow {
  tract: string;
  geoid: string;
  res_ratio: number;
}

interface HudUspsResponse {
  year?: string;
  quarter?: string;
  results?: CrosswalkRow[];
}

async function fetchTractZipCrosswalk(apiKey: string): Promise<{ vintage: string; rows: CrosswalkRow[] }> {
  const params = new URLSearchParams({ type: String(TRACT_ZIP_CROSSWALK_TYPE), query: "IL" });
  const res = await fetch(`${HUD_USPS_API_URL}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`HUD USPS crosswalk API request failed: HTTP ${res.status} — ${body.slice(0, 300)}`);
  }
  const body = (await res.json()) as { data?: HudUspsResponse } & HudUspsResponse;
  // HUD's own example client code reads response.json()["data"]["results"],
  // but this is defensive in case a given endpoint version returns the
  // fields unwrapped instead.
  const payload = body.data ?? body;
  if (!Array.isArray(payload.results)) {
    throw new Error(`HUD USPS crosswalk API returned an unexpected response shape: ${JSON.stringify(body).slice(0, 300)}`);
  }
  // HUD's own "quarter" value is a bare digit (e.g. "1"), not "Q1" —
  // normalize for a readable vintage label regardless of which form a
  // future response actually uses.
  const quarterLabel = payload.quarter ? (payload.quarter.startsWith("Q") ? payload.quarter : `Q${payload.quarter}`) : null;
  const vintage = payload.year && quarterLabel ? `${payload.year} ${quarterLabel}` : "unknown vintage";
  return { vintage, rows: payload.results };
}

const UPSERT_SQL = `
  INSERT INTO tract_zip_crosswalk (geoid, zip, residential_ratio, crosswalk_vintage, source)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (geoid) DO UPDATE SET
    zip = EXCLUDED.zip,
    residential_ratio = EXCLUDED.residential_ratio,
    crosswalk_vintage = EXCLUDED.crosswalk_vintage,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const apiKey = process.env.HUD_API_KEY;
  if (!apiKey) {
    throw new Error("HUD_API_KEY is not set. Get a free key at huduser.gov/hudapi/public/register and add it to .env.local.");
  }

  const pool = getPool();
  const { rows: tractRows } = await pool.query<{ geoid: string }>("SELECT geoid FROM tracts");
  const ourTractGeoids = new Set(tractRows.map((r) => r.geoid));
  console.log(`This project has ${ourTractGeoids.size.toLocaleString()} tracts to match.`);

  console.log("Fetching the HUD USPS ZIP-to-Tract crosswalk (tract-zip direction) for Illinois...");
  const { vintage, rows } = await fetchTractZipCrosswalk(apiKey);
  console.log(`  ...${rows.length.toLocaleString()} tract-ZIP rows statewide (crosswalk vintage: ${vintage}).`);

  const rowsByTract = new Map<string, CrosswalkRow[]>();
  for (const row of rows) {
    if (!ourTractGeoids.has(row.tract)) continue;
    const list = rowsByTract.get(row.tract);
    if (list) list.push(row);
    else rowsByTract.set(row.tract, [row]);
  }

  console.log(`\nLoading dominant-ZIP mapping into the database (full replace)...`);
  await pool.query("TRUNCATE tract_zip_crosswalk");
  let matched = 0;
  for (const [tract, candidates] of rowsByTract) {
    const dominant = candidates.reduce((best, row) => (row.res_ratio > best.res_ratio ? row : best));
    await pool.query(UPSERT_SQL, [tract, dominant.geoid, dominant.res_ratio, vintage, SOURCE]);
    matched += 1;
  }

  const unmatched = ourTractGeoids.size - matched;
  console.log(
    `Matched ${matched.toLocaleString()} of ${ourTractGeoids.size.toLocaleString()} tracts to a dominant ZIP (${unmatched.toLocaleString()} unmatched).`
  );
  if (unmatched / ourTractGeoids.size > 0.05) {
    console.log(
      `WARNING: over 5% of tracts did not match a ZIP — this may signal a crosswalk problem (e.g. a tract GEOID format mismatch) rather than genuinely ZIP-less tracts.`
    );
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Tract-to-ZIP crosswalk loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
