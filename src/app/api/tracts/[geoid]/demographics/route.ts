import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface DemographicsRow {
  geoid: string;
  median_household_income: number | null;
  pct_owner_occupied: string | null;
  pct_vacant: string | null;
  total_population: number | null;
  pct_hispanic_latino: string | null;
  median_home_value: number | null;
  median_gross_rent: number | null;
  population_change: number | null;
  pct_population_change: string | null;
  population_change_vintage: string | null;
  acs_vintage: string;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/demographics">
) {
  const { geoid } = await ctx.params;

  const rows = await query<DemographicsRow>(
    `SELECT geoid, median_household_income, pct_owner_occupied, pct_vacant,
            total_population, pct_hispanic_latino, median_home_value, median_gross_rent,
            population_change, pct_population_change, population_change_vintage,
            acs_vintage, source
     FROM acs_demographics
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No demographics loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    medianHouseholdIncome: row.median_household_income,
    pctOwnerOccupied: row.pct_owner_occupied === null ? null : Number(row.pct_owner_occupied),
    pctVacant: row.pct_vacant === null ? null : Number(row.pct_vacant),
    totalPopulation: row.total_population,
    pctHispanicLatino:
      row.pct_hispanic_latino === null ? null : Number(row.pct_hispanic_latino),
    medianHomeValue: row.median_home_value,
    medianGrossRent: row.median_gross_rent,
    populationChange: row.population_change,
    pctPopulationChange:
      row.pct_population_change === null ? null : Number(row.pct_population_change),
    populationChangeVintage: row.population_change_vintage,
    acsVintage: row.acs_vintage,
    source: row.source,
  });
}
