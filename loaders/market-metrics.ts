/**
 * Market metrics computation: Part 2 of the home value/rent layer. For
 * every tract with a dominant ZIP (Part 1's `tract_zip_crosswalk`), looks
 * up that ZIP's Zillow figures (Part 1's `zip_metrics`) and computes:
 *   - typical home value (latest)
 *   - 1-year and 5-year appreciation (% change vs. 12 and 60 months ago)
 *   - typical rent (latest)
 *   - a gross rent-yield proxy: (rent * 12) / home value, as a percent —
 *     explicitly a PROXY (ignores taxes, vacancy, maintenance, financing),
 *     never labeled as a true return.
 * Upserts into `market_metrics`, keyed by GEOID.
 *
 * NEVER FABRICATED: every figure is NULL unless every input it depends on is
 * a real, non-null (and, for percentage math, non-zero-denominator) value —
 * e.g. 1-year appreciation is NULL if either the latest or the 12-months-ago
 * home value is missing, not computed from a partial pair. A tract with no
 * row at all in tract_zip_crosswalk (e.g. a Lake Michigan water tract) gets
 * no row here either — never a fabricated ZIP or value.
 *
 * This is plain arithmetic over an ordinary join (no expensive geometry, so
 * unlike loaders/flood-risk.ts's per-tract loop this runs as a single query).
 *
 * Idempotent — upserts by GEOID, safe to re-run. Re-run this after Part 1
 * reloads zip_metrics or tract_zip_crosswalk.
 * Run with: npm run load:market-metrics
 */
import { getPool } from "../src/lib/db";

const SOURCE =
  "Zillow Research (ZHVI home value index, ZORI rent index), ZIP-code level, mapped to tracts via HUD's USPS ZIP-to-Tract crosswalk";

const UPSERT_SQL = `
  INSERT INTO market_metrics (
    geoid, zip, home_value, pct_appreciation_1yr, pct_appreciation_5yr,
    rent, rent_yield_pct, data_month, source
  )
  SELECT
    c.geoid,
    c.zip,
    zm.home_value_latest,
    CASE
      WHEN zm.home_value_latest IS NOT NULL AND zm.home_value_12mo_ago IS NOT NULL AND zm.home_value_12mo_ago != 0
      THEN (zm.home_value_latest - zm.home_value_12mo_ago) / zm.home_value_12mo_ago * 100
    END AS pct_appreciation_1yr,
    CASE
      WHEN zm.home_value_latest IS NOT NULL AND zm.home_value_60mo_ago IS NOT NULL AND zm.home_value_60mo_ago != 0
      THEN (zm.home_value_latest - zm.home_value_60mo_ago) / zm.home_value_60mo_ago * 100
    END AS pct_appreciation_5yr,
    zm.rent_latest,
    CASE
      WHEN zm.rent_latest IS NOT NULL AND zm.home_value_latest IS NOT NULL AND zm.home_value_latest != 0
      THEN (zm.rent_latest * 12) / zm.home_value_latest * 100
    END AS rent_yield_pct,
    zm.data_month,
    $1
  FROM tract_zip_crosswalk c
  LEFT JOIN zip_metrics zm ON zm.zip = c.zip
  ON CONFLICT (geoid) DO UPDATE SET
    zip = EXCLUDED.zip,
    home_value = EXCLUDED.home_value,
    pct_appreciation_1yr = EXCLUDED.pct_appreciation_1yr,
    pct_appreciation_5yr = EXCLUDED.pct_appreciation_5yr,
    rent = EXCLUDED.rent,
    rent_yield_pct = EXCLUDED.rent_yield_pct,
    data_month = EXCLUDED.data_month,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const pool = getPool();

  console.log("Computing per-tract market metrics (home value, appreciation, rent, rent-yield proxy)...");
  const result = await pool.query(UPSERT_SQL, [SOURCE]);
  console.log(`  ...upserted ${(result.rowCount ?? 0).toLocaleString()} tracts.`);

  const { rows: coverage } = await pool.query<{
    total: string;
    with_home_value: string;
    with_appreciation_1yr: string;
    with_appreciation_5yr: string;
    with_rent: string;
    with_rent_yield: string;
  }>(
    `SELECT
       count(*) AS total,
       count(*) FILTER (WHERE home_value IS NOT NULL) AS with_home_value,
       count(*) FILTER (WHERE pct_appreciation_1yr IS NOT NULL) AS with_appreciation_1yr,
       count(*) FILTER (WHERE pct_appreciation_5yr IS NOT NULL) AS with_appreciation_5yr,
       count(*) FILTER (WHERE rent IS NOT NULL) AS with_rent,
       count(*) FILTER (WHERE rent_yield_pct IS NOT NULL) AS with_rent_yield
     FROM market_metrics`
  );
  const c = coverage[0];
  console.log(`\nCoverage across ${Number(c.total).toLocaleString()} tracts with a dominant ZIP:`);
  console.log(`  Home value: ${Number(c.with_home_value).toLocaleString()}`);
  console.log(`  1-year appreciation: ${Number(c.with_appreciation_1yr).toLocaleString()}`);
  console.log(`  5-year appreciation: ${Number(c.with_appreciation_5yr).toLocaleString()}`);
  console.log(`  Rent: ${Number(c.with_rent).toLocaleString()}`);
  console.log(`  Rent-yield proxy: ${Number(c.with_rent_yield).toLocaleString()}`);

  await pool.end();
}

main().catch((err) => {
  console.error("Market metrics computation failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
