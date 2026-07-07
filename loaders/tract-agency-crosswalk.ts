/**
 * Tract-to-agency crosswalk loader: for every tract, finds its dominant
 * municipality (or falls back to its county if unincorporated), then
 * CONSERVATIVELY matches that place/county to an FBI agency by name.
 * Stores the result in `tract_agency_crosswalk`. This is Part 1 (step b,
 * the actual "verify" step) of the crime layer — Part 2 (a later step)
 * uses this crosswalk to compute final per-tract rates.
 *
 * SPATIAL STEP: each tract's dominant place is whichever `places` (Part 1a)
 * polygon has the largest overlap AREA with that tract — the same "nearest
 * point"-style LATERAL-join pattern used elsewhere in this project (see
 * src/lib/spatial.ts), just ordering by overlap area instead of distance.
 * A tract with no overlapping place at all falls back to its own
 * county_name (already known from `tracts`, no spatial lookup needed there
 * — Census tracts never span county lines).
 *
 * NAME-MATCHING STEP, deliberately conservative: FBI city agency names
 * follow "<Place> Police Department" and county agency names follow
 * "<County> County Sheriff's Office" with no exceptions found in Illinois's
 * data (verified against all 926 statewide agency records before writing
 * this) — so this strips exactly that suffix and requires an EXACT
 * (case-insensitive) match, restricted to agency_type = 'City' or 'County'
 * (never a university, park district, or other non-general-purpose
 * agency). A city match also requires the tract's own county to appear in
 * that agency's `counties` field, so two same-named towns in different
 * counties can't cross-match. Zero or multiple plausible matches — not
 * just outright misses — both result in NOT matching directly.
 *
 * SHERIFF FALLBACK: many small Illinois villages have no police department
 * of their own — they're actually policed by their county sheriff. So a
 * place that didn't match directly gets a second attempt: the tract's own
 * county sheriff, but ONLY if that sheriff itself has real violent AND
 * property rates (never a sheriff with its own missing data). This is
 * flagged with is_sheriff_fallback = true so the panel can label it
 * "(approximate)" — it's the real policing agency's number, but standing
 * in for the village's own (nonexistent) department, not a village-specific
 * figure. FALLBACK_EXCLUDED_GEOIDS opts specific tracts out of this even
 * when the fallback would otherwise apply — e.g. a sliver of Chicago's
 * O'Hare corridor that crosses into DuPage County: it's airport land
 * actually policed by Chicago PD, not the DuPage sheriff, and has
 * negligible residents, so guessing the sheriff there would be wrong, not
 * just approximate.
 *
 * Only after BOTH the direct match and the sheriff fallback fail does a
 * tract get match_status = 'not_available' — never a guessed agency.
 *
 * Idempotent — full replace each run (TRUNCATE then insert): re-run after
 * Part 1a reloads places or fbi_agencies.
 * Run with: npm run load:tract-agency-crosswalk
 */
import { getPool } from "../src/lib/db";

const SOURCE =
  "Census TIGERweb Incorporated Places (dominant municipality by area overlap) matched by name to the FBI Crime Data Explorer agency directory";

// Chicago's O'Hare corridor tract: technically crosses into DuPage County,
// but it's airport land actually policed by Chicago PD (whose own FBI
// record only lists Cook County), not the DuPage sheriff, and has
// negligible residents — the sheriff fallback would be a wrong guess here,
// not a reasonable approximation, so this tract is excluded from it.
const FALLBACK_EXCLUDED_GEOIDS = new Set(["17043840000"]);

function normalizeCityAgencyName(agencyName: string): string {
  return agencyName
    .replace(/\s+Police Department\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function normalizeCountyAgencyName(agencyName: string): string {
  return agencyName
    .replace(/\s+County Sheriff'?s?\s+Office\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

interface FbiAgencyRow {
  ori: string;
  agency_name: string;
  agency_type: string;
  counties: string;
  violent_rate_per_1000: string | null;
  property_rate_per_1000: string | null;
}

interface TractDominantAreaRow {
  geoid: string;
  county_name: string;
  place_name: string | null;
}

const UPSERT_SQL = `
  INSERT INTO tract_agency_crosswalk (geoid, assigned_area_name, is_place, matched_ori, match_status, is_sheriff_fallback, source)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT (geoid) DO UPDATE SET
    assigned_area_name = EXCLUDED.assigned_area_name,
    is_place = EXCLUDED.is_place,
    matched_ori = EXCLUDED.matched_ori,
    match_status = EXCLUDED.match_status,
    is_sheriff_fallback = EXCLUDED.is_sheriff_fallback,
    source = EXCLUDED.source,
    updated_at = now();
`;

async function main() {
  const pool = getPool();

  console.log("Loading FBI agencies from the database...");
  const { rows: agencies } = await pool.query<FbiAgencyRow>(
    `SELECT ori, agency_name, agency_type, counties, violent_rate_per_1000, property_rate_per_1000 FROM fbi_agencies`
  );
  console.log(`  ...${agencies.length.toLocaleString()} agencies.`);

  const cityAgenciesByName = new Map<string, FbiAgencyRow[]>();
  const countyAgenciesByName = new Map<string, FbiAgencyRow[]>();
  for (const agency of agencies) {
    if (agency.agency_type === "City") {
      const key = normalizeCityAgencyName(agency.agency_name);
      const list = cityAgenciesByName.get(key);
      if (list) list.push(agency);
      else cityAgenciesByName.set(key, [agency]);
    } else if (agency.agency_type === "County") {
      const key = normalizeCountyAgencyName(agency.agency_name);
      const list = countyAgenciesByName.get(key);
      if (list) list.push(agency);
      else countyAgenciesByName.set(key, [agency]);
    }
  }

  console.log("\nFinding each tract's dominant place (largest overlap area)...");
  const { rows: dominantAreas } = await pool.query<TractDominantAreaRow>(
    `SELECT
       t.geoid,
       t.county_name,
       dominant.place_name
     FROM tracts t
     LEFT JOIN LATERAL (
       SELECT p.name AS place_name
       FROM places p
       WHERE ST_Intersects(t.geom, p.geom)
       ORDER BY ST_Area(ST_Intersection(t.geom, p.geom)::geography) DESC
       LIMIT 1
     ) dominant ON true`
  );
  console.log(`  ...resolved for ${dominantAreas.length.toLocaleString()} tracts.`);

  console.log("\nMatching each tract's place/county to an FBI agency by name...");
  await pool.query("TRUNCATE tract_agency_crosswalk");

  let matchedDirect = 0;
  let matchedSheriffFallback = 0;
  let notAvailable = 0;
  const unmatchedPlaceNames = new Set<string>();

  for (const row of dominantAreas) {
    const isPlace = row.place_name !== null;
    const assignedAreaName = row.place_name ?? row.county_name;

    let candidates: FbiAgencyRow[];
    if (isPlace) {
      const key = normalizeCityAgencyName(assignedAreaName + " Police Department");
      const byName = cityAgenciesByName.get(key) ?? [];
      candidates = byName.filter((a) =>
        a.counties.split(",").map((s) => s.trim().toUpperCase()).includes(row.county_name.toUpperCase())
      );
    } else {
      const key = normalizeCountyAgencyName(assignedAreaName + " County Sheriff's Office");
      candidates = countyAgenciesByName.get(key) ?? [];
    }

    let matchedAgency = candidates.length === 1 ? candidates[0] : null;
    let isSheriffFallback = false;

    // A place with no direct match falls back to its own county's sheriff
    // — but only if the sheriff itself has real rates, and only if this
    // specific tract isn't opted out (see FALLBACK_EXCLUDED_GEOIDS).
    if (!matchedAgency && isPlace && !FALLBACK_EXCLUDED_GEOIDS.has(row.geoid)) {
      const sheriffKey = normalizeCountyAgencyName(row.county_name + " County Sheriff's Office");
      const sheriffCandidates = countyAgenciesByName.get(sheriffKey) ?? [];
      const sheriff = sheriffCandidates.length === 1 ? sheriffCandidates[0] : null;
      if (sheriff && sheriff.violent_rate_per_1000 !== null && sheriff.property_rate_per_1000 !== null) {
        matchedAgency = sheriff;
        isSheriffFallback = true;
      }
    }

    const matchStatus = matchedAgency ? "matched" : "not_available";
    if (matchedAgency) {
      if (isSheriffFallback) matchedSheriffFallback += 1;
      else matchedDirect += 1;
    } else {
      notAvailable += 1;
      if (isPlace) unmatchedPlaceNames.add(assignedAreaName);
    }

    await pool.query(UPSERT_SQL, [
      row.geoid,
      assignedAreaName,
      isPlace,
      matchedAgency?.ori ?? null,
      matchStatus,
      isSheriffFallback,
      SOURCE,
    ]);
  }

  const totalMatched = matchedDirect + matchedSheriffFallback;
  console.log(
    `\nMatched ${totalMatched.toLocaleString()} of ${dominantAreas.length.toLocaleString()} tracts to a confident FBI agency (${matchedDirect.toLocaleString()} direct, ${matchedSheriffFallback.toLocaleString()} via county-sheriff fallback; ${notAvailable.toLocaleString()} not available).`
  );

  const chicagoTracts = dominantAreas.filter((r) => r.place_name === "Chicago").length;
  const { rows: chicagoMatch } = await pool.query<{ match_status: string }>(
    `SELECT DISTINCT match_status FROM tract_agency_crosswalk WHERE assigned_area_name = 'Chicago'`
  );
  console.log(
    `\nChicago: ${chicagoTracts.toLocaleString()} tracts assigned to it; match status: ${chicagoMatch.map((r) => r.match_status).join(", ") || "(no Chicago tracts found)"}`
  );

  if (unmatchedPlaceNames.size > 0) {
    console.log(`\nUnmatched municipalities, ranked by the combined ACS population of the tracts assigned to them (not the place's own official population — a proxy for "how big"), so you can eyeball the larger ones:`);
    const { rows: rankedUnmatched } = await pool.query<{ assigned_area_name: string; population: string }>(
      `SELECT c.assigned_area_name, COALESCE(sum(d.total_population), 0) AS population
       FROM tract_agency_crosswalk c
       LEFT JOIN acs_demographics d ON d.geoid = c.geoid
       WHERE c.match_status = 'not_available' AND c.is_place = true
       GROUP BY c.assigned_area_name
       ORDER BY population DESC
       LIMIT 25`
    );
    for (const { assigned_area_name, population } of rankedUnmatched) {
      console.log(`  ${assigned_area_name}: ~${Number(population).toLocaleString()}`);
    }
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Tract-to-agency crosswalk loader failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
