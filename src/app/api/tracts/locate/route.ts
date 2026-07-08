import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface LocateRow {
  geoid: string;
  tract_code: string;
  county_name: string;
}

/**
 * Point-in-tract lookup (Phase 4c Part 2) — which tract, if any, contains
 * a given lng/lat. Used after a search-bar selection to open that tract's
 * panel, the same way clicking it on the map would. PostGIS ST_Contains
 * against the real tract polygons (not a client-side approximation tied
 * to whatever happens to be rendered on screen at the time), using the
 * existing tracts_geom_idx GIST index.
 *
 * A point outside all five counties' tracts is a normal, expected
 * outcome, not an error — returns 404 so the caller can show its own
 * "outside the coverage area" message rather than a fabricated tract.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // Number(null) is 0, not NaN — a MISSING param would otherwise silently
  // become a valid-looking (0, 0) instead of failing validation, so check
  // presence before converting.
  const lngParam = searchParams.get("lng");
  const latParam = searchParams.get("lat");
  const lng = lngParam === null ? NaN : Number(lngParam);
  const lat = latParam === null ? NaN : Number(latParam);

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return NextResponse.json(
      { error: "lng and lat query params are required and must be numbers." },
      { status: 400 }
    );
  }

  const rows = await query<LocateRow>(
    `SELECT geoid, tract_code, county_name
     FROM tracts
     WHERE ST_Contains(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))
     LIMIT 1`,
    [lng, lat]
  );

  if (rows.length === 0) {
    return NextResponse.json({ error: "No tract contains this location." }, { status: 404 });
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    tractCode: row.tract_code,
    countyName: row.county_name,
  });
}
