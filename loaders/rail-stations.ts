/**
 * Rail stations loader: loads CTA 'L' and Metra rail station locations into
 * `rail_stations`, then computes each tract's distance to the nearest
 * station and station count within 1 mile into `rail_access` via the
 * reusable computeNearestPointLayer() helper.
 *
 * Sources (confirmed live before use, see chat history for verification) —
 * lightweight station-location datasets, not full GTFS schedules:
 *   - CTA 'L': City of Chicago Data Portal, "CTA - 'L' (Rail) Stations"
 *     (data.cityofchicago.org/resource/3tzw-cg4m.json). Rail-only by
 *     nature — this dataset has no bus stops, so no filtering is needed.
 *   - Metra: Regional Transportation Authority (RTA) "Metra Rail Stations,
 *     Northeastern Illinois" layer, distributed via the Chicago
 *     Metropolitan Agency for Planning (CMAP) ArcGIS feature service
 *     (services5.arcgis.com/.../Transit_Services_FS/FeatureServer/4).
 *     Metra operates no buses, so every station in this layer is rail.
 *
 * Both sources were sanity-checked against the previous GTFS-based station
 * counts (143 CTA, 241 Metra) before being adopted: this dataset reports
 * 145 CTA stations (a 2-station difference, not material) and exactly 241
 * Metra stations.
 *
 * Idempotent — safe to re-run. Because each source's station id scheme is
 * unrelated to any previous source's ids, each run fully replaces that
 * agency's rows (rather than upserting alongside old ones) so stale
 * stations from a prior source never linger.
 * Run with: npm run load:rail
 */
import { getPool } from "../src/lib/db";
import { computeNearestPointLayer } from "../src/lib/spatial";

const CTA_STATIONS_URL = "https://data.cityofchicago.org/resource/3tzw-cg4m.json";
const CTA_SOURCE = "City of Chicago Data Portal — CTA 'L' (Rail) Stations";

const METRA_STATIONS_URL =
  "https://services5.arcgis.com/NIHJ1cAxHq972sDH/ArcGIS/rest/services/Transit_Services_FS/FeatureServer/4";
const METRA_SOURCE =
  "Regional Transportation Authority (RTA) via Chicago Metropolitan Agency for Planning (CMAP) — Metra Rail Stations, Northeastern Illinois";

const RAIL_ACCESS_SOURCE = `${CTA_SOURCE}; ${METRA_SOURCE}`;
const RADIUS_MILES = 1;

interface RailStation {
  id: string;
  agency: "CTA" | "Metra";
  name: string;
  lat: number;
  lon: number;
}

interface CtaStationRecord {
  station_id: string;
  longname: string;
  the_geom?: { type: string; coordinates: [number, number] };
}

async function fetchCtaRailStations(): Promise<RailStation[]> {
  const res = await fetch(`${CTA_STATIONS_URL}?$limit=1000`);
  if (!res.ok) {
    throw new Error(`Failed to fetch CTA station locations: HTTP ${res.status}`);
  }
  const rows = (await res.json()) as CtaStationRecord[];

  return rows
    .filter((row) => row.the_geom?.coordinates)
    .map((row) => ({
      id: `cta-${row.station_id}`,
      agency: "CTA" as const,
      name: row.longname,
      lon: row.the_geom!.coordinates[0],
      lat: row.the_geom!.coordinates[1],
    }));
}

interface MetraFeature {
  attributes: { STATION_ID: number; LONGNAME: string };
  geometry?: { points: [number, number][] };
}

async function fetchMetraRailStations(): Promise<RailStation[]> {
  const params = new URLSearchParams({
    where: "1=1",
    outFields: "STATION_ID,LONGNAME",
    outSR: "4326",
    f: "json",
  });
  const res = await fetch(`${METRA_STATIONS_URL}/query?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch Metra station locations: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { features?: MetraFeature[]; error?: unknown };
  if (!Array.isArray(data.features)) {
    throw new Error(
      `Metra station service returned an unexpected response: ${JSON.stringify(data).slice(0, 300)}`
    );
  }

  return data.features
    .filter((feature) => feature.geometry?.points?.length)
    .map((feature) => ({
      id: `metra-${feature.attributes.STATION_ID}`,
      agency: "Metra" as const,
      name: feature.attributes.LONGNAME,
      lon: feature.geometry!.points[0][0],
      lat: feature.geometry!.points[0][1],
    }));
}

const UPSERT_STATION_SQL = `
  INSERT INTO rail_stations (id, agency, name, geom, source)
  VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6)
  ON CONFLICT (id) DO UPDATE SET
    agency = EXCLUDED.agency,
    name = EXCLUDED.name,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  console.log("Fetching CTA 'L' station locations (City of Chicago Data Portal)...");
  const ctaStations = await fetchCtaRailStations();
  console.log(`  ...${ctaStations.length} CTA stations.`);

  console.log("Fetching Metra station locations (RTA via CMAP)...");
  const metraStations = await fetchMetraRailStations();
  console.log(`  ...${metraStations.length} Metra stations.`);

  const pool = getPool();

  // Clear stale references before replacing station rows: each source's id
  // scheme is independent of any prior source, so a straight upsert would
  // leave orphaned rows (and skewed distance/count metrics) behind.
  await pool.query("UPDATE rail_access SET nearest_station_id = NULL");
  await pool.query("DELETE FROM rail_stations WHERE agency = $1", ["CTA"]);
  await pool.query("DELETE FROM rail_stations WHERE agency = $1", ["Metra"]);

  const allStations = [...ctaStations, ...metraStations];
  for (const station of allStations) {
    const source = station.agency === "CTA" ? CTA_SOURCE : METRA_SOURCE;
    await pool.query(UPSERT_STATION_SQL, [
      station.id,
      station.agency,
      station.name,
      station.lon,
      station.lat,
      source,
    ]);
  }
  console.log(`Loaded ${allStations.length} rail stations.`);

  console.log("Computing nearest-rail-station distance and station count per tract...");
  const tractsUpdated = await computeNearestPointLayer({
    pool,
    pointsTable: "rail_stations",
    targetTable: "rail_access",
    nearestIdColumn: "nearest_station_id",
    distanceColumn: "nearest_station_distance_miles",
    countColumn: "stations_within_1mi",
    radiusMiles: RADIUS_MILES,
    source: RAIL_ACCESS_SOURCE,
  });
  console.log(`Updated rail access for ${tractsUpdated} tracts.`);

  await pool.end();
}

main().catch((err) => {
  console.error("Rail stations loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
