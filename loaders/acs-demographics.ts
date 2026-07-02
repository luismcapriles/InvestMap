/**
 * ACS demographics loader: pulls per-tract estimates from the U.S. Census
 * Bureau's ACS 5-Year API for the five InvestMap CAP counties, and upserts
 * them into `acs_demographics`, keyed by GEOID.
 *
 * The vintage (year) is auto-detected from the Census Bureau's own dataset
 * catalog (api.census.gov/data.json) — whichever ACS 5-Year Data Profile
 * vintage is newest — with a hardcoded fallback if that check fails.
 *
 * Variable codes are confirmed against the chosen vintage's own
 * variables.json before use — not guessed. As of this writing (vintage
 * 2024), confirmed codes are:
 *   DP03_0062E  Median household income (dollars)                 [profile]
 *   DP04_0046PE Percent owner-occupied (of occupied housing units) [profile]
 *   DP04_0003PE Percent vacant (of total housing units)            [profile]
 *   DP05_0001E  Total population                                   [profile]
 *   DP05_0090PE Percent Hispanic or Latino (of any race)           [profile]
 *   DP04_0089E  Median value, owner-occupied units (dollars)       [profile]
 *   DP04_0134E  Median gross rent (dollars)                        [profile]
 *   B01003_001E Total population                                   [detail]
 *
 * B01003_001E (the "detail" dataset, not "Data Profile") is used for the
 * prior-vintage population lookup because the Data Profile dataset does not
 * publish every vintage the detail dataset does (e.g. 2019 profile data
 * does not exist, but 2019 detail data does) — confirmed against the same
 * catalog used for auto-detection below.
 *
 * Idempotent — upserts by GEOID, safe to re-run.
 * Run with: npm run load:acs
 */
import { getPool } from "../src/lib/db";
import { IL_COUNTY_FIPS, IL_STATE_FIPS } from "../src/lib/counties";

const FALLBACK_YEAR = 2023;
const ACS_SOURCE = "U.S. Census Bureau, American Community Survey 5-Year Estimates";
const NON_OVERLAPPING_GAP_YEARS = 5;

const PROFILE_VARIABLES = [
  "DP03_0062E",
  "DP04_0046PE",
  "DP04_0003PE",
  "DP05_0001E",
  "DP05_0090PE",
  "DP04_0089E",
  "DP04_0134E",
] as const;

const DETAIL_POPULATION_VARIABLE = "B01003_001E";

// Census API represents missing/suppressed values with large negative
// sentinels (e.g. -666666666). Anything this negative is not a real value.
const MISSING_THRESHOLD = -100_000_000;

function toNullableNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  if (Number.isNaN(value) || value <= MISSING_THRESHOLD) return null;
  return value;
}

function vintageLabel(year: number): string {
  return `${year - 4}-${year} ACS 5-Year Estimates`;
}

interface CensusCatalogDataset {
  title?: string;
  c_vintage?: number;
}

/** Fetches which ACS 5-Year vintages are currently published, split by
 * dataset type, from the Census Bureau's own catalog. Returns null if the
 * catalog itself can't be reached (caller falls back to hardcoded years). */
async function fetchAcsVintageAvailability(): Promise<{
  profileVintages: number[];
  detailVintages: number[];
} | null> {
  try {
    const res = await fetch("https://api.census.gov/data.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const catalog = (await res.json()) as { dataset: CensusCatalogDataset[] };

    const isAcs5 = (title: string) => /ACS 5-Year/i.test(title);
    const isProfile = (title: string) => /Data Profile/i.test(title);
    const isDetailOnly = (title: string) =>
      !/profile|subject|comparison|migration|selected/i.test(title);

    const profileVintages = catalog.dataset
      .filter((d) => d.title && isAcs5(d.title) && isProfile(d.title) && typeof d.c_vintage === "number")
      .map((d) => d.c_vintage as number);
    const detailVintages = catalog.dataset
      .filter((d) => d.title && isAcs5(d.title) && isDetailOnly(d.title) && typeof d.c_vintage === "number")
      .map((d) => d.c_vintage as number);

    return { profileVintages, detailVintages };
  } catch {
    return null;
  }
}

const UPSERT_SQL = `
  INSERT INTO acs_demographics (
    geoid, median_household_income, pct_owner_occupied, pct_vacant,
    total_population, pct_hispanic_latino, median_home_value, median_gross_rent,
    population_change, pct_population_change, population_change_vintage,
    acs_vintage, source
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  ON CONFLICT (geoid) DO UPDATE SET
    median_household_income = EXCLUDED.median_household_income,
    pct_owner_occupied = EXCLUDED.pct_owner_occupied,
    pct_vacant = EXCLUDED.pct_vacant,
    total_population = EXCLUDED.total_population,
    pct_hispanic_latino = EXCLUDED.pct_hispanic_latino,
    median_home_value = EXCLUDED.median_home_value,
    median_gross_rent = EXCLUDED.median_gross_rent,
    population_change = EXCLUDED.population_change,
    pct_population_change = EXCLUDED.pct_population_change,
    population_change_vintage = EXCLUDED.population_change_vintage,
    acs_vintage = EXCLUDED.acs_vintage,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function fetchCensusRows(
  apiKey: string,
  dataset: "acs5" | "acs5/profile",
  year: number,
  variables: readonly string[],
  countyFips: string
): Promise<string[][]> {
  const params = new URLSearchParams({
    get: `NAME,${variables.join(",")}`,
    for: "tract:*",
    in: `state:${IL_STATE_FIPS} county:${countyFips}`,
    key: apiKey,
  });
  const url = `https://api.census.gov/data/${year}/acs/${dataset}?${params.toString()}`;

  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Census API request failed (${dataset} ${year}, county ${countyFips}): HTTP ${res.status} — ${body.slice(0, 300)}`
    );
  }
  return (await res.json()) as string[][];
}

function rowsToGeoidMap(rows: string[][], valueColumn: string): Map<string, number | null> {
  const [header, ...dataRows] = rows;
  const colIndex = (name: string) => header.indexOf(name);
  const map = new Map<string, number | null>();
  for (const row of dataRows) {
    const geoid = `${row[colIndex("state")]}${row[colIndex("county")]}${row[colIndex("tract")]}`;
    map.set(geoid, toNullableNumber(row[colIndex(valueColumn)]));
  }
  return map;
}

async function main() {
  const apiKey = process.env.CENSUS_API_KEY;
  if (!apiKey) {
    throw new Error("CENSUS_API_KEY is not set. Add it to .env.local.");
  }

  const availability = await fetchAcsVintageAvailability();

  let currentYear: number;
  if (availability && availability.profileVintages.length > 0) {
    currentYear = Math.max(...availability.profileVintages);
    console.log(`Auto-detected latest ACS 5-Year Data Profile vintage: ${currentYear} (${vintageLabel(currentYear)})`);
  } else {
    currentYear = FALLBACK_YEAR;
    console.log(
      `Could not auto-detect the ACS vintage from the Census catalog; using fallback year ${currentYear} (${vintageLabel(currentYear)})`
    );
  }

  const priorYear = currentYear - NON_OVERLAPPING_GAP_YEARS;
  const priorYearAvailable = availability?.detailVintages.includes(priorYear) ?? false;
  const priorVintageLabel = priorYearAvailable ? vintageLabel(priorYear) : null;
  if (priorYearAvailable) {
    console.log(`Prior non-overlapping vintage ${priorYear} (${priorVintageLabel}) is available — population change will be computed.`);
  } else {
    console.log(
      `Prior non-overlapping vintage ${priorYear} is not available in the Census detail dataset catalog — population change will be stored as null for all tracts.`
    );
  }

  const acsVintageLabel = vintageLabel(currentYear);
  const pool = getPool();
  let loaded = 0;

  for (const countyFips of IL_COUNTY_FIPS) {
    console.log(`Fetching ACS profile data for county ${countyFips} (${currentYear})...`);
    const rows = await fetchCensusRows(apiKey, "acs5/profile", currentYear, PROFILE_VARIABLES, countyFips);
    const [header, ...dataRows] = rows;
    const colIndex = (name: string) => header.indexOf(name);

    let priorPopulationByGeoid = new Map<string, number | null>();
    if (priorYearAvailable) {
      console.log(`Fetching prior-vintage population for county ${countyFips} (${priorYear})...`);
      const priorRows = await fetchCensusRows(
        apiKey,
        "acs5",
        priorYear,
        [DETAIL_POPULATION_VARIABLE],
        countyFips
      );
      priorPopulationByGeoid = rowsToGeoidMap(priorRows, DETAIL_POPULATION_VARIABLE);
    }

    for (const row of dataRows) {
      const state = row[colIndex("state")];
      const county = row[colIndex("county")];
      const tract = row[colIndex("tract")];
      const geoid = `${state}${county}${tract}`;

      const medianIncome = toNullableNumber(row[colIndex("DP03_0062E")]);
      const pctOwnerOccupied = toNullableNumber(row[colIndex("DP04_0046PE")]);
      const pctVacant = toNullableNumber(row[colIndex("DP04_0003PE")]);
      const totalPopulation = toNullableNumber(row[colIndex("DP05_0001E")]);
      const pctHispanicLatino = toNullableNumber(row[colIndex("DP05_0090PE")]);
      const medianHomeValue = toNullableNumber(row[colIndex("DP04_0089E")]);
      const medianGrossRent = toNullableNumber(row[colIndex("DP04_0134E")]);

      // Never invented: null unless both the current and prior population
      // figures are real numbers for this exact GEOID (tract boundaries can
      // change between vintages, in which case the prior lookup simply
      // won't have this GEOID).
      const priorPopulation = priorPopulationByGeoid.get(geoid) ?? null;
      let populationChange: number | null = null;
      let pctPopulationChange: number | null = null;
      if (totalPopulation !== null && priorPopulation !== null) {
        populationChange = totalPopulation - priorPopulation;
        pctPopulationChange = priorPopulation !== 0 ? (populationChange / priorPopulation) * 100 : null;
      }

      await pool.query(UPSERT_SQL, [
        geoid,
        medianIncome,
        pctOwnerOccupied,
        pctVacant,
        totalPopulation,
        pctHispanicLatino,
        medianHomeValue,
        medianGrossRent,
        populationChange,
        pctPopulationChange,
        populationChange === null ? null : priorVintageLabel,
        acsVintageLabel,
        ACS_SOURCE,
      ]);
      loaded += 1;
    }
    console.log(`  ...${dataRows.length} tracts for county ${countyFips}`);
  }

  console.log(`Loaded ${loaded.toLocaleString()} tract demographic records (vintage: ${acsVintageLabel}).`);
  await pool.end();
}

main().catch((err) => {
  console.error("ACS demographics loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
