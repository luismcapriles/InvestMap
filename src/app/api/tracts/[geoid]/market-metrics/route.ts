import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface MarketMetricsRow {
  geoid: string;
  zip: string | null;
  home_value: string | null;
  pct_appreciation_1yr: string | null;
  pct_appreciation_5yr: string | null;
  rent: string | null;
  rent_yield_pct: string | null;
  data_month: string | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/market-metrics">
) {
  const { geoid } = await ctx.params;

  const rows = await query<MarketMetricsRow>(
    `SELECT geoid, zip, home_value, pct_appreciation_1yr, pct_appreciation_5yr,
            rent, rent_yield_pct, data_month, source
     FROM market_metrics
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No market metrics loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  const toNumber = (value: string | null) => (value === null ? null : Number(value));
  return NextResponse.json({
    geoid: row.geoid,
    zip: row.zip,
    homeValue: toNumber(row.home_value),
    pctAppreciation1yr: toNumber(row.pct_appreciation_1yr),
    pctAppreciation5yr: toNumber(row.pct_appreciation_5yr),
    rent: toNumber(row.rent),
    rentYieldPct: toNumber(row.rent_yield_pct),
    dataMonth: row.data_month,
    source: row.source,
  });
}
