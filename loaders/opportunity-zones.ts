/**
 * Opportunity Zones loader: marks each tract as being in a federally
 * designated Qualified Opportunity Zone (QOZ) — yes, no, or uncertain — and
 * upserts into `opportunity_zones`, keyed by GEOID.
 *
 * Sources (confirmed live before use, see chat history for verification):
 *   - Designated QOZ tract list: U.S. Treasury CDFI Fund / IRS, the official
 *     list "for purposes of Internal Revenue Code §§ 1400Z-1 and 1400Z-2",
 *     published at cdfifund.gov/opportunity-zones. Designations were
 *     finalized in 2018 and are unchanged as of this writing (a second round,
 *     "OZ 2.0", is expected to take effect January 1, 2027 — not yet live).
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
 * Idempotent — upserts by GEOID, safe to re-run.
 * Run with: npm run load:oz
 */
import { read as readWorkbook, utils as xlsxUtils } from "xlsx";
import { getPool } from "../src/lib/db";
import { IL_COUNTY_FIPS, IL_STATE_FIPS } from "../src/lib/counties";

const QOZ_LIST_URL =
  "https://www.cdfifund.gov/system/files/documents/designated-qozs.12.14.18.xlsx";
const CROSSWALK_URL = `https://www2.census.gov/geo/docs/maps-data/data/rel2020/tract/tab20_tract20_tract10_st${IL_STATE_FIPS}.txt`;
const SOURCE =
  "U.S. Department of the Treasury, CDFI Fund — Designated Qualified Opportunity Zones (list updated Dec 14, 2018), mapped from 2010 to 2020 tract boundaries via the U.S. Census Bureau's 2020-to-2010 Census Tract Relationship File";

// A 2020 tract's dominant 2010-tract contributor must cover at least this
// share of its land area to count as a "clean" (unambiguous) match. Set
// just under 100% to tolerate tiny cartographic boundary-line slivers
// (the Census Bureau's own relationship-file documentation shows these can
// appear even for tracts that didn't really split), while still catching
// genuine splits/merges, which show two or more substantial contributors.
const CLEAN_MATCH_THRESHOLD = 0.99;

async function fetchDesignatedTracts2010(): Promise<Set<string>> {
  const res = await fetch(QOZ_LIST_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch designated QOZ list: HTTP ${res.status}`);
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
    throw new Error("Could not find the expected header row in the QOZ list — its format may have changed.");
  }

  const designated = new Set<string>();
  for (const row of rows.slice(headerIdx + 1)) {
    const geoid = row[2];
    if (typeof geoid === "string" && geoid.length === 11) {
      designated.add(geoid);
    } else if (typeof geoid === "number") {
      // Some spreadsheet tools may read leading-zero GEOIDs as numbers.
      designated.add(String(geoid).padStart(11, "0"));
    }
  }
  return designated;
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
  INSERT INTO opportunity_zones (geoid, status, matched_2010_tract_geoid, source)
  VALUES ($1, $2, $3, $4)
  ON CONFLICT (geoid) DO UPDATE SET
    status = EXCLUDED.status,
    matched_2010_tract_geoid = EXCLUDED.matched_2010_tract_geoid,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  console.log("Fetching designated Opportunity Zone tract list (CDFI Fund / IRS)...");
  const designated = await fetchDesignatedTracts2010();
  console.log(`  ...${designated.size.toLocaleString()} designated tracts nationwide (2010 boundaries).`);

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
    const { status, matched2010Geoid } = resolveMatch(relations, designated);
    if (status === "yes") yes += 1;
    else if (status === "no") no += 1;
    else uncertain += 1;

    await pool.query(UPSERT_SQL, [geoid2020, status, matched2010Geoid, SOURCE]);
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
