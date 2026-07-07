/**
 * FBI agencies loader: loads Illinois law-enforcement agency crime data
 * into `fbi_agencies`. This is Part 1 (step a) of the crime layer — Part 1
 * also builds the place boundaries (loaders/places.ts) and the tract
 * crosswalk (loaders/tract-agency-crosswalk.ts) that actually reports
 * match statistics; Part 2 (a later step) computes the final per-tract
 * rates.
 *
 * Source: FBI Crime Data Explorer (CDE) API — confirmed live before use,
 * base https://api.usa.gov/crime/fbi/cde (NOT the older /sapi path from the
 * FBI's now-archived crime-data-frontend reference client, which 404s;
 * verified directly against the live service). Requires a free api.data.gov
 * key (api.data.gov/signup — a general government API key, issued
 * separately from the Census or HUD keys used elsewhere in this project),
 * set as FBI_API_KEY in .env.local, sent as the API_KEY query parameter.
 *
 *   - GET /agency/byStateAbbr/{state} — every reporting agency in a state,
 *     grouped by county (a single multi-county agency appears once, under
 *     a combined key like "DUPAGE, WILL" — never duplicated per county).
 *     Fields used: ori, agency_name, agency_type_name, counties.
 *   - GET /summarized/agency/{ori}/{offense}?from=MM-YYYY&to=MM-YYYY —
 *     monthly offense counts AND the agency's covered population for that
 *     span, in one call. offense is "V" (Violent Crimes) or "P" (All
 *     Property Crimes) per the FBI's own offense code list.
 *
 * SCOPE: only agencies whose "counties" field mentions at least one of our
 * five counties are loaded — not all ~900 Illinois agencies statewide.
 *
 * AUTO-LATEST YEAR: rather than hardcode a year, this probes backward from
 * the current year (using Chicago PD, guaranteed to exist) until it finds
 * one where every one of the 12 "Illinois Offenses" monthly actuals is a
 * real number — i.e. a complete, finalized statewide year — and uses that.
 * The current partial year (agencies report with a lag; recent months are
 * null) is skipped automatically by this same check, with no hardcoded
 * "current year minus N" fallback needed.
 *
 * NEVER FABRICATED: an agency whose OWN 12 months aren't all present (it
 * reported late, or not at all, for part of the year) gets NULL counts —
 * never summed from a partial year as if it were complete. Rates are only
 * computed where both counts and population are real, non-null, non-zero.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): agency
 * participation and revised counts change over time.
 * Run with: npm run load:fbi-agencies
 */
import { getPool } from "../src/lib/db";

const FBI_BASE_URL = "https://api.usa.gov/crime/fbi/cde";
const SOURCE = "FBI Crime Data Explorer (CDE) API — agency-level offense counts and covered population";
const TARGET_COUNTIES = ["COOK", "DUPAGE", "LAKE", "MCHENRY", "WILL"];
const PROBE_ORI = "ILCPD0000"; // Chicago PD — always present, used to detect the latest complete year.
const EARLIEST_YEAR_TO_TRY = 2021; // FBI's NIBRS-only mandate took effect; nothing meaningful before this.
const THROTTLE_DELAY_MS = 150; // Observed rate limit: 10 req/s: refills fast, but stay well under it.
const MAX_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function apiKey(): string {
  const key = process.env.FBI_API_KEY;
  if (!key) {
    throw new Error("FBI_API_KEY is not set. Get a free key at api.data.gov/signup and add it to .env.local.");
  }
  return key;
}

async function fetchJsonWithRetry(url: string): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) {
        const delayMs = BASE_RETRY_DELAY_MS * 2 ** (attempt - 1);
        await sleep(delayMs);
      }
    }
  }
  throw new Error(`Request failed after ${MAX_ATTEMPTS} attempts: ${lastError instanceof Error ? lastError.message : lastError}`);
}

interface FbiAgencyRecord {
  ori: string;
  counties: string;
  agency_name: string;
  agency_type_name: string;
}

async function fetchIllinoisAgencies(): Promise<FbiAgencyRecord[]> {
  const data = (await fetchJsonWithRetry(
    `${FBI_BASE_URL}/agency/byStateAbbr/IL?API_KEY=${apiKey()}`
  )) as Record<string, FbiAgencyRecord[]>;
  const all: FbiAgencyRecord[] = [];
  for (const agencies of Object.values(data)) all.push(...agencies);
  return all;
}

interface AgencyOffenseResult {
  annualCount: number | null;
  population: number | null;
}

/** Fetches one agency's monthly data for one offense category/year, and
 * reduces it to an annual total (only if every month is present — a
 * partial year is never summed as if it were complete) plus the agency's
 * covered population (constant across the year in this API's response). */
async function fetchAgencyOffense(ori: string, offenseCode: string, year: number): Promise<AgencyOffenseResult> {
  const data = (await fetchJsonWithRetry(
    `${FBI_BASE_URL}/summarized/agency/${ori}/${offenseCode}?from=01-${year}&to=12-${year}&API_KEY=${apiKey()}`
  )) as {
    offenses?: { actuals?: Record<string, Record<string, number | null>> };
    populations?: { population?: Record<string, Record<string, number | null>> };
  };

  const actualsByKey = data.offenses?.actuals ?? {};
  const offensesKey = Object.keys(actualsByKey).find((k) => k.endsWith(" Offenses") && !k.startsWith("Illinois") && !k.startsWith("United States"));
  const monthly = offensesKey ? actualsByKey[offensesKey] : undefined;

  let annualCount: number | null = null;
  if (monthly) {
    const values = Object.values(monthly);
    if (values.length === 12 && values.every((v) => typeof v === "number")) {
      annualCount = values.reduce((sum, v) => sum + (v as number), 0);
    }
  }

  const populationByKey = data.populations?.population ?? {};
  const populationKey = Object.keys(populationByKey).find((k) => k !== "Illinois" && k !== "United States");
  const populationMonthly = populationKey ? populationByKey[populationKey] : undefined;
  const population = populationMonthly ? (Object.values(populationMonthly)[0] as number | null) : null;

  return { annualCount, population: typeof population === "number" ? population : null };
}

/** Checks whether `year` has a complete (all 12 months non-null) statewide
 * agency's own 12 monthly actuals, using Chicago PD as a stable probe (it's
 * always present and has reported every month since well before
 * EARLIEST_YEAR_TO_TRY). Reuses fetchAgencyOffense's own "12 real months or
 * null" logic rather than duplicating it. */
async function isYearComplete(year: number): Promise<boolean> {
  const { annualCount } = await fetchAgencyOffense(PROBE_ORI, "V", year);
  return annualCount !== null;
}

async function detectLatestCompleteYear(): Promise<number> {
  const currentYear = new Date().getFullYear();
  for (let year = currentYear; year >= EARLIEST_YEAR_TO_TRY; year--) {
    console.log(`  ...checking ${year} for complete statewide reporting...`);
    if (await isYearComplete(year)) return year;
    await sleep(THROTTLE_DELAY_MS);
  }
  throw new Error(`Could not find any year back to ${EARLIEST_YEAR_TO_TRY} with complete Illinois reporting.`);
}

const UPSERT_SQL = `
  INSERT INTO fbi_agencies (
    ori, agency_name, agency_type, counties, population_covered,
    violent_count, property_count, violent_rate_per_1000, property_rate_per_1000,
    year, source
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  ON CONFLICT (ori) DO UPDATE SET
    agency_name = EXCLUDED.agency_name,
    agency_type = EXCLUDED.agency_type,
    counties = EXCLUDED.counties,
    population_covered = EXCLUDED.population_covered,
    violent_count = EXCLUDED.violent_count,
    property_count = EXCLUDED.property_count,
    violent_rate_per_1000 = EXCLUDED.violent_rate_per_1000,
    property_rate_per_1000 = EXCLUDED.property_rate_per_1000,
    year = EXCLUDED.year,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  console.log("Fetching Illinois agency directory...");
  const allAgencies = await fetchIllinoisAgencies();
  console.log(`  ...${allAgencies.length.toLocaleString()} agencies statewide.`);

  const relevant = allAgencies.filter((a) => {
    const parts = a.counties.split(",").map((s) => s.trim().toUpperCase());
    return parts.some((p) => TARGET_COUNTIES.includes(p));
  });
  console.log(`  ...${relevant.length.toLocaleString()} agencies touch one of our five counties.`);

  console.log("Detecting the latest year with complete Illinois reporting...");
  const year = await detectLatestCompleteYear();
  console.log(`  ...using ${year}.`);

  const pool = getPool();
  // tract_agency_crosswalk (Part 1b) has an FK into fbi_agencies once it's
  // been run — TRUNCATE refuses to run on a table anything else references,
  // even with every value NULL, so this clears that reference first (same
  // fix as loaders/schools.ts) and uses DELETE, which checks per-row.
  // Re-run loaders/tract-agency-crosswalk.ts afterward to rebuild matches.
  await pool.query("UPDATE tract_agency_crosswalk SET matched_ori = NULL, match_status = 'not_available'");
  await pool.query("DELETE FROM fbi_agencies");

  let withBothRates = 0;
  let withNoData = 0;
  for (const agency of relevant) {
    const [violent, property] = await Promise.all([
      fetchAgencyOffense(agency.ori, "V", year),
      fetchAgencyOffense(agency.ori, "P", year),
    ]);
    await sleep(THROTTLE_DELAY_MS);

    const population = violent.population ?? property.population;
    const violentRate =
      violent.annualCount !== null && population ? (violent.annualCount / population) * 1000 : null;
    const propertyRate =
      property.annualCount !== null && population ? (property.annualCount / population) * 1000 : null;

    if (violentRate !== null && propertyRate !== null) withBothRates += 1;
    if (violent.annualCount === null && property.annualCount === null) withNoData += 1;

    await pool.query(UPSERT_SQL, [
      agency.ori,
      agency.agency_name,
      agency.agency_type_name,
      agency.counties,
      population,
      violent.annualCount,
      property.annualCount,
      violentRate,
      propertyRate,
      year,
      SOURCE,
    ]);
  }

  console.log(
    `\nLoaded ${relevant.length.toLocaleString()} agencies for ${year}: ${withBothRates.toLocaleString()} with both violent and property rates, ${withNoData.toLocaleString()} with no usable data for the year.`
  );

  await pool.end();
}

main().catch((err) => {
  console.error("FBI agencies loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
