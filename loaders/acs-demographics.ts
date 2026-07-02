/**
 * ACS demographics loader: pulls per-tract estimates from the U.S. Census
 * Bureau's ACS 5-Year Data Profile API for the five InvestMap CAP counties,
 * and upserts them into `acs_demographics`, keyed by GEOID.
 *
 * Variable codes were confirmed against the official 2024 ACS5 Data Profile
 * variable list (api.census.gov/data/2024/acs/acs5/profile/variables.json)
 * before use — not guessed:
 *   DP03_0062E  Median household income (dollars)
 *   DP04_0046PE Percent owner-occupied (of occupied housing units)
 *   DP04_0003PE Percent vacant (of total housing units)
 *   DP05_0001E  Total population
 *   DP05_0090PE Percent Hispanic or Latino (of any race)
 *
 * Idempotent — upserts by GEOID, safe to re-run.
 * Run with: npm run load:acs
 */
import { getPool } from "../src/lib/db";
import { IL_COUNTY_FIPS, IL_STATE_FIPS } from "../src/lib/counties";

const ACS_YEAR = 2024;
const ACS_VINTAGE_LABEL = "2020-2024 ACS 5-Year Estimates";
const ACS_SOURCE = "U.S. Census Bureau, American Community Survey 5-Year Estimates";

const VARIABLES = [
  "DP03_0062E",
  "DP04_0046PE",
  "DP04_0003PE",
  "DP05_0001E",
  "DP05_0090PE",
] as const;

// Census API represents missing/suppressed values with large negative
// sentinels (e.g. -666666666). Anything this negative is not a real value.
const MISSING_THRESHOLD = -100_000_000;

function toNullableNumber(raw: string | null): number | null {
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  if (Number.isNaN(value) || value <= MISSING_THRESHOLD) return null;
  return value;
}

const UPSERT_SQL = `
  INSERT INTO acs_demographics (
    geoid, median_household_income, pct_owner_occupied, pct_vacant,
    total_population, pct_hispanic_latino, acs_vintage, source
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  ON CONFLICT (geoid) DO UPDATE SET
    median_household_income = EXCLUDED.median_household_income,
    pct_owner_occupied = EXCLUDED.pct_owner_occupied,
    pct_vacant = EXCLUDED.pct_vacant,
    total_population = EXCLUDED.total_population,
    pct_hispanic_latino = EXCLUDED.pct_hispanic_latino,
    acs_vintage = EXCLUDED.acs_vintage,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function fetchCountyTracts(apiKey: string, countyFips: string) {
  const params = new URLSearchParams({
    get: `NAME,${VARIABLES.join(",")}`,
    for: "tract:*",
    in: `state:${IL_STATE_FIPS} county:${countyFips}`,
    key: apiKey,
  });
  const url = `https://api.census.gov/data/${ACS_YEAR}/acs/acs5/profile?${params.toString()}`;

  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Census API request failed for county ${countyFips}: HTTP ${res.status} — ${body.slice(0, 300)}`
    );
  }
  return (await res.json()) as string[][];
}

async function main() {
  const apiKey = process.env.CENSUS_API_KEY;
  if (!apiKey) {
    throw new Error("CENSUS_API_KEY is not set. Add it to .env.local.");
  }

  const pool = getPool();
  let loaded = 0;

  for (const countyFips of IL_COUNTY_FIPS) {
    console.log(`Fetching ACS profile data for county ${countyFips}...`);
    const rows = await fetchCountyTracts(apiKey, countyFips);

    const [header, ...dataRows] = rows;
    const colIndex = (name: string) => header.indexOf(name);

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

      await pool.query(UPSERT_SQL, [
        geoid,
        medianIncome,
        pctOwnerOccupied,
        pctVacant,
        totalPopulation,
        pctHispanicLatino,
        ACS_VINTAGE_LABEL,
        ACS_SOURCE,
      ]);
      loaded += 1;
    }
    console.log(`  ...${dataRows.length} tracts for county ${countyFips}`);
  }

  console.log(`Loaded ${loaded.toLocaleString()} tract demographic records.`);
  await pool.end();
}

main().catch((err) => {
  console.error("ACS demographics loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
