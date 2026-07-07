/**
 * ZIP metrics loader: loads Zillow's published home value and rent indexes
 * into `zip_metrics`, one row per Illinois ZIP code. This is Part 1 (half
 * A) of the home value/rent layer — Part 1 (half B, loaders/tract-
 * zip-crosswalk.ts) maps each tract to its dominant ZIP separately; Part 2
 * (a later step) combines the two to compute each tract's market metrics.
 *
 * Sources (confirmed live before use, re-downloaded fresh every run):
 *   - ZHVI (Zillow Home Value Index), ZIP-level, smoothed & seasonally
 *     adjusted, typical-value tier (35th-65th percentile):
 *     files.zillowstatic.com/research/public_csvs/zhvi/
 *     Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv
 *   - ZORI (Zillow Observed Rent Index), ZIP-level, smoothed & seasonally
 *     adjusted, all homes plus multifamily:
 *     files.zillowstatic.com/research/public_csvs/zori/
 *     Zip_zori_uc_sfrcondomfr_sm_sa_month.csv
 *
 * Both files are wide: one column per calendar month since the index
 * started (2000 for ZHVI, 2015 for ZORI), oldest to newest, plus a handful
 * of identifying columns (RegionName = ZIP, State, etc.) — only those plus
 * the three needed month columns are read per row, not the full history.
 *
 * AUTO-LATEST MONTH: rather than hardcode a month, this loader reads
 * whichever date column is LAST in each file's own header (Zillow appends a
 * new column every month, it doesn't reformat existing ones), then walks
 * back 12 and 60 columns from there for the prior-year and prior-5-year
 * figures — the same "detect the newest available, don't hardcode it" idea
 * already used for the ACS vintage and the ISBE report card year. Data_month
 * reflects whichever file (ZHVI) supplies the canonical date; if ZORI's own
 * latest month differs, that's logged, not silently ignored.
 *
 * NEVER FABRICATED: filtered to Illinois ZIPs only (our tracts are only
 * ever in Illinois, so a dominant ZIP is always an Illinois ZIP). A ZIP
 * missing from either file — or missing enough history for the 12- or
 * 60-month lookback — gets NULL for that specific column, never a guessed
 * or zeroed value.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): Zillow
 * periodically revises historical figures, so a straight upsert could
 * leave stale values in columns a newer run didn't happen to touch.
 * Run with: npm run load:zip-metrics
 */
import { getPool } from "../src/lib/db";
import { parseCsvLine } from "../src/lib/csv";

const ZHVI_URL =
  "https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv";
const ZORI_URL =
  "https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_sa_month.csv";
const SOURCE =
  "Zillow Research — Zillow Home Value Index (ZHVI, smoothed/seasonally adjusted, typical-value tier) and Zillow Observed Rent Index (ZORI, smoothed/seasonally adjusted, all homes plus multifamily), ZIP-code level";
const ONE_YEAR_MONTHS = 12;
const FIVE_YEAR_MONTHS = 60;

const DATE_COLUMN_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

interface ZillowSeries {
  latestMonth: string;
  byZip: Map<string, { latest: number | null; twelveMoAgo: number | null; sixtyMoAgo: number | null }>;
}

async function fetchZillowSeries(url: string, label: string): Promise<ZillowSeries> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${label}: HTTP ${res.status}`);
  }
  const text = await res.text();
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = parseCsvLine(lines[0]);

  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i === -1) throw new Error(`${label} is missing expected column "${name}" — its format may have changed.`);
    return i;
  };
  const regionNameIdx = col("RegionName");
  const stateIdx = col("State");

  const dateIndexes = header
    .map((name, idx) => ({ name, idx }))
    .filter(({ name }) => DATE_COLUMN_PATTERN.test(name));
  if (dateIndexes.length === 0) {
    throw new Error(`${label} has no recognizable monthly date columns — its format may have changed.`);
  }
  const latestCol = dateIndexes[dateIndexes.length - 1];
  const twelveMoAgoCol = dateIndexes[dateIndexes.length - 1 - ONE_YEAR_MONTHS];
  const sixtyMoAgoCol = dateIndexes[dateIndexes.length - 1 - FIVE_YEAR_MONTHS];

  const toNullableNumber = (raw: string | undefined): number | null => {
    if (raw === undefined || raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };

  const byZip = new Map<string, { latest: number | null; twelveMoAgo: number | null; sixtyMoAgo: number | null }>();
  for (const line of lines.slice(1)) {
    const parts = parseCsvLine(line);
    if (parts[stateIdx] !== "IL") continue;
    const zip = parts[regionNameIdx];
    byZip.set(zip, {
      latest: toNullableNumber(parts[latestCol.idx]),
      twelveMoAgo: twelveMoAgoCol ? toNullableNumber(parts[twelveMoAgoCol.idx]) : null,
      sixtyMoAgo: sixtyMoAgoCol ? toNullableNumber(parts[sixtyMoAgoCol.idx]) : null,
    });
  }

  return { latestMonth: latestCol.name, byZip };
}

const UPSERT_SQL = `
  INSERT INTO zip_metrics (
    zip, state, home_value_latest, home_value_12mo_ago, home_value_60mo_ago,
    rent_latest, rent_12mo_ago, rent_60mo_ago, data_month, source
  )
  VALUES ($1, 'IL', $2, $3, $4, $5, $6, $7, $8, $9)
  ON CONFLICT (zip) DO UPDATE SET
    state = EXCLUDED.state,
    home_value_latest = EXCLUDED.home_value_latest,
    home_value_12mo_ago = EXCLUDED.home_value_12mo_ago,
    home_value_60mo_ago = EXCLUDED.home_value_60mo_ago,
    rent_latest = EXCLUDED.rent_latest,
    rent_12mo_ago = EXCLUDED.rent_12mo_ago,
    rent_60mo_ago = EXCLUDED.rent_60mo_ago,
    data_month = EXCLUDED.data_month,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  console.log("Fetching Zillow ZHVI (home value index)...");
  const zhvi = await fetchZillowSeries(ZHVI_URL, "ZHVI");
  console.log(`  ...latest month: ${zhvi.latestMonth}; ${zhvi.byZip.size.toLocaleString()} Illinois ZIPs.`);

  console.log("Fetching Zillow ZORI (rent index)...");
  const zori = await fetchZillowSeries(ZORI_URL, "ZORI");
  console.log(`  ...latest month: ${zori.latestMonth}; ${zori.byZip.size.toLocaleString()} Illinois ZIPs.`);

  if (zori.latestMonth !== zhvi.latestMonth) {
    console.warn(
      `  NOTE: ZORI's latest month (${zori.latestMonth}) differs from ZHVI's (${zhvi.latestMonth}). Using ZHVI's month as the stored data_month; each figure still comes from its own file's own latest column.`
    );
  }

  const allZips = new Set([...zhvi.byZip.keys(), ...zori.byZip.keys()]);
  console.log(`\nLoading ${allZips.size.toLocaleString()} Illinois ZIPs into the database (full replace)...`);

  const pool = getPool();
  await pool.query("TRUNCATE zip_metrics");
  let withHomeValue = 0;
  let withRent = 0;
  for (const zip of allZips) {
    const hv = zhvi.byZip.get(zip);
    const rent = zori.byZip.get(zip);
    if (hv?.latest != null) withHomeValue += 1;
    if (rent?.latest != null) withRent += 1;
    await pool.query(UPSERT_SQL, [
      zip,
      hv?.latest ?? null,
      hv?.twelveMoAgo ?? null,
      hv?.sixtyMoAgo ?? null,
      rent?.latest ?? null,
      rent?.twelveMoAgo ?? null,
      rent?.sixtyMoAgo ?? null,
      zhvi.latestMonth,
      SOURCE,
    ]);
  }

  console.log(
    `Loaded ${allZips.size.toLocaleString()} Illinois ZIPs: ${withHomeValue.toLocaleString()} with a home value, ${withRent.toLocaleString()} with a rent figure (data month: ${zhvi.latestMonth}).`
  );

  await pool.end();
}

main().catch((err) => {
  console.error("ZIP metrics loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
