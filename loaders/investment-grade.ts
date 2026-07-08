/**
 * Investment Grade engine (Phase 4a). Two passes in one script:
 *
 * PART 1 computes each tract's 0-100 percentile-rank score for every
 * metric in INVESTMENT_GRADE_METRICS (src/lib/investmentGrade.ts) and
 * stores it in `investment_grade`. For each metric, the raw value comes
 * from the layer that already computed it (crime_rates, market_metrics,
 * acs_demographics, rail_access, school_access + schools). A tract missing
 * that raw value gets no row for that metric — never imputed or guessed —
 * so its *_score column stays NULL. Percentile rank is computed via
 * Postgres's own percent_rank(), ordered ASC or DESC per the metric's
 * `direction` so every stored score consistently means "100 = best for
 * this metric," regardless of the raw value's own units or direction.
 *
 * The schools metric is the one exception needing a real query rather than
 * a single column: a tract's raw schools value is the average of whichever
 * of its nearest elementary/middle/high ISBE tiers (SCHOOL_TIER_SCORES)
 * are available, computed via a UNION ALL across the three nearest-school
 * columns in school_access.
 *
 * PART 2 combines those *_score columns into one composite grade_score per
 * tract: a weighted average using INVESTMENT_GRADE_DEFAULT_WEIGHTS, with
 * any metric a tract lacks simply dropped from both the numerator and the
 * weight total (dividing by only the AVAILABLE weight is what "rescales
 * the rest to sum to 100" — no separate rescaling step needed).
 * completeness_pct records what share of total intended weight was
 * actually available; below INVESTMENT_GRADE_MIN_COMPLETENESS the tract
 * gets no grade_score/letter_grade at all ("insufficient data"). Graded
 * tracts (completeness met) are then percentile-ranked against EACH OTHER
 * on grade_score and banded via bandForGradePercentile — a second
 * percent_rank pass, same reasoning as crime_rates' bands, so each band
 * holds its intended share of graded tracts regardless of how grade_score
 * happens to be distributed.
 *
 * Idempotent — resets every computed column before recomputing, so a tract
 * that loses a metric (or crosses the completeness threshold) on a later
 * data reload never keeps a stale value.
 * Run with: npm run load:investment-grade
 */
import { getPool } from "../src/lib/db";
import {
  bandForGradePercentile,
  INVESTMENT_GRADE_BANDS,
  INVESTMENT_GRADE_DEFAULT_WEIGHTS,
  INVESTMENT_GRADE_METRICS,
  INVESTMENT_GRADE_MIN_COMPLETENESS,
  SCHOOL_TIER_SCORES,
  type InvestmentGradeMetricId,
} from "../src/lib/investmentGrade";

const SCHOOL_TIER_CASE = Object.entries(SCHOOL_TIER_SCORES)
  .map(([designation, score]) => `WHEN '${designation}' THEN ${score}`)
  .join(" ");

const SCHOOLS_RAW_SQL = `
  WITH tiers AS (
    SELECT sa.geoid, s.summative_designation AS designation
    FROM school_access sa JOIN schools s ON s.id = sa.nearest_elementary_id
    WHERE s.summative_designation IS NOT NULL
    UNION ALL
    SELECT sa.geoid, s.summative_designation
    FROM school_access sa JOIN schools s ON s.id = sa.nearest_middle_id
    WHERE s.summative_designation IS NOT NULL
    UNION ALL
    SELECT sa.geoid, s.summative_designation
    FROM school_access sa JOIN schools s ON s.id = sa.nearest_high_id
    WHERE s.summative_designation IS NOT NULL
  )
  SELECT geoid, AVG(CASE designation ${SCHOOL_TIER_CASE} END) AS raw
  FROM tiers
  GROUP BY geoid
`;

const METRIC_SOURCE: Record<InvestmentGradeMetricId, { column: string; sql: string }> = {
  crime: {
    column: "crime_score",
    sql: `SELECT geoid, crime_index AS raw FROM crime_rates WHERE crime_index IS NOT NULL`,
  },
  appreciation: {
    column: "appreciation_score",
    sql: `SELECT geoid, pct_appreciation_1yr AS raw FROM market_metrics WHERE pct_appreciation_1yr IS NOT NULL`,
  },
  income: {
    column: "income_score",
    sql: `SELECT geoid, median_household_income AS raw FROM acs_demographics WHERE median_household_income IS NOT NULL`,
  },
  transit: {
    column: "transit_score",
    sql: `SELECT geoid, nearest_station_distance_miles AS raw FROM rail_access WHERE nearest_station_distance_miles IS NOT NULL`,
  },
  ownerOccupancy: {
    column: "owner_occupancy_score",
    sql: `SELECT geoid, pct_owner_occupied AS raw FROM acs_demographics WHERE pct_owner_occupied IS NOT NULL`,
  },
  schools: { column: "schools_score", sql: SCHOOLS_RAW_SQL },
  populationGrowth: {
    column: "population_growth_score",
    sql: `SELECT geoid, pct_population_change AS raw FROM acs_demographics WHERE pct_population_change IS NOT NULL`,
  },
  vacancy: {
    column: "vacancy_score",
    sql: `SELECT geoid, pct_vacant AS raw FROM acs_demographics WHERE pct_vacant IS NOT NULL`,
  },
  rentYield: {
    column: "rent_yield_score",
    sql: `SELECT geoid, rent_yield_pct AS raw FROM market_metrics WHERE rent_yield_pct IS NOT NULL`,
  },
};

interface RankedRow {
  geoid: string;
  raw: string;
  pct: string;
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function main() {
  const pool = getPool();

  // Every tract gets a row (columns start/reset NULL) so later UPDATEs are
  // plain matches, not upserts.
  await pool.query(`INSERT INTO investment_grade (geoid) SELECT geoid FROM tracts ON CONFLICT (geoid) DO NOTHING`);

  console.log("PART 1: Computing normalized 0-100 scores for each Investment Grade metric...\n");

  for (const metric of INVESTMENT_GRADE_METRICS) {
    const { column, sql } = METRIC_SOURCE[metric.id];
    const orderDir = metric.direction === "higherIsBetter" ? "ASC" : "DESC";

    await pool.query(`UPDATE investment_grade SET ${column} = NULL`);

    const { rows } = await pool.query<RankedRow>(
      `SELECT geoid, raw::text AS raw, percent_rank() OVER (ORDER BY raw ${orderDir}) AS pct FROM (${sql}) t`
    );

    if (rows.length > 0) {
      await pool.query(
        `UPDATE investment_grade ig
         SET ${column} = t.score
         FROM unnest($1::text[], $2::numeric[]) AS t(geoid, score)
         WHERE ig.geoid = t.geoid`,
        [rows.map((r) => r.geoid), rows.map((r) => Number(r.pct) * 100)]
      );
    }

    const rawValues = rows.map((r) => Number(r.raw)).sort((a, b) => a - b);
    const scoreValues = rows.map((r) => Number(r.pct) * 100).sort((a, b) => a - b);

    const fmt = (n: number | null, digits = 1) => (n === null ? "—" : n.toFixed(digits));
    console.log(
      `${metric.id.padEnd(17)} n=${rows.length.toString().padStart(5)}  ` +
        `score(min/median/max)=${fmt(scoreValues[0])}/${fmt(median(scoreValues))}/${fmt(scoreValues[scoreValues.length - 1])}  ` +
        `raw(min/median/max)=${fmt(rawValues[0], 3)}/${fmt(median(rawValues), 3)}/${fmt(rawValues[rawValues.length - 1], 3)}  ` +
        `[${metric.direction}]`
    );
  }

  console.log("\nPART 2: Computing the composite Investment Grade...");

  await pool.query(`UPDATE investment_grade SET grade_score = NULL, letter_grade = NULL, completeness_pct = NULL`);

  const metricColumns = INVESTMENT_GRADE_METRICS.map((m) => METRIC_SOURCE[m.id].column);
  const { rows: scoreRows } = await pool.query<Record<string, string | null> & { geoid: string }>(
    `SELECT geoid, ${metricColumns.join(", ")} FROM investment_grade`
  );

  interface Composite {
    geoid: string;
    gradeScore: number | null;
    completenessPct: number;
  }

  const composites: Composite[] = scoreRows.map((row) => {
    let weightedSum = 0;
    let availableWeight = 0;
    for (const metric of INVESTMENT_GRADE_METRICS) {
      const column = METRIC_SOURCE[metric.id].column;
      const raw = row[column];
      const weight = INVESTMENT_GRADE_DEFAULT_WEIGHTS[metric.id];
      if (raw !== null && weight > 0) {
        weightedSum += Number(raw) * weight;
        availableWeight += weight;
      }
    }
    const completeness = availableWeight / 100; // INVESTMENT_GRADE_DEFAULT_WEIGHTS sums to 100
    const gradeScore =
      availableWeight > 0 && completeness >= INVESTMENT_GRADE_MIN_COMPLETENESS
        ? weightedSum / availableWeight
        : null;
    return { geoid: row.geoid, gradeScore, completenessPct: completeness * 100 };
  });

  await pool.query(
    `UPDATE investment_grade ig
     SET grade_score = t.grade_score, completeness_pct = t.completeness_pct
     FROM unnest($1::text[], $2::numeric[], $3::numeric[]) AS t(geoid, grade_score, completeness_pct)
     WHERE ig.geoid = t.geoid`,
    [composites.map((c) => c.geoid), composites.map((c) => c.gradeScore), composites.map((c) => c.completenessPct)]
  );

  const gradedCount = composites.filter((c) => c.gradeScore !== null).length;
  const insufficientCount = composites.length - gradedCount;

  const { rows: percentileRows } = await pool.query<{ geoid: string; pct: string }>(
    `SELECT geoid, percent_rank() OVER (ORDER BY grade_score ASC) AS pct
     FROM investment_grade WHERE grade_score IS NOT NULL`
  );

  const bandCounts: Record<string, number> = Object.fromEntries(INVESTMENT_GRADE_BANDS.map((b) => [b, 0]));
  const banded = percentileRows.map((row) => {
    const band = bandForGradePercentile(Number(row.pct));
    bandCounts[band] += 1;
    return { geoid: row.geoid, band };
  });

  if (banded.length > 0) {
    await pool.query(
      `UPDATE investment_grade ig
       SET letter_grade = t.band
       FROM unnest($1::text[], $2::text[]) AS t(geoid, band)
       WHERE ig.geoid = t.geoid`,
      [banded.map((b) => b.geoid), banded.map((b) => b.band)]
    );
  }

  console.log(`\nTotal tracts: ${composites.length.toLocaleString()}`);
  console.log(`Graded: ${gradedCount.toLocaleString()}  Insufficient data: ${insufficientCount.toLocaleString()}`);
  console.log("Grade bands (of graded tracts):");
  for (const band of INVESTMENT_GRADE_BANDS) {
    console.log(`  ${band.padEnd(3)} ${bandCounts[band].toLocaleString()}`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Investment Grade loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
