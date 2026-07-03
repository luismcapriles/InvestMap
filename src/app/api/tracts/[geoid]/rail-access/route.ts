import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface RailAccessRow {
  geoid: string;
  nearest_station_distance_miles: string | null;
  stations_within_1mi: number | null;
  nearest_station_name: string | null;
  nearest_station_agency: string | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/rail-access">
) {
  const { geoid } = await ctx.params;

  const rows = await query<RailAccessRow>(
    `SELECT ra.geoid, ra.nearest_station_distance_miles, ra.stations_within_1mi,
            rs.name AS nearest_station_name, rs.agency AS nearest_station_agency,
            ra.source
     FROM rail_access ra
     LEFT JOIN rail_stations rs ON rs.id = ra.nearest_station_id
     WHERE ra.geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No rail access data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    nearestStationDistanceMiles:
      row.nearest_station_distance_miles === null ? null : Number(row.nearest_station_distance_miles),
    stationsWithin1Mile: row.stations_within_1mi,
    nearestStationName: row.nearest_station_name,
    nearestStationAgency: row.nearest_station_agency,
    source: row.source,
  });
}
