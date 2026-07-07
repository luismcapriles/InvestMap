/**
 * Crime rates computation: Part 2 of the crime layer. For every tract with
 * a confident agency match (Part 1's `tract_agency_crosswalk`), looks up
 * that agency's violent and property rates (Part 1's `fbi_agencies`) and
 * stores them per tract, then computes the combined, metro-relative Crime
 * Risk score shown as the panel's headline. Upserts into `crime_rates`,
 * keyed by GEOID.
 *
 * Only tracts with match_status = 'matched' get a row — a tract with none
 * (match_status = 'not_available') simply has no row here, the same
 * "absence means not loaded" convention every other computed layer in this
 * project uses, so the API route naturally reports it as unavailable.
 *
 * CRIME RISK SCORE: each tract's violent and property rate is converted to
 * a PERCENTILE RANK (0 = lowest rate in the metro, 1 = highest) among every
 * tract that has both rates, then blended using the weights in
 * src/lib/crimeRisk.ts (default 60% violent / 40% property) — a relative
 * ranking within this metro, not an absolute rate threshold. Banded into
 * four levels using that same file's cutoff constants. A tract missing
 * either rate gets crime_index/crime_risk_band = NULL — never banded on a
 * partial pair. The weights and cutoffs live in ONE shared TS module (not
 * duplicated into this file's SQL) specifically so Phase 4's Investment
 * Grade calculation can import and reuse the exact same constants.
 *
 * Two passes: the first (plain join, no window function) is unchanged from
 * before this score existed — every matched tract still gets its raw rates
 * stored even if one is missing. The second pass (window function over
 * just the tracts with both rates) computes the percentiles and writes the
 * score/band back per tract.
 *
 * Idempotent — upserts by GEOID, safe to re-run. Re-run this after Part 1
 * reloads fbi_agencies or tract_agency_crosswalk.
 * Run with: npm run load:crime-rates
 */
import { getPool } from "../src/lib/db";
import { bandForCrimeIndex, CRIME_RISK_BANDS, CRIME_RISK_WEIGHTS } from "../src/lib/crimeRisk";

const SOURCE =
  "FBI Crime Data Explorer (CDE) API, mapped to tracts via Census TIGERweb place boundaries matched by name to FBI agencies (or, for villages with no police department of their own, the county sheriff)";

const UPSERT_SQL = `
  INSERT INTO crime_rates (geoid, agency_name, is_sheriff_fallback, violent_rate_per_1000, property_rate_per_1000, year, source)
  SELECT
    c.geoid,
    a.agency_name,
    c.is_sheriff_fallback,
    a.violent_rate_per_1000,
    a.property_rate_per_1000,
    a.year,
    $1
  FROM tract_agency_crosswalk c
  JOIN fbi_agencies a ON a.ori = c.matched_ori
  WHERE c.match_status = 'matched'
  ON CONFLICT (geoid) DO UPDATE SET
    agency_name = EXCLUDED.agency_name,
    is_sheriff_fallback = EXCLUDED.is_sheriff_fallback,
    violent_rate_per_1000 = EXCLUDED.violent_rate_per_1000,
    property_rate_per_1000 = EXCLUDED.property_rate_per_1000,
    year = EXCLUDED.year,
    source = EXCLUDED.source,
    updated_at = now();
`;

interface PercentileRow {
  geoid: string;
  violent_percentile: string;
  property_percentile: string;
}

async function main() {
  const pool = getPool();

  console.log("Computing per-tract crime rates from the tract-to-agency crosswalk...");
  const result = await pool.query(UPSERT_SQL, [SOURCE]);
  console.log(`  ...upserted ${(result.rowCount ?? 0).toLocaleString()} tracts.`);

  // Reset any prior score/band before recomputing — a tract that used to
  // have both rates but no longer does (e.g. after a Part 1 re-run) must
  // not keep a stale score.
  await pool.query("UPDATE crime_rates SET crime_index = NULL, crime_risk_band = NULL");

  console.log("\nComputing metro-relative violent/property percentiles and the combined Crime Risk score...");
  const { rows: percentileRows } = await pool.query<PercentileRow>(
    `SELECT
       geoid,
       percent_rank() OVER (ORDER BY violent_rate_per_1000 ASC) AS violent_percentile,
       percent_rank() OVER (ORDER BY property_rate_per_1000 ASC) AS property_percentile
     FROM crime_rates
     WHERE violent_rate_per_1000 IS NOT NULL AND property_rate_per_1000 IS NOT NULL`
  );
  console.log(`  ...${percentileRows.length.toLocaleString()} tracts have both rates and can be scored.`);

  const bandCounts: Record<string, number> = Object.fromEntries(CRIME_RISK_BANDS.map((b) => [b, 0]));
  for (const row of percentileRows) {
    const crimeIndex =
      CRIME_RISK_WEIGHTS.violent * Number(row.violent_percentile) +
      CRIME_RISK_WEIGHTS.property * Number(row.property_percentile);
    const band = bandForCrimeIndex(crimeIndex);
    bandCounts[band] += 1;
    await pool.query(`UPDATE crime_rates SET crime_index = $1, crime_risk_band = $2 WHERE geoid = $3`, [
      crimeIndex,
      band,
      row.geoid,
    ]);
  }

  const { rows: totals } = await pool.query<{
    total_matched: string;
    not_scored: string;
  }>(
    `SELECT count(*) AS total_matched, count(*) FILTER (WHERE crime_risk_band IS NULL) AS not_scored FROM crime_rates`
  );

  console.log(`\nCrime Risk bands (out of ${Number(totals[0].total_matched).toLocaleString()} tracts with a matched agency):`);
  console.log(`  Low: ${bandCounts.low.toLocaleString()}`);
  console.log(`  Moderate: ${bandCounts.moderate.toLocaleString()}`);
  console.log(`  High: ${bandCounts.high.toLocaleString()}`);
  console.log(`  Very High: ${bandCounts.very_high.toLocaleString()}`);
  console.log(`  Not available (missing a rate): ${Number(totals[0].not_scored).toLocaleString()}`);

  await pool.end();
}

main().catch((err) => {
  console.error("Crime rates computation failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
