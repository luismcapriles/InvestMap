import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { CHICAGO_OVERLAY_MAX_POINTS } from "@/lib/chicagoOverlays";

export const dynamic = "force-dynamic";

interface CrimePointRow {
  id: string;
  occurred_at: string;
  primary_type: string | null;
  description: string | null;
  location_description: string | null;
  arrest: boolean | null;
  geometry: string;
}

/**
 * Returns Chicago crime points inside the requested viewport only — never
 * the full table. VISUAL OVERLAY ONLY: this route (and the table behind
 * it) is never read by any tract-scoring code.
 *
 * Query params: minLng, minLat, maxLng, maxLat (the current map bounds).
 * Row count is hard-capped at CHICAGO_OVERLAY_MAX_POINTS regardless of bbox
 * size, as a server-side safety net independent of the client's own zoom
 * gate (see src/lib/chicagoOverlays.ts).
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // Number(null) is 0, not NaN — a MISSING param would otherwise silently
  // become a valid-looking 0 instead of failing validation, so check
  // presence before converting.
  const toNumber = (name: string) => {
    const raw = searchParams.get(name);
    return raw === null ? NaN : Number(raw);
  };
  const minLng = toNumber("minLng");
  const minLat = toNumber("minLat");
  const maxLng = toNumber("maxLng");
  const maxLat = toNumber("maxLat");

  if ([minLng, minLat, maxLng, maxLat].some((n) => !Number.isFinite(n))) {
    return NextResponse.json(
      { error: "minLng, minLat, maxLng, and maxLat query params are required and must be numbers." },
      { status: 400 }
    );
  }

  const rows = await query<CrimePointRow>(
    `SELECT id, occurred_at, primary_type, description, location_description, arrest,
            ST_AsGeoJSON(geom) AS geometry
     FROM chicago_crimes
     WHERE geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)
     LIMIT $5`,
    [minLng, minLat, maxLng, maxLat, CHICAGO_OVERLAY_MAX_POINTS]
  );

  const featureCollection = {
    type: "FeatureCollection" as const,
    features: rows.map((row) => ({
      type: "Feature" as const,
      geometry: JSON.parse(row.geometry),
      properties: {
        id: row.id,
        occurredAt: row.occurred_at,
        primaryType: row.primary_type,
        description: row.description,
        locationDescription: row.location_description,
        arrest: row.arrest,
      },
    })),
  };

  return NextResponse.json(featureCollection);
}
