/**
 * Fetches current Census tract boundaries (TIGERweb, U.S. Census Bureau) for
 * the five Illinois counties in the InvestMap CAP coverage area, simplifies
 * the geometry for smooth web rendering, and writes the result to
 * public/data/il-tracts.geojson.
 *
 * Run with: npm run fetch-data
 */
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, "..");

const IL_COUNTY_NAMES = {
  "031": "Cook",
  "043": "DuPage",
  "097": "Lake",
  "111": "McHenry",
  "197": "Will",
};
const STATE_FIPS = "17";

const TIGERWEB_URL =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer/0/query";

async function fetchTracts() {
  const countyList = Object.keys(IL_COUNTY_NAMES)
    .map((c) => `'${c}'`)
    .join(",");
  const where = `STATE='${STATE_FIPS}' AND COUNTY IN (${countyList})`;
  const params = new URLSearchParams({
    where,
    outFields: "GEOID,STATE,COUNTY,TRACT,BASENAME",
    returnGeometry: "true",
    f: "geojson",
  });

  console.log("Fetching tract boundaries from Census TIGERweb...");
  const res = await fetch(`${TIGERWEB_URL}?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`TIGERweb request failed: HTTP ${res.status}`);
  }
  const geojson = await res.json();

  if (!geojson.features || geojson.features.length === 0) {
    throw new Error("TIGERweb returned no features — refusing to write empty dataset.");
  }

  console.log(`Fetched ${geojson.features.length} tracts.`);

  for (const feature of geojson.features) {
    const countyCode = feature.properties.COUNTY;
    feature.properties.COUNTY_NAME = IL_COUNTY_NAMES[countyCode] ?? "Unknown";
  }

  return geojson;
}

async function main() {
  const geojson = await fetchTracts();

  const dataDir = join(projectRoot, "data");
  const publicDataDir = join(projectRoot, "public", "data");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(publicDataDir, { recursive: true });

  const rawPath = join(dataDir, "il-tracts.raw.geojson");
  const outPath = join(publicDataDir, "il-tracts.geojson");

  writeFileSync(rawPath, JSON.stringify(geojson));
  console.log(`Wrote raw file (${rawPath}), simplifying geometry...`);

  execFileSync(
    "npx",
    [
      "mapshaper",
      rawPath,
      "-simplify",
      "8%",
      "keep-shapes",
      "-o",
      outPath,
      "format=geojson",
      "precision=0.00001",
      "force",
    ],
    { cwd: projectRoot, stdio: "inherit", shell: true }
  );

  rmSync(rawPath);
  console.log(`Done. Simplified tract data written to ${outPath}`);
}

main().catch((err) => {
  console.error("Failed to fetch/build tract data:");
  console.error(err.message);
  process.exit(1);
});
