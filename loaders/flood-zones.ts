/**
 * Flood zones loader: loads FEMA National Flood Hazard Layer (NFHL) polygons
 * into `flood_zones`. This is Part 1 of the flood risk layer — it only
 * loads the raw flood hazard polygons and verifies coverage; Part 2 (a
 * separate script) computes each tract's percent-in-SFHA from this data.
 *
 * Source: FEMA's official NFHL ArcGIS MapServer
 * (hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer), layer 28
 * "Flood Hazard Zones" — confirmed live and queried directly before use.
 * Fields used:
 *   FLD_ZONE   the zone designation (A, AE, AH, AO, AR, A99, V, VE, X, D, ...)
 *   ZONE_SUBTY a human-readable subtype (e.g. "AREA OF MINIMAL FLOOD HAZARD")
 *   SFHA_TF    FEMA's own "T"/"F" Special Flood Hazard Area flag — used
 *              directly rather than re-deriving high-risk status ourselves
 *              from the zone code, since FEMA's own classification is
 *              authoritative.
 *   GFID       a stable per-polygon global ID, used as our primary key.
 *
 * This service turned out to be considerably less reliable than the other
 * public APIs this project uses. It isn't simple flakiness or a fixed size
 * limit — direct testing traced actual 500 responses to specific pages
 * whose particular mix of records happens to be unusually heavy (likely
 * complex river-floodplain boundaries with very high vertex counts), and
 * which records land on which page shifts with both the tile's bounding box
 * and the page size. So this loader combines three defenses: (1) tile every
 * county into a FIXED grid of small (~0.094° x 0.094°, roughly 6.5x6.5
 * miles) cells up front, so most tiles never accumulate enough matches to
 * need a deep page; (2) fetch each cell with a modest page size
 * (PAGE_SIZE), retrying transient failures with backoff; (3) if a cell
 * still fails after every retry, retry the WHOLE cell again at each size in
 * FALLBACK_PAGE_SIZES in turn — a different page size regroups which
 * records land together, and a small enough size (down to 2) has reliably
 * cleared every gap seen in practice.
 *
 * If a cell still fails at every fallback size, it is NOT allowed to crash
 * the whole load: it is recorded as a gap and skipped, and every gap is
 * reported clearly at the end — a skipped cell must never be mistaken for
 * "no flood zones here" (see HANDLE UNMAPPED AREAS in Part 2). Re-running
 * the loader re-attempts only whatever wasn't already cached, so gaps can
 * be filled in by simply running it again.
 *
 * This table is a full-replace load each run (TRUNCATE then insert) — flood
 * zone boundaries occasionally get revised/removed by FEMA (e.g. via a
 * Letter of Map Revision), so a straight upsert could leave stale polygons
 * behind.
 * Run with: npm run load:flood-zones
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "../src/lib/db";
import { bufferBoundingBox, fetchCountyBoundingBoxes, type BoundingBox } from "../src/lib/geo";

const NFHL_LAYER_URL = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28";
const SOURCE =
  "FEMA National Flood Hazard Layer (NFHL), hazards.fema.gov ArcGIS service, layer 28 (Flood Hazard Zones) — map effective dates vary by area";
const BUFFER_MILES = 2;
// Direct testing traced the real failure mode to specific byte-heavy record
// clusters, not a simple offset or payload-size threshold: one tile
// consistently 500'd at resultOffset=500/size=500 (and even size=250) but
// succeeded at size=200 for that exact same offset, while its size=500 FIRST
// page (a bigger payload overall) succeeded fine. Some records apparently
// carry disproportionately large/complex geometry, and whichever handful of
// them lands in a given page can push that one page over some server-side
// limit regardless of the tile's total match count. A small page size gives
// enough headroom that no single page is likely to catch too many of them.
const PAGE_SIZE = 200;
// Fixed tile size in degrees, kept small so even the densest areas need only
// a few pages per tile (fewer pages per tile = fewer chances to hit the
// failure mode above).
const TILE_SIZE_DEGREES = 0.09375;
// This public government service is noticeably flakier than the other
// APIs this project uses (observed HTTP 500s that often clear up on their
// own within seconds to tens of seconds) — retry generously before giving up.
const MAX_ATTEMPTS = 6;
const BASE_RETRY_DELAY_MS = 3000;
// A deliberate pause between every request. Testing showed this service
// starts erroring on nearly every request once we query it in a tight loop
// (even with generous retries) but succeeds reliably when requests are
// spaced out — this matters more than the retry logic above for actually
// getting through a full load.
const THROTTLE_DELAY_MS = 2000;
const CACHE_DIR = join(process.cwd(), ".cache", "nfhl");

interface FloodZoneFeature {
  type: "Feature";
  geometry: { type: string; coordinates: unknown };
  properties: {
    FLD_ZONE: string;
    ZONE_SUBTY: string | null;
    SFHA_TF: "T" | "F";
    DFIRM_ID: string | null;
    GFID: string;
    OBJECTID: number;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bboxParam(bbox: BoundingBox): string {
  return `${bbox.minLon},${bbox.minLat},${bbox.maxLon},${bbox.maxLat}`;
}

async function fetchJsonWithRetry(url: string): Promise<{ features?: FloodZoneFeature[]; error?: unknown }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { features?: FloodZoneFeature[]; error?: unknown };
      if (data.error) {
        throw new Error(`NFHL service error: ${JSON.stringify(data.error)}`);
      }
      return data;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) {
        const delayMs = Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), 20_000);
        console.warn(
          `      ...request failed (attempt ${attempt}/${MAX_ATTEMPTS}: ${
            err instanceof Error ? err.message : err
          }); retrying in ${delayMs / 1000}s...`
        );
        await sleep(delayMs);
      }
    }
  }
  throw new Error(`Request failed after ${MAX_ATTEMPTS} attempts: ${lastError instanceof Error ? lastError.message : lastError}`);
}

async function fetchAllPagesInTile(bbox: BoundingBox, pageSize: number): Promise<FloodZoneFeature[]> {
  const allFeatures: FloodZoneFeature[] = [];
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({
      geometry: bboxParam(bbox),
      geometryType: "esriGeometryEnvelope",
      inSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      outFields: "FLD_ZONE,ZONE_SUBTY,SFHA_TF,DFIRM_ID,GFID,OBJECTID",
      outSR: "4326",
      // Without an explicit sort, resultOffset pagination on this service is
      // not reliably stable across requests — orderByFields makes each page
      // deterministic so consecutive pages don't return overlapping records.
      orderByFields: "OBJECTID",
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
      f: "geojson",
    });
    const data = await fetchJsonWithRetry(`${NFHL_LAYER_URL}/query?${params.toString()}`);
    const features = data.features ?? [];
    allFeatures.push(...features);
    if (features.length < pageSize) break;
    offset += pageSize;
    await sleep(THROTTLE_DELAY_MS);
  }
  return allFeatures;
}

/** Splits bbox into a grid of fixed-size (TILE_SIZE_DEGREES) tiles. */
function tileBoundingBox(bbox: BoundingBox): BoundingBox[] {
  const tiles: BoundingBox[] = [];
  for (let lat = bbox.minLat; lat < bbox.maxLat; lat += TILE_SIZE_DEGREES) {
    for (let lon = bbox.minLon; lon < bbox.maxLon; lon += TILE_SIZE_DEGREES) {
      tiles.push({
        minLat: lat,
        maxLat: Math.min(lat + TILE_SIZE_DEGREES, bbox.maxLat),
        minLon: lon,
        maxLon: Math.min(lon + TILE_SIZE_DEGREES, bbox.maxLon),
      });
    }
  }
  return tiles;
}

function tileCachePath(bbox: BoundingBox): string {
  const round = (n: number) => n.toFixed(6);
  const key = `${round(bbox.minLat)}_${round(bbox.maxLat)}_${round(bbox.minLon)}_${round(bbox.maxLon)}`;
  return join(CACHE_DIR, "tiles", `${key}.json`);
}

// A small number of tiles keep 500ing at PAGE_SIZE no matter how many times
// the whole load is retried — not random flakiness, but a handful of
// unusually heavy records (likely complex river-floodplain boundaries) that
// happen to land in the same page every time. Direct testing found the
// problem window shrinks but doesn't disappear as the page size drops (a
// window that broke at size 50 could still break at size 10, only at a
// different, narrower offset) — so instead of one fallback size, each
// smaller size is tried in turn before giving up on a tile entirely.
const FALLBACK_PAGE_SIZES = [50, 10, 2];

/** Fetches one fixed-size tile, using its on-disk cache if present (a cache
 * hit makes no network request, so it isn't throttled). Returns null
 * (rather than throwing) if every retry is exhausted, so the caller can
 * record it as a gap and keep going instead of aborting the whole load. */
async function fetchTile(bbox: BoundingBox): Promise<FloodZoneFeature[] | null> {
  const cachePath = tileCachePath(bbox);
  if (existsSync(cachePath)) {
    return JSON.parse(readFileSync(cachePath, "utf8")) as FloodZoneFeature[];
  }

  for (const pageSize of [PAGE_SIZE, ...FALLBACK_PAGE_SIZES]) {
    try {
      const features = await fetchAllPagesInTile(bbox, pageSize);
      mkdirSync(join(CACHE_DIR, "tiles"), { recursive: true });
      writeFileSync(cachePath, JSON.stringify(features));
      await sleep(THROTTLE_DELAY_MS);
      return features;
    } catch (err) {
      console.warn(
        `    ...tile failed at page size ${pageSize} (${err instanceof Error ? err.message : err}); ${
          pageSize === FALLBACK_PAGE_SIZES.at(-1) ? "giving up; will report as a gap." : "retrying with a smaller page size..."
        }`
      );
      await sleep(THROTTLE_DELAY_MS);
    }
  }
  return null;
}

const INSERT_VALUES_PER_ROW = 8;

async function main() {
  const pool = getPool();
  const counties = await fetchCountyBoundingBoxes(pool);

  const allFailedTiles: { countyName: string; bbox: BoundingBox }[] = [];
  // GFID -> every part sharing that GFID, so we can count distinct polygons
  // per county for reporting. FEMA's GeoJSON output splits a single
  // multi-part polygon record (e.g. a Zone X area made of many disconnected
  // pieces) into several separate Feature entries that all repeat the same
  // GFID/attributes. Rather than merge every part into one (potentially
  // enormous, tens-of-thousands-of-rings) MultiPolygon per GFID, each part
  // is stored as ITS OWN ROW below — gfid is kept only as a reference
  // column, not a dedup key. Collected across ALL counties before any
  // insert (a polygon whose parts fall in two counties' buffered areas is
  // still counted correctly instead of one county's partial view blocking
  // the other's).
  const partsByGfid = new Map<string, FloodZoneFeature[]>();
  // A single part/fragment can be returned by MULTIPLE tile queries when its
  // geometry crosses a tile boundary (esriSpatialRelIntersects matches any
  // tile it touches, not just one "owning" tile) — without deduping this
  // inflates both memory and the database with repeated rows. OBJECTID is
  // FEMA's true unique-per-row identifier (unlike GFID, which repeats across
  // a record's parts), so it's the right dedup key.
  const seenObjectIds = new Set<number>();
  const perCountyDistinctCounts: { countyName: string; count: number }[] = [];

  for (const county of counties) {
    const buffered = bufferBoundingBox(county, BUFFER_MILES);
    const tiles = tileBoundingBox(buffered);
    console.log(`Fetching flood hazard zones near ${county.countyName} County (${tiles.length} tiles)...`);

    const gfidsSeenThisCounty = new Set<string>();
    let tilesDone = 0;
    for (const tile of tiles) {
      const features = await fetchTile(tile);
      if (features === null) {
        allFailedTiles.push({ countyName: county.countyName, bbox: tile });
      } else {
        for (const feature of features) {
          if (!feature.geometry) continue;
          const gfid = feature.properties.GFID;
          gfidsSeenThisCounty.add(gfid);
          if (seenObjectIds.has(feature.properties.OBJECTID)) continue;
          seenObjectIds.add(feature.properties.OBJECTID);
          const parts = partsByGfid.get(gfid);
          if (parts) parts.push(feature);
          else partsByGfid.set(gfid, [feature]);
        }
      }
      tilesDone += 1;
      if (tilesDone % 10 === 0 || tilesDone === tiles.length) {
        console.log(`  ...${tilesDone}/${tiles.length} tiles done`);
      }
    }

    console.log(`  ...${gfidsSeenThisCounty.size.toLocaleString()} distinct flood zone polygons found (including the buffer beyond the county line).`);
    perCountyDistinctCounts.push({ countyName: county.countyName, count: gfidsSeenThisCounty.size });
  }

  console.log(`\nLoading polygon fragments into the database (one row per fragment, not per GFID)...`);
  console.log("Clearing existing flood zone polygons (full replace)...");
  await pool.query("TRUNCATE flood_zones");

  const rows = [...partsByGfid.entries()].flatMap(([gfid, parts]) =>
    parts.map((part) => {
      const props = part.properties;
      const id = parts.length === 1 ? gfid : `${gfid}-${props.OBJECTID}`;
      return [
        id,
        gfid,
        props.FLD_ZONE,
        props.ZONE_SUBTY,
        props.SFHA_TF === "T",
        props.DFIRM_ID,
        JSON.stringify(part.geometry),
        SOURCE,
      ];
    })
  );

  const BATCH_SIZE = 200;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const valuePlaceholders = batch
      .map((_, rowIdx) => {
        const base = rowIdx * INSERT_VALUES_PER_ROW;
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($${base + 7}), 4326)), $${base + 8})`;
      })
      .join(", ");
    const flatValues = batch.flat();
    await pool.query(
      `INSERT INTO flood_zones (id, gfid, fld_zone, zone_subtype, is_sfha, dfirm_id, geom, source)
       VALUES ${valuePlaceholders}
       ON CONFLICT (id) DO NOTHING;`,
      flatValues
    );
  }

  console.log(`\nLoaded flood zone polygons (distinct polygon counts per county, includes cross-county overlap):`);
  for (const { countyName, count } of perCountyDistinctCounts) {
    console.log(`  ${countyName}: ${count.toLocaleString()}`);
  }

  const { rows: totalRows } = await pool.query<{ count: string }>("SELECT count(*) FROM flood_zones");
  console.log(`\nTotal distinct flood zone polygons in database: ${Number(totalRows[0].count).toLocaleString()}`);

  if (allFailedTiles.length > 0) {
    console.log(
      `\nWARNING: ${allFailedTiles.length} tile(s) could not be fetched from FEMA after repeated retries — coverage is INCOMPLETE for these spots (never treat this as "no flood risk"; re-run the loader to retry just these gaps, since successful tiles stay cached):`
    );
    for (const { countyName, bbox } of allFailedTiles) {
      console.log(
        `  ${countyName}: lat ${bbox.minLat.toFixed(4)}-${bbox.maxLat.toFixed(4)}, lon ${bbox.minLon.toFixed(4)}-${bbox.maxLon.toFixed(4)}`
      );
    }
  } else {
    console.log("\nEvery tile was fetched successfully — no gaps.");
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Flood zones loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
