/**
 * Park access loader: loads park locations from OpenStreetMap (via the
 * Overpass API) into `parks`, then computes each tract's distance to the
 * nearest park and park count within 1 mile into `park_access` via the
 * reusable computeNearestPointLayer() helper.
 *
 * Source: OpenStreetMap contributors, via the public Overpass API
 * (overpass-api.de/api/interpreter). Tag used: leisure=park. Parks are
 * areas in OSM, not points — we store the point Overpass reports for each
 * park's way/relation ("out center", the bounding-box center — a practical
 * stand-in for a true polygon centroid) rather than the full polygon, so
 * this reuses the same point-layer pattern as every other place layer.
 *
 * Same per-county chunking, buffering, caching, and retry/backoff as the
 * grocery loader (see src/lib/overpass.ts, src/lib/geo.ts).
 *
 * OpenStreetMap is community-maintained, so coverage varies by area.
 * Idempotent — safe to re-run.
 * Run with: npm run load:parks
 */
import { getPool } from "../src/lib/db";
import { bufferBoundingBox, fetchCountyBoundingBoxes } from "../src/lib/geo";
import { buildBoundedQuery, elementsToPoints, runOverpassQuery } from "../src/lib/overpass";
import { computeNearestPointLayer } from "../src/lib/spatial";

const SOURCE = "OpenStreetMap contributors, via the Overpass API (leisure=park)";
const BUFFER_MILES = 5;
const RADIUS_MILES = 1;
const TAG_FILTERS = ['"leisure"="park"'];

const UPSERT_PARK_SQL = `
  INSERT INTO parks (id, name, geom, source)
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

  const parksById = new Map<string, { id: string; name: string; lat: number; lon: number }>();
  for (const county of counties) {
    console.log(`Fetching park locations near ${county.countyName} County...`);
    const buffered = bufferBoundingBox(county, BUFFER_MILES);
    const cacheKey = `parks-${county.countyFips}`;
    const elements = await runOverpassQuery(cacheKey, buildBoundedQuery(buffered, TAG_FILTERS));
    const points = elementsToPoints(elements, "Unnamed park");
    console.log(`  ...${points.length} parks found (including the buffer beyond the county line).`);
    for (const point of points) {
      parksById.set(point.id, { id: point.id, name: point.name, lat: point.lat, lon: point.lon });
    }
  }

  console.log(`Loading ${parksById.size.toLocaleString()} distinct parks...`);

  await pool.query("UPDATE park_access SET nearest_park_id = NULL");
  await pool.query("DELETE FROM parks");
  for (const park of parksById.values()) {
    await pool.query(UPSERT_PARK_SQL, [park.id, park.name, park.lon, park.lat, SOURCE]);
  }
  console.log(`Loaded ${parksById.size.toLocaleString()} parks.`);

  console.log("Computing nearest-park distance and park count per tract...");
  const tractsUpdated = await computeNearestPointLayer({
    pool,
    pointsTable: "parks",
    targetTable: "park_access",
    nearestIdColumn: "nearest_park_id",
    distanceColumn: "nearest_park_distance_miles",
    countColumn: "parks_within_1mi",
    radiusMiles: RADIUS_MILES,
    source: SOURCE,
  });
  console.log(`Updated park access for ${tractsUpdated} tracts.`);

  await pool.end();
}

main().catch((err) => {
  console.error("Parks loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
