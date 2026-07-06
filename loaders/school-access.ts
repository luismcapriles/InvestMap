/**
 * School access computation: Part 2 of the school ratings layer. For every
 * tract, finds the nearest elementary, middle, and high school (distance
 * from the tract's centroid) using the shared computeNearestPointLayer()
 * helper from src/lib/spatial.ts — the same "nearest point" pattern already
 * used for rail, grocery, hospitals, and parks, called once per level
 * against the one shared `schools` table (Part 1). Upserts into
 * `school_access`, keyed by GEOID.
 *
 * Each school's name and Summative Designation are looked up fresh at
 * request time in the API route (a join to `schools`, same as rail_access
 * does for station names) rather than duplicated here — school_access only
 * stores the nearest id and distance per level, so a rating change from
 * re-running Part 1 is reflected immediately without re-running this script.
 *
 * Idempotent — upserts by GEOID, safe to re-run. Re-run this after Part 1
 * reloads or updates schools.
 * Run with: npm run load:school-access
 */
import { getPool } from "../src/lib/db";
import { computeNearestPointLayer } from "../src/lib/spatial";

// Kept generic (no hardcoded release year) since loaders/schools.ts
// auto-detects ISBE's latest release each run — the specific school year is
// shown in the panel from each school's own school_year column instead.
const SOURCE =
  "Illinois State Board of Education (ISBE), Illinois Report Card Public Data Set; school locations from the National Center for Education Statistics (NCES) Common Core of Data and EDGE geocoded Public School Locations, 2024-25";

const LEVELS: { level: "elementary" | "middle" | "high"; idColumn: string; distanceColumn: string }[] = [
  { level: "elementary", idColumn: "nearest_elementary_id", distanceColumn: "nearest_elementary_distance_miles" },
  { level: "middle", idColumn: "nearest_middle_id", distanceColumn: "nearest_middle_distance_miles" },
  { level: "high", idColumn: "nearest_high_id", distanceColumn: "nearest_high_distance_miles" },
];

async function main() {
  const pool = getPool();

  for (const { level, idColumn, distanceColumn } of LEVELS) {
    console.log(`Computing nearest ${level} school per tract...`);
    const tractsUpdated = await computeNearestPointLayer({
      pool,
      pointsTable: "schools",
      targetTable: "school_access",
      nearestIdColumn: idColumn,
      distanceColumn,
      pointsFilter: `level = '${level}'`,
      source: SOURCE,
    });
    console.log(`  ...updated ${tractsUpdated.toLocaleString()} tracts.`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error("School access computation failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
