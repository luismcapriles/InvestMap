import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface HospitalAccessRow {
  geoid: string;
  nearest_hospital_distance_miles: string | null;
  hospitals_within_5mi: number | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/hospital-access">
) {
  const { geoid } = await ctx.params;

  const rows = await query<HospitalAccessRow>(
    `SELECT geoid, nearest_hospital_distance_miles, hospitals_within_5mi, source
     FROM hospital_access
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No hospital access data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    nearestHospitalDistanceMiles:
      row.nearest_hospital_distance_miles === null ? null : Number(row.nearest_hospital_distance_miles),
    hospitalsWithin5Miles: row.hospitals_within_5mi,
    source: row.source,
  });
}
