import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BoundingBox } from "./geo";

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const CACHE_DIR = join(process.cwd(), ".cache", "overpass");
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 1 day — long enough that re-running
// a loader the same day doesn't hit Overpass again, short enough that data
// doesn't go stale for long. Delete .cache/overpass to force a refresh.
const MAX_ATTEMPTS = 4;
const BASE_RETRY_DELAY_MS = 5000;

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements: OverpassElement[];
}

function cachePath(cacheKey: string): string {
  return join(CACHE_DIR, `${cacheKey}.json`);
}

function readCache(cacheKey: string): OverpassElement[] | null {
  const path = cachePath(cacheKey);
  if (!existsSync(path)) return null;
  const ageMs = Date.now() - statSync(path).mtimeMs;
  if (ageMs > CACHE_TTL_MS) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as OverpassElement[];
  } catch {
    return null;
  }
}

function writeCache(cacheKey: string, elements: OverpassElement[]): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cachePath(cacheKey), JSON.stringify(elements));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs an Overpass QL query against the public Overpass API
 * (overpass-api.de), with two politeness measures required for a
 * rate-limited, community-run service:
 *   - Disk caching (see CACHE_TTL_MS) so re-running a loader doesn't
 *     re-fetch data it already has.
 *   - Retry with exponential backoff on rate-limit/timeout responses,
 *     rather than hammering the API immediately again.
 *
 * cacheKey should be unique per distinct query (e.g. "grocery-031" for
 * Cook County's grocery query) so different queries don't collide.
 */
export async function runOverpassQuery(cacheKey: string, query: string): Promise<OverpassElement[]> {
  const cached = readCache(cacheKey);
  if (cached) {
    console.log(`  ...using cached Overpass response for "${cacheKey}" (delete .cache/overpass to force a refresh).`);
    return cached;
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(OVERPASS_URL, {
        method: "POST",
        // Overpass's server rejects requests with no Accept header (HTTP
        // 406) when made via Node's fetch, which sends none by default
        // unlike curl. A descriptive User-Agent is also the API's own
        // requested etiquette for identifying automated clients.
        headers: {
          Accept: "*/*",
          "User-Agent": "InvestMapCAP-DataLoader/1.0",
        },
        body: new URLSearchParams({ data: query }),
      });
      if (res.status === 429 || res.status === 504) {
        throw new Error(`Overpass API is busy: HTTP ${res.status}`);
      }
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Overpass API request failed: HTTP ${res.status} — ${body.slice(0, 300)}`);
      }
      const data = (await res.json()) as OverpassResponse;
      writeCache(cacheKey, data.elements);
      return data.elements;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) {
        const delayMs = BASE_RETRY_DELAY_MS * 2 ** (attempt - 1);
        console.warn(
          `  ...Overpass query "${cacheKey}" failed (attempt ${attempt}/${MAX_ATTEMPTS}: ${
            err instanceof Error ? err.message : err
          }); retrying in ${delayMs / 1000}s...`
        );
        await sleep(delayMs);
      }
    }
  }
  throw new Error(
    `Overpass query "${cacheKey}" failed after ${MAX_ATTEMPTS} attempts: ${
      lastError instanceof Error ? lastError.message : lastError
    }`
  );
}

/**
 * Builds an Overpass QL query for one or more tag filters (e.g.
 * `["shop"="supermarket"]`) within a bounding box, checking node, way, and
 * relation elements — places are commonly mapped as any of the three (a
 * corner store as a node, a hospital campus as a way/relation, etc.).
 * `out center;` gives a usable point for every element type: exact
 * coordinates for nodes, the bounding-box center for ways/relations (a
 * practical stand-in for a true polygon centroid, close enough for
 * distance-to-nearest-place purposes).
 */
export function buildBoundedQuery(
  bbox: BoundingBox,
  tagFilters: string[],
  timeoutSeconds = 60
): string {
  const bboxStr = `${bbox.minLat},${bbox.minLon},${bbox.maxLat},${bbox.maxLon}`;
  const clauses = tagFilters
    .flatMap((tag) => [`node[${tag}](${bboxStr});`, `way[${tag}](${bboxStr});`, `relation[${tag}](${bboxStr});`])
    .join("\n  ");
  return `[out:json][timeout:${timeoutSeconds}];\n(\n  ${clauses}\n);\nout center;`;
}

export interface OverpassPoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

/** Normalizes raw Overpass elements into simple named points (plus their
 * raw tags, for callers that need a specific one), skipping any element
 * without usable coordinates. Shared by every OSM-backed loader (grocery,
 * hospitals, parks, ...). */
export function elementsToPoints(elements: OverpassElement[], unnamedLabel: string): OverpassPoint[] {
  const points: OverpassPoint[] = [];
  for (const element of elements) {
    const lat = element.lat ?? element.center?.lat;
    const lon = element.lon ?? element.center?.lon;
    if (lat === undefined || lon === undefined) continue;

    points.push({
      id: `${element.type}-${element.id}`,
      name: element.tags?.name ?? element.tags?.brand ?? unnamedLabel,
      lat,
      lon,
      tags: element.tags ?? {},
    });
  }
  return points;
}
