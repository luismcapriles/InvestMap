/**
 * Opportunity Zones loader: marks each tract as being in a federally
 * designated Qualified Opportunity Zone (QOZ) — yes, no, or uncertain — and
 * upserts into `opportunity_zones`, keyed by GEOID.
 *
 * Sources (confirmed live before use, see chat history for verification):
 *   - Designated QOZ tract list, primary: HUD's official Opportunity Zones
 *     ArcGIS feature service (services.arcgis.com/.../Opportunity_Zones,
 *     layer 13), owned by HUD.Official.Content, linked from
 *     hudgis-hud.opendata.arcgis.com. Its own metadata reports the
 *     designation coverage date, which we read at load time rather than
 *     hardcode, so future HUD updates (e.g. "OZ 2.0") surface automatically.
 *   - Designated QOZ tract list, fallback (if HUD is unreachable): the CDFI
 *     Fund's own official designated-tracts spreadsheet (the same list this
 *     loader used before this HUD integration) — cdfifund.gov. We use the
 *     spreadsheet rather than the CDFI shapefile because we only need the
 *     GEOID list, not geometry (we already have our own tract polygons and
 *     do our own 2010-to-2020 crosswalk below).
 *   - 2020-to-2010 tract crosswalk: U.S. Census Bureau's own
 *     "2020 Census Tract to 2010 Census Tract Relationship File"
 *     (census.gov/geographies/reference-files).
 *
 * THE WRINKLE: the QOZ list is defined on 2010 tract boundaries; our tracts
 * are 2020 boundaries. Per the Census Bureau's own documentation for the
 * relationship file, a 2020 tract can intersect one or more 2010 tracts:
 *   - One relationship row (or one row overwhelmingly dominant by land area,
 *     >= CLEAN_MATCH_THRESHOLD) = a clean correspondence to that 2010 tract.
 *   - Multiple 2010 tracts each contributing significant area = a real split
 *     or merge between 2010 and 2020 — we cannot say which (if any) QOZ
 *     designation applies, so the tract is marked 'uncertain', never guessed.
 *
 * As of this writing, the current designations are the 2018 round ("OZ
 * 1.0"), in effect through Dec 31, 2026. A second round ("OZ 2.0") is
 * expected to take effect Jan 1, 2027, but is not yet reflected in either
 * source above — this loader reports whichever vintage the source actually
 * has, never a fabricated future set.
 *
 * Idempotent — upserts by GEOID, safe to re-run.
 * Run with: npm run load:oz
 */
import { read as readWorkbook, utils as xlsxUtils } from "xlsx";
import { getPool } from "../src/lib/db";
import { IL_COUNTY_FIPS, IL_STATE_FIPS } from "../src/lib/counties";

const HUD_OZ_LAYER_URL =
  "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Opportunity_Zones/FeatureServer/13";
const CDFI_FALLBACK_LIST_URL =
  "https://www.cdfifund.gov/system/files/documents/designated-qozs.12.14.18.xlsx";
const CROSSWALK_URL = `https://www2.census.gov/geo/docs/maps-data/data/rel2020/tract/tab20_tract20_tract10_st${IL_STATE_FIPS}.txt`;

const EFFECTIVE_DATES_NOTE =
  'in effect through Dec 31, 2026 — a new "OZ 2.0" round of designations is expected to take effect Jan 1, 2027, not yet reflected in this source';

// A 2020 tract's dominant 2010-tract contributor must cover at least this
// share of its land area to count as a "clean" (unambiguous) match. Set
// just under 100% to tolerate tiny cartographic boundary-line slivers
// (the Census Bureau's own relationship-file documentation shows these can
// appear even for tracts that didn't really split), while still catching
// genuine splits/merges, which show two or more substantial contributors.
const CLEAN_MATCH_THRESHOLD = 0.99;

interface DesignatedTractsResult {
  designatedGeoids: Set<string>;
  vintage: string;
  source: string;
  /** Keys into panel.opportunityZoneSourceKind in en.json/es.json, so the
   * app can show translated source text instead of this English sentence. */
  sourceKind: "hud" | "cdfiFallback";
  /** Coverage date as reported by the source (e.g. "12/2019"), interpolated
   * into panel.opportunityZoneVintageText for display. */
  coverageDate: string;
}

async function fetchFromHud(): Promise<DesignatedTractsResult> {
  const metaRes = await fetch(`${HUD_OZ_LAYER_URL}?f=json`);
  if (!metaRes.ok) {
    throw new Error(`HUD Opportunity Zones service metadata request failed: HTTP ${metaRes.status}`);
  }
  const meta = (await metaRes.json()) as { description?: string; error?: unknown };
  if (meta.error) {
    throw new Error(`HUD Opportunity Zones service returned an error: ${JSON.stringify(meta.error)}`);
  }
  const coverageMatch = /Date of Coverage:\s*([0-9/]+)/.exec(meta.description ?? "");
  const coverageDate = coverageMatch?.[1] ?? "date not reported by source";

  const params = new URLSearchParams({
    where: `STATE='${IL_STATE_FIPS}'`,
    outFields: "GEOID10",
    returnGeometry: "false",
    f: "json",
  });
  const res = await fetch(`${HUD_OZ_LAYER_URL}/query?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`HUD Opportunity Zones service query failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    features?: Array<{ attributes: { GEOID10: string } }>;
    error?: unknown;
  };
  if (!Array.isArray(data.features)) {
    throw new Error(
      `HUD Opportunity Zones service returned an unexpected response: ${JSON.stringify(data).slice(0, 300)}`
    );
  }

  return {
    designatedGeoids: new Set(data.features.map((f) => f.attributes.GEOID10)),
    vintage: `2018 Opportunity Zone designations ("OZ 1.0") — HUD source data as of ${coverageDate}, ${EFFECTIVE_DATES_NOTE}`,
    source: "U.S. Department of Housing and Urban Development (HUD), official Opportunity Zones ArcGIS feature service",
    sourceKind: "hud",
    coverageDate,
  };
}

async function fetchFromCdfiFallback(): Promise<DesignatedTractsResult> {
  const res = await fetch(CDFI_FALLBACK_LIST_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch CDFI fallback QOZ list: HTTP ${res.status}`);
  }
  const buffer = await res.arrayBuffer();
  const workbook = readWorkbook(buffer, { type: "buffer" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = xlsxUtils.sheet_to_json<unknown[]>(sheet, { header: 1 });

  // The sheet has a few title/notes rows before the real header
  // ("State, County, Census Tract Number, Tract Type, ACS Data Source").
  const headerIdx = rows.findIndex(
    (row) => typeof row[0] === "string" && row[0].includes("Click arrow")
  );
  if (headerIdx === -1) {
    throw new Error("Could not find the expected header row in the CDFI fallback list — its format may have changed.");
  }

  const designated = new Set<string>();
  for (const row of rows.slice(headerIdx + 1)) {
    const geoid = row[2];
    if (typeof geoid === "string" && geoid.length === 11) {
      designated.add(geoid);
    } else if (typeof geoid === "number") {
      designated.add(String(geoid).padStart(11, "0"));
    }
  }

  return {
    designatedGeoids: designated,
    vintage: `2018 Opportunity Zone designations ("OZ 1.0") — CDFI Fund fallback list updated Dec 14, 2018 (HUD's live service was unreachable), ${EFFECTIVE_DATES_NOTE}`,
    source:
      "U.S. Department of the Treasury, CDFI Fund — Designated Qualified Opportunity Zones (fallback source; HUD's live service was unreachable)",
    sourceKind: "cdfiFallback",
    coverageDate: "12/2018",
  };
}

async function fetchDesignatedTracts(): Promise<DesignatedTractsResult> {
  try {
    console.log("Fetching designated Opportunity Zone tracts from HUD's official ArcGIS feature service...");
    return await fetchFromHud();
  } catch (err) {
    console.warn(
      `HUD service unreachable (${err instanceof Error ? err.message : err}). Falling back to the CDFI Fund's official list.`
    );
    return await fetchFromCdfiFallback();
  }
}

interface CrosswalkRelation {
  geoid2020: string;
  geoid2010: string;
  arealandPart: number;
  arealand2020: number;
}

async function fetchCrosswalk(): Promise<CrosswalkRelation[]> {
  const res = await fetch(CROSSWALK_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch tract relationship file: HTTP ${res.status}`);
  }
  const text = await res.text();
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const header = lines[0].replace(/^﻿/, "").split("|");
  const col = (name: string) => header.indexOf(name);

  return lines.slice(1).map((line) => {
    const parts = line.split("|");
    return {
      geoid2020: parts[col("GEOID_TRACT_20")],
      geoid2010: parts[col("GEOID_TRACT_10")],
      arealandPart: Number(parts[col("AREALAND_PART")]),
      arealand2020: Number(parts[col("AREALAND_TRACT_20")]),
    };
  });
}

interface MatchResult {
  status: "yes" | "no" | "uncertain";
  matched2010Geoid: string | null;
}

function resolveMatch(relations: CrosswalkRelation[], designated: Set<string>): MatchResult {
  const totalLand = relations[0]?.arealand2020 ?? 0;
  if (relations.length === 0 || totalLand === 0) {
    return { status: "uncertain", matched2010Geoid: null };
  }

  const dominant = relations.reduce((a, b) => (b.arealandPart > a.arealandPart ? b : a));
  const dominantShare = dominant.arealandPart / totalLand;

  if (relations.length === 1 || dominantShare >= CLEAN_MATCH_THRESHOLD) {
    return {
      status: designated.has(dominant.geoid2010) ? "yes" : "no",
      matched2010Geoid: dominant.geoid2010,
    };
  }
  return { status: "uncertain", matched2010Geoid: null };
}

const UPSERT_SQL = `
  INSERT INTO opportunity_zones (geoid, status, matched_2010_tract_geoid, vintage, source, source_kind, coverage_date)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT (geoid) DO UPDATE SET
    status = EXCLUDED.status,
    matched_2010_tract_geoid = EXCLUDED.matched_2010_tract_geoid,
    vintage = EXCLUDED.vintage,
    source = EXCLUDED.source,
    source_kind = EXCLUDED.source_kind,
    coverage_date = EXCLUDED.coverage_date,
    updated_at = now();
`;

async function main() {
  const { designatedGeoids, vintage, source, sourceKind, coverageDate } = await fetchDesignatedTracts();
  console.log(`  ...${designatedGeoids.size.toLocaleString()} designated tracts in Illinois (2010 boundaries).`);
  console.log(`  ...vintage: ${vintage}`);

  console.log("Fetching 2020-to-2010 tract relationship file (U.S. Census Bureau, Illinois)...");
  const allRelations = await fetchCrosswalk();
  console.log(`  ...${allRelations.length.toLocaleString()} relationship records for Illinois.`);

  const byGeoid2020 = new Map<string, CrosswalkRelation[]>();
  for (const relation of allRelations) {
    const countyFips = relation.geoid2020.slice(2, 5);
    if (!IL_COUNTY_FIPS.includes(countyFips)) continue;
    const list = byGeoid2020.get(relation.geoid2020) ?? [];
    list.push(relation);
    byGeoid2020.set(relation.geoid2020, list);
  }

  const pool = getPool();
  let yes = 0;
  let no = 0;
  let uncertain = 0;

  for (const [geoid2020, relations] of byGeoid2020) {
    const { status, matched2010Geoid } = resolveMatch(relations, designatedGeoids);
    if (status === "yes") yes += 1;
    else if (status === "no") no += 1;
    else uncertain += 1;

    await pool.query(UPSERT_SQL, [geoid2020, status, matched2010Geoid, vintage, source, sourceKind, coverageDate]);
  }

  console.log(
    `Loaded ${byGeoid2020.size.toLocaleString()} tracts: ${yes} yes, ${no} no, ${uncertain} uncertain.`
  );
  await pool.end();
}

main().catch((err) => {
  console.error("Opportunity Zones loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
