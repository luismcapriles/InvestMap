/**
 * Rail stations loader: loads CTA 'L' and Metra rail station locations from
 * their official GTFS feeds into `rail_stations`, then computes each
 * tract's distance to the nearest station and station count within 1 mile
 * into `rail_access` via the reusable computeNearestPointLayer() helper.
 *
 * Sources (confirmed live before use, see chat history for verification):
 *   - CTA: transitchicago.com/downloads/sch_data/google_transit.zip
 *     Rail routes are route_type=1 (GTFS "Subway/Metro"), confirmed against
 *     CTA's own routes.txt — all 8 'L' lines (Red/Blue/Brown/Green/Orange/
 *     Pink/Purple/Yellow). route_type=3 is bus; excluded.
 *   - Metra: schedules.metrarail.com/gtfs/schedule.zip
 *     All 11 Metra routes are route_type=2 (Rail); Metra operates no buses,
 *     so every row in its stops.txt is a station — no filtering needed.
 *
 * Idempotent — upserts by station id / GEOID, safe to re-run.
 * Run with: npm run load:rail
 */
import readline from "node:readline";
import * as unzipper from "unzipper";
import { getPool } from "../src/lib/db";
import { parseCsv, parseCsvLine } from "../src/lib/csv";
import { computeNearestPointLayer } from "../src/lib/spatial";

const CTA_GTFS_URL = "https://www.transitchicago.com/downloads/sch_data/google_transit.zip";
const METRA_GTFS_URL = "https://schedules.metrarail.com/gtfs/schedule.zip";
const CTA_RAIL_ROUTE_TYPE = "1";
const CTA_SOURCE = "Chicago Transit Authority (CTA), official GTFS feed";
const METRA_SOURCE = "Metra, official GTFS feed";
const RAIL_ACCESS_SOURCE = `${CTA_SOURCE}; ${METRA_SOURCE}`;
const RADIUS_MILES = 1;

interface RailStation {
  id: string;
  agency: "CTA" | "Metra";
  name: string;
  lat: number;
  lon: number;
}

async function fetchZipBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function fetchCtaRailStations(): Promise<RailStation[]> {
  console.log("Downloading CTA GTFS feed (large file, may take a minute)...");
  const buffer = await fetchZipBuffer(CTA_GTFS_URL);
  const zip = await unzipper.Open.buffer(buffer);

  const findEntry = (name: string) => {
    const entry = zip.files.find((file) => file.path === name);
    if (!entry) {
      throw new Error(`CTA GTFS feed is missing expected file: ${name}`);
    }
    return entry;
  };

  const { header: routesHeader, rows: routesRows } = parseCsv(
    (await findEntry("routes.txt").buffer()).toString("utf8")
  );
  const routeIdIdx = routesHeader.indexOf("route_id");
  const routeTypeIdx = routesHeader.indexOf("route_type");
  const railRouteIds = new Set(
    routesRows.filter((row) => row[routeTypeIdx] === CTA_RAIL_ROUTE_TYPE).map((row) => row[routeIdIdx])
  );
  console.log(`  ...${railRouteIds.size} CTA rail routes (route_type=${CTA_RAIL_ROUTE_TYPE}).`);

  const { header: tripsHeader, rows: tripsRows } = parseCsv(
    (await findEntry("trips.txt").buffer()).toString("utf8")
  );
  const tripIdIdx = tripsHeader.indexOf("trip_id");
  const tripRouteIdIdx = tripsHeader.indexOf("route_id");
  const railTripIds = new Set(
    tripsRows.filter((row) => railRouteIds.has(row[tripRouteIdIdx])).map((row) => row[tripIdIdx])
  );
  console.log(`  ...${railTripIds.size} CTA rail trips.`);

  console.log("  ...scanning stop_times.txt for rail-served stops (streamed, ~5.8M rows)...");
  const stopTimesEntry = findEntry("stop_times.txt");
  const railStopIds = new Set<string>();
  await new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: stopTimesEntry.stream() });
    let header: string[] | null = null;
    let tripIdCol = -1;
    let stopIdCol = -1;
    rl.on("line", (line) => {
      if (!header) {
        header = parseCsvLine(line);
        tripIdCol = header.indexOf("trip_id");
        stopIdCol = header.indexOf("stop_id");
        return;
      }
      const fields = parseCsvLine(line);
      if (railTripIds.has(fields[tripIdCol])) {
        railStopIds.add(fields[stopIdCol]);
      }
    });
    rl.on("close", () => resolve());
    rl.on("error", reject);
  });
  console.log(`  ...${railStopIds.size} rail-served platform stops.`);

  const { header: stopsHeader, rows: stopsRows } = parseCsv(
    (await findEntry("stops.txt").buffer()).toString("utf8")
  );
  const col = (name: string) => stopsHeader.indexOf(name);
  const stopsById = new Map<string, string[]>();
  for (const row of stopsRows) stopsById.set(row[col("stop_id")], row);

  // stop_times references individual platforms (location_type=0), not the
  // physical station itself — dedupe to one point per station via each
  // platform's parent_station (location_type=1).
  const stations = new Map<string, RailStation>();
  for (const stopId of railStopIds) {
    const platform = stopsById.get(stopId);
    if (!platform) continue;
    const parentId = platform[col("parent_station")] || stopId;
    const station = stopsById.get(parentId) ?? platform;
    const id = `cta-${parentId}`;
    if (!stations.has(id)) {
      stations.set(id, {
        id,
        agency: "CTA",
        name: station[col("stop_name")],
        lat: Number(station[col("stop_lat")]),
        lon: Number(station[col("stop_lon")]),
      });
    }
  }

  return [...stations.values()];
}

async function fetchMetraRailStations(): Promise<RailStation[]> {
  console.log("Downloading Metra GTFS feed...");
  const buffer = await fetchZipBuffer(METRA_GTFS_URL);
  const zip = await unzipper.Open.buffer(buffer);
  const stopsEntry = zip.files.find((file) => file.path === "stops.txt");
  if (!stopsEntry) {
    throw new Error("Metra GTFS feed is missing stops.txt");
  }

  const { header, rows } = parseCsv((await stopsEntry.buffer()).toString("utf8"));
  const col = (name: string) => header.indexOf(name);

  return rows.map((row) => ({
    id: `metra-${row[col("stop_id")]}`,
    agency: "Metra" as const,
    name: row[col("stop_name")],
    lat: Number(row[col("stop_lat")]),
    lon: Number(row[col("stop_lon")]),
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
  const [ctaStations, metraStations] = await Promise.all([
    fetchCtaRailStations(),
    fetchMetraRailStations(),
  ]);
  console.log(`Found ${ctaStations.length} CTA stations and ${metraStations.length} Metra stations.`);

  const pool = getPool();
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
