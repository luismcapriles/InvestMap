import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface SchoolAccessRow {
  geoid: string;
  elem_name: string | null;
  elem_designation: string | null;
  elem_distance_miles: string | null;
  mid_name: string | null;
  mid_designation: string | null;
  mid_distance_miles: string | null;
  high_name: string | null;
  high_designation: string | null;
  high_distance_miles: string | null;
  source: string;
  school_year: string | null;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/school-access">
) {
  const { geoid } = await ctx.params;

  const rows = await query<SchoolAccessRow>(
    `SELECT sa.geoid,
            se.name AS elem_name, se.summative_designation AS elem_designation, sa.nearest_elementary_distance_miles AS elem_distance_miles,
            sm.name AS mid_name, sm.summative_designation AS mid_designation, sa.nearest_middle_distance_miles AS mid_distance_miles,
            sh.name AS high_name, sh.summative_designation AS high_designation, sa.nearest_high_distance_miles AS high_distance_miles,
            sa.source,
            COALESCE(se.school_year, sm.school_year, sh.school_year) AS school_year
     FROM school_access sa
     LEFT JOIN schools se ON se.id = sa.nearest_elementary_id
     LEFT JOIN schools sm ON sm.id = sa.nearest_middle_id
     LEFT JOIN schools sh ON sh.id = sa.nearest_high_id
     WHERE sa.geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No school access data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    elementary: {
      name: row.elem_name,
      designation: row.elem_designation,
      distanceMiles: row.elem_distance_miles === null ? null : Number(row.elem_distance_miles),
    },
    middle: {
      name: row.mid_name,
      designation: row.mid_designation,
      distanceMiles: row.mid_distance_miles === null ? null : Number(row.mid_distance_miles),
    },
    high: {
      name: row.high_name,
      designation: row.high_designation,
      distanceMiles: row.high_distance_miles === null ? null : Number(row.high_distance_miles),
    },
    source: row.source,
    schoolYear: row.school_year,
  });
}
