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
}

export async function GET() {
  const rows = await query<TractRow>(
    `SELECT geoid, state_fips, county_fips, county_name, tract_code,
            ST_AsGeoJSON(geom) AS geometry
     FROM tracts`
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
      },
    })),
  };

  return NextResponse.json(featureCollection);
}
