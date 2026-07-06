/**
 * Schools loader: loads ISBE-rated public schools into `schools`. This is
 * Part 1 of the school ratings layer — it only loads school points and
 * verifies coverage; Part 2 (a separate step) computes each tract's nearest
 * elementary/middle/high school from this data.
 *
 * The rating and the location come from different official sources and are
 * joined by school ID:
 *   1. Illinois State Board of Education (ISBE), Illinois Report Card Public
 *      Data Set — confirmed live before use
 *      (isbe.net/pages/illinois-state-report-card-data.aspx). The release
 *      YEAR is auto-detected from that page every run (whichever "20XX
 *      Report Card Public Data Set" link has the highest year), with a
 *      hardcoded fallback if the page can't be reached or its layout
 *      changes — so this loader always uses ISBE's latest available release
 *      without needing a code change each fall. Its "General" sheet gives
 *      school name, county, level (as "School Type"), and Summative
 *      Designation, keyed by RCDTS.
 *   2. NCES Common Core of Data (CCD), 2024-25 Preliminary Directory —
 *      confirmed live before use (ies.ed.gov). Used only as a crosswalk from
 *      RCDTS (stored there as ST_SCHID) to the federal NCESSCH id, plus
 *      open/closed status. Unlike ISBE's page, NCES has no equally simple
 *      "latest release" link to auto-detect, so this stays pinned to the
 *      confirmed 2024-25 vintage; a future ISBE release naming newly
 *      opened/closed schools this crosswalk doesn't know about just shows up
 *      as a few more honestly-reported "missing location" schools below, not
 *      incorrect data.
 *   3. NCES EDGE geocoded Public School Locations, 2024-25 — confirmed live
 *      before use (an ArcGIS REST service at nces.ed.gov/opengis). Gives
 *      latitude/longitude, keyed by NCESSCH.
 *
 * RCDTS <-> ST_SCHID: NCES wraps each state's own school ID as
 * "ST-<region>-<county>-<district>-<type>-<full code>"; the segment after
 * the LAST dash is the state's own ID with every separator removed. Verified
 * this recovers the exact ISBE RCDTS (dashes stripped) for every single
 * school in these five counties before relying on it (1,911/1,911 matched
 * during development).
 *
 * LEVEL comes from ISBE's own "School Type" column (Elementary School /
 * Middle-Junior High School / High School), not NCES's — restricting to
 * ISBE's own categories keeps the rating and the level classification from
 * the same authority. "Special School" and anything else are excluded
 * entirely rather than shoehorned into one of the three levels.
 *
 * HANDLING GAPS HONESTLY, per the two different kinds of "missing":
 *   - A school ISBE has not rated gets summative_designation = NULL ("not
 *     rated" in the UI) but IS still loaded — no location problem there.
 *   - A school we cannot geocode (no RCDTS<->NCESSCH match, or no NCESSCH
 *     entry in the locations file — e.g. newly opened or since closed) is
 *     DROPPED from this table entirely, never placed at an invented point.
 *     Counted separately from "not rated" in this loader's report.
 *
 * SCOPE: every school whose ISBE County is one of the five is included if
 * geocodable (regardless of rating). Schools whose ISBE County is something
 * else are only included if their real coordinates land within a
 * BUFFER_MILES buffer of the five counties' combined extent — this is what
 * lets tracts near a county's edge get a correct nearest-school result from
 * a school just over the line. A school outside our target counties that
 * we simply can't geocode is not counted as a "gap" (it was never going to
 * be in scope), unlike an un-geocodable school whose own County IS one of
 * the five.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): ratings and
 * geocoding both change over time, so a straight upsert could leave stale
 * rows behind.
 * Run with: npm run load:schools
 */
import JSZip from "jszip";
import { read, utils } from "xlsx";
import { getPool } from "../src/lib/db";
import { bufferBoundingBox, fetchCountyBoundingBoxes, type BoundingBox } from "../src/lib/geo";

const ISBE_DATA_LIBRARY_URL = "https://www.isbe.net/pages/illinois-state-report-card-data.aspx";
const ISBE_BASE_URL = "https://www.isbe.net";
// Used only if the data library page is unreachable or its markup changes
// enough that no "20XX Report Card Public Data Set" link can be found.
const FALLBACK_REPORT_CARD_YEAR = 2025;
const FALLBACK_ISBE_REPORT_CARD_URL =
  "https://www.isbe.net/_layouts/Download.aspx?SourceUrl=/Documents/2025-Report-Card-Public-Data-Set.xlsx";
const CCD_DIRECTORY_ZIP_URL =
  "https://ies.ed.gov/sites/default/files/data-asset/ccd-common-core-data/2025/08/2024-25-common-core-data-ccd-preliminary-directory-files/2025046%20Preliminary%20Data%20Release%20CCD%20Nonfiscal_0.zip";
const CCD_CSV_ENTRY_NAME = "ccd_sch_029_2425_w_0a_051425.csv";
const EDGE_LOCATIONS_URL =
  "https://nces.ed.gov/opengis/rest/services/K12_School_Locations/EDGE_GEOCODE_PUBLICSCH_2425/MapServer/0";
const SOURCE =
  "Illinois State Board of Education (ISBE), Illinois Report Card Public Data Set (isbe.net); school locations from the National Center for Education Statistics (NCES) Common Core of Data and EDGE geocoded Public School Locations, 2024-25";
const BUFFER_MILES = 5;
const PAGE_SIZE = 2000;

interface IsbeReportCardRelease {
  year: number;
  url: string;
}

/** ISBE's Illinois Report Card release each fall is named "20XX Report Card
 * Public Data Set" on this page, but the underlying filename slug is NOT
 * consistent year to year (e.g. "2025-Report-Card-Public-Data-Set.xlsx" vs.
 * "24-RC-Pub-Data-Set.xlsx" for the 2024 release) — so the year has to come
 * from the link's own visible text, not guessed from the URL. Returns null
 * (never throws) if the page can't be reached or no such link is found, so
 * the caller can fall back to a hardcoded release. "2025 Report Card" is
 * ISBE's own school-year-2024-2025 release (confirmed by convention: their
 * "FY24" school-year-2023-2024 guidance doc is titled "2024 Report Card"). */
async function fetchLatestIsbeReportCardRelease(): Promise<IsbeReportCardRelease | null> {
  try {
    const res = await fetch(ISBE_DATA_LIBRARY_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const matches = [...html.matchAll(/<a href="([^"]+)">\s*(\d{4})\s*Report Card Public Data Set/g)];
    if (matches.length === 0) return null;
    const releases = matches.map((m) => ({
      url: new URL(m[1], ISBE_BASE_URL).toString(),
      year: Number(m[2]),
    }));
    return releases.reduce((latest, release) => (release.year > latest.year ? release : latest));
  } catch {
    return null;
  }
}

const TARGET_COUNTIES = new Set(["cook", "dupage", "lake", "mchenry", "will"]);

const SCHOOL_TYPE_TO_LEVEL: Record<string, "elementary" | "middle" | "high"> = {
  "Elementary School": "elementary",
  "Middle/Junior High School": "middle",
  "High School": "high",
};

function normalizeRcdts(value: string): string {
  return value.replace(/-/g, "").toUpperCase().trim();
}

/** Minimal CSV line parser handling double-quoted fields (with "" escapes) —
 * the naive `line.split(",")` breaks the moment any field (e.g. an address)
 * contains a comma inside quotes. */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

interface IsbeSchool {
  rcdts: string;
  name: string;
  county: string;
  schoolType: string;
  summativeDesignation: string | null;
}

async function fetchIsbeSchools(reportCardUrl: string): Promise<IsbeSchool[]> {
  const res = await fetch(reportCardUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch ISBE Report Card Public Data Set: HTTP ${res.status}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const wb = read(buffer, { type: "buffer" });
  const sheet = wb.Sheets["General"];
  if (!sheet) {
    throw new Error('ISBE workbook is missing the expected "General" sheet — its format may have changed.');
  }
  const rows = utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
  const header = rows[0] as string[];
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i === -1) {
      throw new Error(`ISBE "General" sheet is missing expected column "${name}" — its format may have changed.`);
    }
    return i;
  };
  const levelIdx = col("Level");
  const rcdtsIdx = col("RCDTS");
  const nameIdx = col("School Name");
  const countyIdx = col("County");
  const schoolTypeIdx = col("School Type");
  const designationIdx = col("Summative Designation");

  const schools: IsbeSchool[] = [];
  for (const row of rows.slice(1)) {
    if (row[levelIdx] !== "School") continue;
    const designation = row[designationIdx];
    schools.push({
      rcdts: String(row[rcdtsIdx]),
      name: String(row[nameIdx]),
      county: String(row[countyIdx] ?? "").trim(),
      schoolType: String(row[schoolTypeIdx] ?? ""),
      summativeDesignation:
        typeof designation === "string" && designation.trim().length > 0 ? designation.trim() : null,
    });
  }
  return schools;
}

/** RCDTS (normalized, dashes removed) -> NCESSCH, for OPEN schools only. */
async function fetchRcdtsToNcesschCrosswalk(): Promise<Map<string, string>> {
  const res = await fetch(CCD_DIRECTORY_ZIP_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch NCES CCD directory zip: HTTP ${res.status}`);
  }
  const zip = await JSZip.loadAsync(await res.arrayBuffer());
  const entry = zip.file(CCD_CSV_ENTRY_NAME);
  if (!entry) {
    throw new Error(
      `NCES CCD directory zip is missing the expected file "${CCD_CSV_ENTRY_NAME}" — its contents may have changed.`
    );
  }
  const text = await entry.async("string");
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = parseCsvLine(lines[0]);
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i === -1) {
      throw new Error(`NCES CCD directory file is missing expected column "${name}" — its format may have changed.`);
    }
    return i;
  };
  const stIdx = col("ST");
  const stSchIdIdx = col("ST_SCHID");
  const ncesschIdx = col("NCESSCH");
  const statusIdx = col("SY_STATUS_TEXT");

  const crosswalk = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const parts = parseCsvLine(line);
    if (parts[stIdx] !== "IL" || parts[statusIdx] !== "Open") continue;
    const lastSegment = parts[stSchIdIdx].split("-").pop() ?? "";
    crosswalk.set(normalizeRcdts(lastSegment), parts[ncesschIdx]);
  }
  return crosswalk;
}

/** NCESSCH -> {lat, lon}, for Illinois schools. */
async function fetchNcesschLocations(): Promise<Map<string, { lat: number; lon: number }>> {
  const locations = new Map<string, { lat: number; lon: number }>();
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({
      where: "STATE='IL'",
      outFields: "NCESSCH,LAT,LON",
      resultOffset: String(offset),
      resultRecordCount: String(PAGE_SIZE),
      orderByFields: "NCESSCH",
      f: "json",
    });
    const res = await fetch(`${EDGE_LOCATIONS_URL}/query?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`Failed to fetch NCES EDGE school locations: HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      features?: { attributes: { NCESSCH: string; LAT: number; LON: number } }[];
      error?: unknown;
    };
    if (data.error) {
      throw new Error(`NCES EDGE school locations service returned an error: ${JSON.stringify(data.error)}`);
    }
    const features = data.features ?? [];
    for (const feature of features) {
      const { NCESSCH, LAT, LON } = feature.attributes;
      if (typeof LAT === "number" && typeof LON === "number") {
        locations.set(NCESSCH, { lat: LAT, lon: LON });
      }
    }
    if (features.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return locations;
}

function isWithinAnyBox(lat: number, lon: number, boxes: BoundingBox[]): boolean {
  return boxes.some((box) => lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon);
}

const UPSERT_SQL = `
  INSERT INTO schools (id, name, level, summative_designation, school_year, geom, source)
  VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326), $8)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    level = EXCLUDED.level,
    summative_designation = EXCLUDED.summative_designation,
    school_year = EXCLUDED.school_year,
    geom = EXCLUDED.geom,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const pool = getPool();
  const counties = await fetchCountyBoundingBoxes(pool);
  const bufferedCountyBoxes = counties.map((c) => bufferBoundingBox(c, BUFFER_MILES));

  const latestRelease = await fetchLatestIsbeReportCardRelease();
  const reportCardYear = latestRelease?.year ?? FALLBACK_REPORT_CARD_YEAR;
  const reportCardUrl = latestRelease?.url ?? FALLBACK_ISBE_REPORT_CARD_URL;
  const schoolYear = `${reportCardYear - 1}-${reportCardYear}`;
  if (latestRelease) {
    console.log(`Auto-detected latest ISBE Report Card release: ${reportCardYear} (school year ${schoolYear})`);
  } else {
    console.log(
      `Could not auto-detect the latest ISBE release from ${ISBE_DATA_LIBRARY_URL}; using fallback year ${reportCardYear} (school year ${schoolYear})`
    );
  }

  console.log("Fetching ISBE Illinois Report Card Public Data Set (school ratings)...");
  const isbeSchools = await fetchIsbeSchools(reportCardUrl);
  console.log(`  ...${isbeSchools.length.toLocaleString()} school-level rows statewide.`);

  console.log("Fetching NCES CCD directory (RCDTS <-> NCESSCH crosswalk)...");
  const crosswalk = await fetchRcdtsToNcesschCrosswalk();
  console.log(`  ...${crosswalk.size.toLocaleString()} open Illinois schools in the crosswalk.`);

  console.log("Fetching NCES EDGE geocoded school locations...");
  const locations = await fetchNcesschLocations();
  console.log(`  ...${locations.size.toLocaleString()} geocoded Illinois school locations.`);

  let excludedSchoolType = 0;
  let missingLocationInArea = 0;
  let missingLocationSkippedElsewhere = 0;
  let missingRating = 0;
  let unexpectedlyOutsideArea = 0;
  let includedFromNeighboringCounty = 0;
  const perLevel: Record<string, number> = { elementary: 0, middle: 0, high: 0 };
  const perDesignation: Record<string, number> = {};

  const rows: unknown[][] = [];

  for (const school of isbeSchools) {
    const level = SCHOOL_TYPE_TO_LEVEL[school.schoolType];
    if (!level) {
      excludedSchoolType += 1;
      continue;
    }

    const isCoreCounty = TARGET_COUNTIES.has(school.county.toLowerCase());
    const ncessch = crosswalk.get(normalizeRcdts(school.rcdts));
    const location = ncessch ? locations.get(ncessch) : undefined;

    if (!location) {
      if (isCoreCounty) missingLocationInArea += 1;
      else missingLocationSkippedElsewhere += 1;
      continue;
    }

    const withinBufferedArea = isWithinAnyBox(location.lat, location.lon, bufferedCountyBoxes);
    if (!withinBufferedArea) {
      if (isCoreCounty) unexpectedlyOutsideArea += 1;
      continue;
    }
    if (!isCoreCounty) includedFromNeighboringCounty += 1;

    if (!school.summativeDesignation) missingRating += 1;
    perLevel[level] += 1;
    if (school.summativeDesignation) {
      perDesignation[school.summativeDesignation] = (perDesignation[school.summativeDesignation] ?? 0) + 1;
    }

    rows.push([
      school.rcdts,
      school.name,
      level,
      school.summativeDesignation,
      schoolYear,
      location.lon,
      location.lat,
      SOURCE,
    ]);
  }

  console.log(`\nLoading ${rows.length.toLocaleString()} schools into the database (full replace)...`);
  // school_access (Part 2) has three FK columns into schools. TRUNCATE
  // refuses to run on a table ANY other table has a foreign key pointing to
  // — even if every referencing value is NULL — so this clears those
  // references first (same approach rail-stations.ts uses for rail_access)
  // and then uses a plain DELETE, not TRUNCATE, which only checks
  // per-row at delete time. Re-run `npm run load:school-access` afterward
  // to recompute them.
  await pool.query(
    "UPDATE school_access SET nearest_elementary_id = NULL, nearest_middle_id = NULL, nearest_high_id = NULL"
  );
  await pool.query("DELETE FROM schools");
  for (const row of rows) {
    await pool.query(UPSERT_SQL, row);
  }

  console.log(
    `\nLoaded ${rows.length.toLocaleString()} schools covering the five counties plus a ${BUFFER_MILES}-mile buffer beyond the county lines (${includedFromNeighboringCounty.toLocaleString()} of those from just outside the five counties, included for edge-tract accuracy):`
  );
  console.log(`  Elementary: ${perLevel.elementary.toLocaleString()}`);
  console.log(`  Middle: ${perLevel.middle.toLocaleString()}`);
  console.log(`  High: ${perLevel.high.toLocaleString()}`);

  console.log(`\nBy Summative Designation:`);
  for (const [designation, count] of Object.entries(perDesignation).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${designation}: ${count.toLocaleString()}`);
  }
  console.log(`  Not rated: ${missingRating.toLocaleString()}`);

  console.log(`\nExcluded from this layer:`);
  console.log(
    `  ${excludedSchoolType.toLocaleString()} schools statewide of a type other than elementary/middle/high (e.g. special education schools) — not part of this layer's model`
  );
  console.log(
    `  ${missingLocationInArea.toLocaleString()} schools IN one of the five counties could not be matched to a geocoded location (dropped from the spatial layer, never placed at a guessed point)`
  );
  console.log(
    `  ${missingLocationSkippedElsewhere.toLocaleString()} schools elsewhere in Illinois lacked a geocode too, but were never in scope for this layer`
  );
  if (unexpectedlyOutsideArea > 0) {
    console.log(
      `  WARNING: ${unexpectedlyOutsideArea.toLocaleString()} schools whose ISBE county is one of the five had coordinates that fell outside the expected area — worth checking.`
    );
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Schools loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
