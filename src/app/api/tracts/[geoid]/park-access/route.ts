import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface ParkAccessRow {
  geoid: string;
  nearest_park_distance_miles: string | null;
  parks_within_1mi: number | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/park-access">
) {
  const { geoid } = await ctx.params;

  const rows = await query<ParkAccessRow>(
    `SELECT geoid, nearest_park_distance_miles, parks_within_1mi, source
     FROM park_access
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No park access data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    nearestParkDistanceMiles:
      row.nearest_park_distance_miles === null ? null : Number(row.nearest_park_distance_miles),
    parksWithin1Mile: row.parks_within_1mi,
    source: row.source,
  });
}
