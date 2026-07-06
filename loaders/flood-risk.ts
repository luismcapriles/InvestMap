/**
 * Flood risk computation: Part 2 of the flood risk layer. For every tract,
 * computes what share of its area falls within an SFHA (FEMA's high-risk,
 * 1%-annual-chance floodplain), using `flood_zones` (Part 1) as a POLYGON
 * OVERLAY — unlike every "nearest point" layer in this project, this
 * measures area intersection, not distance from a centroid. Upserts into
 * `flood_risk`, keyed by GEOID.
 *
 * AREA MATH: every area is computed via a ::geography cast (a real geodesic
 * calculation over the sphere), never raw lat/lon degrees — degrees are not
 * equal-area, so comparing them directly would give a wrong percentage.
 *
 * HANDLING UNMAPPED AREAS HONESTLY: FEMA has not mapped every square foot of
 * these counties (e.g. Zone D / unstudied areas). If less than
 * COVERAGE_THRESHOLD of a tract's own area is covered by ANY flood_zones
 * polygon (any zone, not just SFHA), a computed percentage would understate
 * true risk by silently treating the unmapped remainder as "no risk" — so
 * that tract's risk is marked 'not_determined' instead, with pct_area_sfha
 * left NULL. A tract is never reported as 0% risk just because it wasn't
 * mapped.
 *
 * Idempotent — upserts by GEOID, safe to re-run. Re-run this after Part 1
 * reloads or updates flood_zones.
 * Run with: npm run load:flood-risk
 */
import { getPool } from "../src/lib/db";

// A tiny sliver of an unmapped corner (e.g. a boundary-line rounding
// artifact) shouldn't be enough to call an otherwise-fully-mapped tract
// "not determined" — mirrors the same 99% "clean match" tolerance used for
// tract boundary slivers in loaders/opportunity-zones.ts.
const COVERAGE_THRESHOLD = 0.99;

// Below this, a nonzero SFHA area is almost certainly a boundary-touching
// floating-point artifact (two polygons sharing an edge), not real overlap.
const MIN_MEANINGFUL_PCT = 0.05;

async function main() {
  const pool = getPool();

  const { rows: sourceRows } = await pool.query<{ source: string; retrieved_at: string }>(
    `SELECT source, max(updated_at) AS retrieved_at
     FROM flood_zones
     GROUP BY source
     ORDER BY count(*) DESC
     LIMIT 1`
  );
  if (sourceRows.length === 0) {
    throw new Error(
      "No flood_zones data found — run `npm run load:flood-zones` (Part 1) before computing flood risk."
    );
  }
  const { source, retrieved_at: retrievedAt } = sourceRows[0];

  const { rows: tracts } = await pool.query<{ geoid: string }>(`SELECT geoid FROM tracts ORDER BY geoid`);
  console.log(`Computing per-tract flood risk for ${tracts.length.toLocaleString()} tracts (one tract at a time — a single all-tracts query timed out on the database's statement timeout)...`);

  let yes = 0;
  let no = 0;
  let notDetermined = 0;
  let done = 0;

  for (const { geoid } of tracts) {
    // Scoped to one tract at a time: ST_Union over every flood_zones
    // fragment intersecting the WHOLE metro area in a single query timed
    // out on Supabase's statement timeout. Per-tract, the GIST index keeps
    // each query fast, since it only touches the handful of fragments
    // actually overlapping that one tract.
    const { rows } = await pool.query<{
      tract_area: string;
      mapped_area: string;
      sfha_area: string;
    }>(
      `SELECT
         ST_Area(t.geom::geography) AS tract_area,
         COALESCE(ST_Area(ST_Intersection(t.geom, u.mapped_geom)::geography), 0) AS mapped_area,
         COALESCE(ST_Area(ST_Intersection(t.geom, u.sfha_geom)::geography), 0) AS sfha_area
       FROM tracts t
       CROSS JOIN LATERAL (
         SELECT
           ST_Union(fz.geom) AS mapped_geom,
           ST_Union(fz.geom) FILTER (WHERE fz.is_sfha) AS sfha_geom
         FROM flood_zones fz
         WHERE ST_Intersects(fz.geom, t.geom)
       ) u
       WHERE t.geoid = $1`,
      [geoid]
    );
    const row = rows[0];
    const tractArea = Number(row.tract_area);
    const mappedArea = Number(row.mapped_area);
    const sfhaArea = Number(row.sfha_area);
    const mappedFraction = tractArea > 0 ? mappedArea / tractArea : 0;

    let pctAreaSfha: number | null;
    let isHighRisk: "yes" | "no" | "not_determined";

    if (mappedFraction < COVERAGE_THRESHOLD) {
      pctAreaSfha = null;
      isHighRisk = "not_determined";
      notDetermined += 1;
    } else {
      const pct = tractArea > 0 ? (sfhaArea / tractArea) * 100 : 0;
      pctAreaSfha = pct;
      isHighRisk = pct >= MIN_MEANINGFUL_PCT ? "yes" : "no";
      if (isHighRisk === "yes") yes += 1;
      else no += 1;
    }

    await pool.query(
      `INSERT INTO flood_risk (geoid, pct_area_sfha, is_high_risk, source, retrieved_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (geoid) DO UPDATE SET
         pct_area_sfha = EXCLUDED.pct_area_sfha,
         is_high_risk = EXCLUDED.is_high_risk,
         source = EXCLUDED.source,
         retrieved_at = EXCLUDED.retrieved_at,
         updated_at = now();`,
      [geoid, pctAreaSfha, isHighRisk, source, retrievedAt]
    );

    done += 1;
    if (done % 200 === 0 || done === tracts.length) {
      console.log(`  ...${done.toLocaleString()}/${tracts.length.toLocaleString()} tracts done`);
    }
  }

  console.log(
    `Computed flood risk for ${tracts.length.toLocaleString()} tracts: ${yes.toLocaleString()} high-risk (yes), ${no.toLocaleString()} not high-risk (no), ${notDetermined.toLocaleString()} not determined (FEMA coverage under ${(COVERAGE_THRESHOLD * 100).toFixed(0)}% of tract area).`
  );

  await pool.end();
}

main().catch((err) => {
  console.error("Flood risk computation failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
