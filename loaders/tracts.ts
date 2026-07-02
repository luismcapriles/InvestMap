/**
 * Tracts loader: moves the Phase 1 tract geometries (public/data/il-tracts.geojson)
 * into the `tracts` table. Idempotent — upserts by GEOID, safe to re-run.
 *
 * Run with: npm run load:tracts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "../src/lib/db";

interface TractFeature {
  type: "Feature";
  properties: {
    GEOID: string;
    STATE: string;
    COUNTY: string;
    TRACT: string;
    COUNTY_NAME: string;
  };
  geometry: unknown;
}

const UPSERT_SQL = `
  INSERT INTO tracts (geoid, state_fips, county_fips, county_name, tract_code, geom)
  VALUES ($1, $2, $3, $4, $5, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($6), 4326)))
  ON CONFLICT (geoid) DO UPDATE SET
    state_fips = EXCLUDED.state_fips,
    county_fips = EXCLUDED.county_fips,
    county_name = EXCLUDED.county_name,
    tract_code = EXCLUDED.tract_code,
    geom = EXCLUDED.geom,
    updated_at = now();
`;

async function main() {
  const dataPath = join(__dirname, "..", "public", "data", "il-tracts.geojson");
  const geojson = JSON.parse(readFileSync(dataPath, "utf8")) as {
    features: TractFeature[];
  };

  console.log(`Read ${geojson.features.length} tracts from ${dataPath}`);

  const pool = getPool();
  let loaded = 0;

  for (const feature of geojson.features) {
    const { GEOID, STATE, COUNTY, TRACT, COUNTY_NAME } = feature.properties;
    await pool.query(UPSERT_SQL, [
      GEOID,
      STATE,
      COUNTY,
      COUNTY_NAME,
      TRACT,
      JSON.stringify(feature.geometry),
    ]);
    loaded += 1;
    if (loaded % 250 === 0) {
      console.log(`  ...${loaded} tracts loaded so far`);
    }
  }

  console.log(`Loaded ${loaded.toLocaleString()} tracts.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Tracts loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
