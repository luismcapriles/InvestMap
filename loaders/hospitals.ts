/**
 * Hospital access loader: loads hospital locations from OpenStreetMap (via
 * the Overpass API) into `hospitals`, then computes each tract's distance
 * to the nearest hospital and hospital count within 5 miles (hospitals are
 * sparse, unlike grocery/rail's 1-mile radius) into `hospital_access` via
 * the reusable computeNearestPointLayer() helper.
 *
 * Source: OpenStreetMap contributors, via the public Overpass API
 * (overpass-api.de/api/interpreter). Tag used: amenity=hospital.
 *
 * Same per-county chunking, buffering, caching, and retry/backoff as the
 * grocery loader (see src/lib/overpass.ts, src/lib/geo.ts) — the buffer is
 * wider here (10 miles) since the "within" radius itself is wider, so
 * tracts near a county's edge still see hospitals just past the buffer.
 *
 * OpenStreetMap is community-maintained, so coverage varies by area.
 * Idempotent — safe to re-run.
 * Run with: npm run load:hospitals
 */
import { getPool } from "../src/lib/db";
import { bufferBoundingBox, fetchCountyBoundingBoxes } from "../src/lib/geo";
import { buildBoundedQuery, elementsToPoints, runOverpassQuery } from "../src/lib/overpass";
import { computeNearestPointLayer } from "../src/lib/spatial";

const SOURCE = "OpenStreetMap contributors, via the Overpass API (amenity=hospital)";
const BUFFER_MILES = 10;
const RADIUS_MILES = 5;
const TAG_FILTERS = ['"amenity"="hospital"'];

const UPSERT_HOSPITAL_SQL = `
  INSERT INTO hospitals (id, name, geom, source)
  VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const pool = getPool();
  const counties = await fetchCountyBoundingBoxes(pool);

  const hospitalsById = new Map<string, { id: string; name: string; lat: number; lon: number }>();
  for (const county of counties) {
    console.log(`Fetching hospital locations near ${county.countyName} County...`);
    const buffered = bufferBoundingBox(county, BUFFER_MILES);
    const cacheKey = `hospitals-${county.countyFips}`;
    const elements = await runOverpassQuery(cacheKey, buildBoundedQuery(buffered, TAG_FILTERS));
    const points = elementsToPoints(elements, "Unnamed hospital");
    console.log(`  ...${points.length} hospitals found (including the buffer beyond the county line).`);
    for (const point of points) {
      hospitalsById.set(point.id, { id: point.id, name: point.name, lat: point.lat, lon: point.lon });
    }
  }

  console.log(`Loading ${hospitalsById.size.toLocaleString()} distinct hospitals...`);

  await pool.query("UPDATE hospital_access SET nearest_hospital_id = NULL");
  await pool.query("DELETE FROM hospitals");
  for (const hospital of hospitalsById.values()) {
    await pool.query(UPSERT_HOSPITAL_SQL, [hospital.id, hospital.name, hospital.lon, hospital.lat, SOURCE]);
  }
  console.log(`Loaded ${hospitalsById.size.toLocaleString()} hospitals.`);

  console.log("Computing nearest-hospital distance and hospital count per tract...");
  const tractsUpdated = await computeNearestPointLayer({
    pool,
    pointsTable: "hospitals",
    targetTable: "hospital_access",
    nearestIdColumn: "nearest_hospital_id",
    distanceColumn: "nearest_hospital_distance_miles",
    countColumn: "hospitals_within_5mi",
    radiusMiles: RADIUS_MILES,
    source: SOURCE,
  });
  console.log(`Updated hospital access for ${tractsUpdated} tracts.`);

  await pool.end();
}

main().catch((err) => {
  console.error("Hospitals loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
