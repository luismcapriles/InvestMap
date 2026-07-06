/**
 * Grocery access loader: loads supermarket/grocery store locations from
 * OpenStreetMap (via the Overpass API) into `grocery_stores`, then computes
 * each tract's distance to the nearest store and store count within 1 mile
 * into `grocery_access` via the reusable computeNearestPointLayer() helper.
 *
 * Source: OpenStreetMap contributors, via the public Overpass API
 * (overpass-api.de/api/interpreter — confirmed live before use). Tags used:
 * shop=supermarket and shop=grocery (real grocery access), deliberately
 * excluding shop=convenience and fuel stations.
 *
 * Queried per county (chunked, since Overpass can time out on huge areas),
 * with each county's bounding box read from our own tract data and buffered
 * a few miles beyond it, so tracts near a county's edge still get correct
 * distances to stores just outside it. Raw responses are cached to disk
 * (src/lib/overpass.ts) with retry/backoff, so re-running this loader
 * doesn't hammer a shared, rate-limited, community-run API.
 *
 * OpenStreetMap is community-maintained, so coverage varies by area — the
 * count of stores found here reflects what's mapped, not necessarily every
 * store that exists. Idempotent — safe to re-run.
 * Run with: npm run load:grocery
 */
import { getPool } from "../src/lib/db";
import { bufferBoundingBox, fetchCountyBoundingBoxes } from "../src/lib/geo";
import { buildBoundedQuery, elementsToPoints, runOverpassQuery } from "../src/lib/overpass";
import { computeNearestPointLayer } from "../src/lib/spatial";

const SOURCE = "OpenStreetMap contributors, via the Overpass API (shop=supermarket, shop=grocery)";
const BUFFER_MILES = 5;
const RADIUS_MILES = 1;
const TAG_FILTERS = ['"shop"="supermarket"', '"shop"="grocery"'];

const UPSERT_STORE_SQL = `
  INSERT INTO grocery_stores (id, name, shop_type, geom, source)
  VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    shop_type = EXCLUDED.shop_type,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const pool = getPool();
  const counties = await fetchCountyBoundingBoxes(pool);

  const storesById = new Map<string, { id: string; name: string; shopType: string; lat: number; lon: number }>();
  for (const county of counties) {
    console.log(`Fetching grocery/supermarket locations near ${county.countyName} County...`);
    const buffered = bufferBoundingBox(county, BUFFER_MILES);
    const cacheKey = `grocery-${county.countyFips}`;
    const elements = await runOverpassQuery(cacheKey, buildBoundedQuery(buffered, TAG_FILTERS));
    const points = elementsToPoints(elements, "Unnamed grocery store");
    console.log(`  ...${points.length} stores found (including the buffer beyond the county line).`);
    for (const point of points) {
      storesById.set(point.id, {
        id: point.id,
        name: point.name,
        shopType: point.tags.shop ?? "supermarket",
        lat: point.lat,
        lon: point.lon,
      });
    }
  }

  console.log(`Loading ${storesById.size.toLocaleString()} distinct grocery stores...`);

  // Full replace: OSM ids are stable, but a store closing (removed from OSM)
  // should disappear from our table too, not linger from a prior run.
  await pool.query("UPDATE grocery_access SET nearest_store_id = NULL");
  await pool.query("DELETE FROM grocery_stores");
  for (const store of storesById.values()) {
    await pool.query(UPSERT_STORE_SQL, [store.id, store.name, store.shopType, store.lon, store.lat, SOURCE]);
  }
  console.log(`Loaded ${storesById.size.toLocaleString()} grocery stores.`);

  console.log("Computing nearest-grocery distance and store count per tract...");
  const tractsUpdated = await computeNearestPointLayer({
    pool,
    pointsTable: "grocery_stores",
    targetTable: "grocery_access",
    nearestIdColumn: "nearest_store_id",
    distanceColumn: "nearest_store_distance_miles",
    countColumn: "stores_within_1mi",
    radiusMiles: RADIUS_MILES,
    source: SOURCE,
  });
  console.log(`Updated grocery access for ${tractsUpdated} tracts.`);

  await pool.end();
}

main().catch((err) => {
  console.error("Grocery loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
