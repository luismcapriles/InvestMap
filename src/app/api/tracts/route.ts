import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface TractRow {
  geoid: string;
  state_fips: string;
  county_fips: string;
  county_name: string;
  tract_code: string;
  geometry: string;
  letter_grade: string | null;
}

export async function GET() {
  const rows = await query<TractRow>(
    `SELECT t.geoid, t.state_fips, t.county_fips, t.county_name, t.tract_code,
            ST_AsGeoJSON(t.geom) AS geometry, ig.letter_grade
     FROM tracts t
     LEFT JOIN investment_grade ig ON ig.geoid = t.geoid`
  );

  const featureCollection = {
    type: "FeatureCollection" as const,
    features: rows.map((row) => ({
      type: "Feature" as const,
      geometry: JSON.parse(row.geometry),
      properties: {
        GEOID: row.geoid,
        STATE: row.state_fips,
        COUNTY: row.county_fips,
        TRACT: row.tract_code,
        COUNTY_NAME: row.county_name,
        GRADE: row.letter_grade,
      },
    })),
  };

  return NextResponse.json(featureCollection);
}
