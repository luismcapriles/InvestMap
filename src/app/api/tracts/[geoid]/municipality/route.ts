import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface CrosswalkRow {
  assigned_area_name: string;
  is_place: boolean;
}

/**
 * Surfaces the tract's dominant municipality (Phase 3g's
 * tract_agency_crosswalk, already computed — no new table or loader here).
 * municipalityName is null for tracts that fell back to their county (no
 * dominant incorporated place — an unincorporated area), same convention
 * as src/lib/report.ts's municipalityName field on the report bundle.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/municipality">
) {
  const { geoid } = await ctx.params;

  const rows = await query<CrosswalkRow>(
    `SELECT assigned_area_name, is_place FROM tract_agency_crosswalk WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No municipality data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid,
    municipalityName: row.is_place ? row.assigned_area_name : null,
  });
}
