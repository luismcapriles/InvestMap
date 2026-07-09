import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import type { CrimeRiskBand, TractReportBundle } from "@/lib/tractData";

export const dynamic = "force-dynamic";

interface TractRow {
  geoid: string;
  tract_code: string;
  county_name: string;
}

const toNumber = (value: string | null) => (value === null ? null : Number(value));

/**
 * Phase 5 report data bundle — everything the report needs for one tract
 * in a single request, EXCEPT the Investment Grade itself (that's
 * weight-dependent and already computed client-side from the live
 * weights/preset the user has active, see src/lib/investmentGrade.ts; the
 * report UI merges it in). Runs the same queries as each individual
 * per-tract route (src/app/api/tracts/[geoid]/*), just together — one
 * layer missing data for this tract doesn't fail the whole bundle, it's
 * just null in that field, same "absence means not loaded" convention as
 * everywhere else in this project.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/report">
) {
  const { geoid } = await ctx.params;

  const [
    tractRows,
    crosswalkRows,
    demographicsRows,
    opportunityZoneRows,
    railAccessRows,
    stationsInTractRows,
    groceryAccessRows,
    hospitalAccessRows,
    parkAccessRows,
    floodRiskRows,
    schoolAccessRows,
    marketMetricsRows,
    crimeRatesRows,
  ] = await Promise.all([
    query<TractRow>(`SELECT geoid, tract_code, county_name FROM tracts WHERE geoid = $1`, [geoid]),
    query<{ assigned_area_name: string; is_place: boolean }>(
      `SELECT assigned_area_name, is_place FROM tract_agency_crosswalk WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT median_household_income, pct_owner_occupied, pct_vacant, total_population,
              pct_hispanic_latino, median_home_value, median_gross_rent, population_change,
              pct_population_change, population_change_vintage, acs_vintage, source
       FROM acs_demographics WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT status, matched_2010_tract_geoid, vintage, source, source_kind, coverage_date
       FROM opportunity_zones WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT ra.nearest_station_distance_miles, ra.stations_within_1mi,
              rs.name AS nearest_station_name, rs.agency AS nearest_station_agency, ra.source
       FROM rail_access ra
       LEFT JOIN rail_stations rs ON rs.id = ra.nearest_station_id
       WHERE ra.geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT rs.id, rs.name, rs.agency
       FROM rail_stations rs
       JOIN tracts t ON t.geoid = $1
       WHERE ST_Contains(t.geom, rs.geom)
       ORDER BY rs.name`,
      [geoid]
    ),
    query(
      `SELECT nearest_store_distance_miles, stores_within_1mi, source
       FROM grocery_access WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT nearest_hospital_distance_miles, hospitals_within_5mi, source
       FROM hospital_access WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT nearest_park_distance_miles, parks_within_1mi, source
       FROM park_access WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT pct_area_sfha, is_high_risk, source, retrieved_at
       FROM flood_risk WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT se.name AS elem_name, se.summative_designation AS elem_designation, sa.nearest_elementary_distance_miles AS elem_distance_miles,
              sm.name AS mid_name, sm.summative_designation AS mid_designation, sa.nearest_middle_distance_miles AS mid_distance_miles,
              sh.name AS high_name, sh.summative_designation AS high_designation, sa.nearest_high_distance_miles AS high_distance_miles,
              sa.source, COALESCE(se.school_year, sm.school_year, sh.school_year) AS school_year
       FROM school_access sa
       LEFT JOIN schools se ON se.id = sa.nearest_elementary_id
       LEFT JOIN schools sm ON sm.id = sa.nearest_middle_id
       LEFT JOIN schools sh ON sh.id = sa.nearest_high_id
       WHERE sa.geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT zip, home_value, pct_appreciation_1yr, pct_appreciation_5yr, rent, rent_yield_pct, data_month, source
       FROM market_metrics WHERE geoid = $1`,
      [geoid]
    ),
    query(
      `SELECT agency_name, is_sheriff_fallback, violent_rate_per_1000, property_rate_per_1000,
              crime_index, crime_risk_band, year, source
       FROM crime_rates WHERE geoid = $1`,
      [geoid]
    ),
  ]);

  if (tractRows.length === 0) {
    return NextResponse.json({ error: "No tract found for this GEOID." }, { status: 404 });
  }
  const tract = tractRows[0] as TractRow;

  const crosswalk = crosswalkRows[0] as { assigned_area_name: string; is_place: boolean } | undefined;
  const municipalityName = crosswalk?.is_place ? crosswalk.assigned_area_name : null;

  const d = demographicsRows[0] as Record<string, unknown> | undefined;
  const oz = opportunityZoneRows[0] as Record<string, unknown> | undefined;
  const ra = railAccessRows[0] as Record<string, unknown> | undefined;
  const ga = groceryAccessRows[0] as Record<string, unknown> | undefined;
  const ha = hospitalAccessRows[0] as Record<string, unknown> | undefined;
  const pa = parkAccessRows[0] as Record<string, unknown> | undefined;
  const fr = floodRiskRows[0] as Record<string, unknown> | undefined;
  const sa = schoolAccessRows[0] as Record<string, unknown> | undefined;
  const mm = marketMetricsRows[0] as Record<string, unknown> | undefined;
  const cr = crimeRatesRows[0] as Record<string, unknown> | undefined;

  const bundle: TractReportBundle = {
    geoid: tract.geoid,
    tractCode: tract.tract_code,
    countyName: tract.county_name,
    municipalityName,
    demographics: d
      ? {
          geoid,
          medianHouseholdIncome: d.median_household_income as number | null,
          pctOwnerOccupied: toNumber(d.pct_owner_occupied as string | null),
          pctVacant: toNumber(d.pct_vacant as string | null),
          totalPopulation: d.total_population as number | null,
          pctHispanicLatino: toNumber(d.pct_hispanic_latino as string | null),
          medianHomeValue: d.median_home_value as number | null,
          medianGrossRent: d.median_gross_rent as number | null,
          populationChange: d.population_change as number | null,
          pctPopulationChange: toNumber(d.pct_population_change as string | null),
          populationChangeVintage: d.population_change_vintage as string | null,
          acsVintage: d.acs_vintage as string,
          source: d.source as string,
        }
      : null,
    opportunityZone: oz
      ? {
          geoid,
          status: oz.status as "yes" | "no" | "uncertain",
          matched2010TractGeoid: oz.matched_2010_tract_geoid as string | null,
          vintage: oz.vintage as string | null,
          source: oz.source as string,
          sourceKind: oz.source_kind as string | null,
          coverageDate: oz.coverage_date as string | null,
        }
      : null,
    railAccess: ra
      ? {
          geoid,
          nearestStationDistanceMiles: toNumber(ra.nearest_station_distance_miles as string | null),
          stationsWithin1Mile: ra.stations_within_1mi as number | null,
          nearestStationName: ra.nearest_station_name as string | null,
          nearestStationAgency: ra.nearest_station_agency as string | null,
          stationsInTract: stationsInTractRows as { id: string; name: string; agency: string }[],
          source: ra.source as string,
        }
      : null,
    groceryAccess: ga
      ? {
          geoid,
          nearestStoreDistanceMiles: toNumber(ga.nearest_store_distance_miles as string | null),
          storesWithin1Mile: ga.stores_within_1mi as number | null,
          source: ga.source as string,
        }
      : null,
    hospitalAccess: ha
      ? {
          geoid,
          nearestHospitalDistanceMiles: toNumber(ha.nearest_hospital_distance_miles as string | null),
          hospitalsWithin5Miles: ha.hospitals_within_5mi as number | null,
          source: ha.source as string,
        }
      : null,
    parkAccess: pa
      ? {
          geoid,
          nearestParkDistanceMiles: toNumber(pa.nearest_park_distance_miles as string | null),
          parksWithin1Mile: pa.parks_within_1mi as number | null,
          source: pa.source as string,
        }
      : null,
    floodRisk: fr
      ? {
          geoid,
          pctAreaSfha: toNumber(fr.pct_area_sfha as string | null),
          isHighRisk: fr.is_high_risk as "yes" | "no" | "not_determined",
          source: fr.source as string,
          retrievedAt: fr.retrieved_at as string,
        }
      : null,
    schoolAccess: sa
      ? {
          geoid,
          elementary: {
            name: sa.elem_name as string | null,
            designation: sa.elem_designation as string | null,
            distanceMiles: toNumber(sa.elem_distance_miles as string | null),
          },
          middle: {
            name: sa.mid_name as string | null,
            designation: sa.mid_designation as string | null,
            distanceMiles: toNumber(sa.mid_distance_miles as string | null),
          },
          high: {
            name: sa.high_name as string | null,
            designation: sa.high_designation as string | null,
            distanceMiles: toNumber(sa.high_distance_miles as string | null),
          },
          source: sa.source as string,
          schoolYear: sa.school_year as string | null,
        }
      : null,
    marketMetrics: mm
      ? {
          geoid,
          zip: mm.zip as string | null,
          homeValue: toNumber(mm.home_value as string | null),
          pctAppreciation1yr: toNumber(mm.pct_appreciation_1yr as string | null),
          pctAppreciation5yr: toNumber(mm.pct_appreciation_5yr as string | null),
          rent: toNumber(mm.rent as string | null),
          rentYieldPct: toNumber(mm.rent_yield_pct as string | null),
          dataMonth: mm.data_month as string | null,
          source: mm.source as string,
        }
      : null,
    crimeRates: cr
      ? {
          geoid,
          agencyName: cr.agency_name as string | null,
          isSheriffFallback: cr.is_sheriff_fallback as boolean,
          violentRatePer1000: toNumber(cr.violent_rate_per_1000 as string | null),
          propertyRatePer1000: toNumber(cr.property_rate_per_1000 as string | null),
          crimeIndex: toNumber(cr.crime_index as string | null),
          crimeRiskBand: cr.crime_risk_band as CrimeRiskBand | null,
          year: cr.year as number | null,
          source: cr.source as string,
        }
      : null,
  };

  return NextResponse.json(bundle);
}
