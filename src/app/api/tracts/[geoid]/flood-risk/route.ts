import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface FloodRiskRow {
  geoid: string;
  pct_area_sfha: string | null;
  is_high_risk: "yes" | "no" | "not_determined";
  source: string;
  retrieved_at: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/flood-risk">
) {
  const { geoid } = await ctx.params;

  const rows = await query<FloodRiskRow>(
    `SELECT geoid, pct_area_sfha, is_high_risk, source, retrieved_at
     FROM flood_risk
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No flood risk data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    pctAreaSfha: row.pct_area_sfha === null ? null : Number(row.pct_area_sfha),
    isHighRisk: row.is_high_risk,
    source: row.source,
    retrievedAt: row.retrieved_at,
  });
}
