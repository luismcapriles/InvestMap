import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface CrimeRatesRow {
  geoid: string;
  agency_name: string | null;
  is_sheriff_fallback: boolean;
  violent_rate_per_1000: string | null;
  property_rate_per_1000: string | null;
  crime_index: string | null;
  crime_risk_band: string | null;
  year: number | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/crime-rates">
) {
  const { geoid } = await ctx.params;

  const rows = await query<CrimeRatesRow>(
    `SELECT geoid, agency_name, is_sheriff_fallback, violent_rate_per_1000, property_rate_per_1000,
            crime_index, crime_risk_band, year, source
     FROM crime_rates
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No crime rate data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  const toNumber = (value: string | null) => (value === null ? null : Number(value));
  return NextResponse.json({
    geoid: row.geoid,
    agencyName: row.agency_name,
    isSheriffFallback: row.is_sheriff_fallback,
    violentRatePer1000: toNumber(row.violent_rate_per_1000),
    propertyRatePer1000: toNumber(row.property_rate_per_1000),
    crimeIndex: toNumber(row.crime_index),
    crimeRiskBand: row.crime_risk_band,
    year: row.year,
    source: row.source,
  });
}
