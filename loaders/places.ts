/**
 * Places loader: loads Census TIGERweb incorporated place boundaries for
 * Illinois into `places`. This is Part 1 (step a) of the crime layer — a
 * spatial reference layer, like `tracts` itself, that
 * loaders/tract-agency-crosswalk.ts uses to find each tract's dominant
 * municipality.
 *
 * Source: Census TIGERweb ArcGIS REST service, "Incorporated Places" layer
 * — confirmed live before use
 * (tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/
 * Places_CouSub_ConCity_SubMCD/MapServer/4). BASENAME (the place name
 * without its legal suffix, e.g. "Chicago" rather than "Chicago city") is
 * used for FBI agency name-matching in the crosswalk step, since FBI agency
 * names never include that suffix either.
 *
 * Loaded for the WHOLE STATE, not just our five counties: a tract right at
 * a county's edge could technically have its largest-overlap place sit
 * just over the line into a neighboring county, so this avoids an
 * artificial gap at the boundary — mirrors why several other loaders in
 * this project buffer past the county line.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): place
 * boundaries are revised periodically (annexations, incorporations).
 * Run with: npm run load:places
 */
import { getPool } from "../src/lib/db";

const PLACES_LAYER_URL =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/4";
const SOURCE = "U.S. Census Bureau, TIGERweb — Incorporated Places";
const IL_STATE_FIPS = "17";

interface PlaceFeature {
  type: "Feature";
  geometry: { type: string; coordinates: unknown } | null;
  properties: { GEOID: string; BASENAME: string };
}

async function fetchIllinoisPlaces(): Promise<PlaceFeature[]> {
  const params = new URLSearchParams({
    where: `STATE='${IL_STATE_FIPS}'`,
    outFields: "GEOID,BASENAME",
    outSR: "4326",
    f: "geojson",
  });
  const res = await fetch(`${PLACES_LAYER_URL}/query?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch Illinois places: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { features?: PlaceFeature[]; error?: unknown };
  if (data.error) {
    throw new Error(`TIGERweb places service returned an error: ${JSON.stringify(data.error)}`);
  }
  if (!Array.isArray(data.features)) {
    throw new Error(`TIGERweb places service returned an unexpected response: ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data.features;
}

const UPSERT_SQL = `
  INSERT INTO places (id, name, geom, source)
  VALUES ($1, $2, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)), $4)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  console.log("Fetching Illinois incorporated place boundaries...");
  const features = await fetchIllinoisPlaces();
  console.log(`  ...${features.length.toLocaleString()} places statewide.`);

  const pool = getPool();
  await pool.query("TRUNCATE places");

  let loaded = 0;
  for (const feature of features) {
    if (!feature.geometry) continue;
    await pool.query(UPSERT_SQL, [
      feature.properties.GEOID,
      feature.properties.BASENAME,
      JSON.stringify(feature.geometry),
      SOURCE,
    ]);
    loaded += 1;
  }

  console.log(`Loaded ${loaded.toLocaleString()} Illinois places.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Places loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
