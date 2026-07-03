import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface OpportunityZoneRow {
  geoid: string;
  status: "yes" | "no" | "uncertain";
  matched_2010_tract_geoid: string | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/opportunity-zone">
) {
  const { geoid } = await ctx.params;

  const rows = await query<OpportunityZoneRow>(
    `SELECT geoid, status, matched_2010_tract_geoid, source
     FROM opportunity_zones
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No Opportunity Zone data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    status: row.status,
    matched2010TractGeoid: row.matched_2010_tract_geoid,
    source: row.source,
  });
}
