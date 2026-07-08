import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { CHICAGO_OVERLAY_MAX_POINTS } from "@/lib/chicagoOverlays";

export const dynamic = "force-dynamic";

interface PermitPointRow {
  id: string;
  permit_number: string | null;
  permit_type: string | null;
  work_description: string | null;
  issued_at: string;
  geometry: string;
}

/**
 * Returns Chicago building permit points inside the requested viewport
 * only — never the full table. VISUAL OVERLAY ONLY, same as
 * /api/chicago/crimes (see that route for the shared bbox/limit pattern).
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

  const rows = await query<PermitPointRow>(
    `SELECT id, permit_number, permit_type, work_description, issued_at,
            ST_AsGeoJSON(geom) AS geometry
     FROM chicago_permits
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
        permitNumber: row.permit_number,
        permitType: row.permit_type,
        workDescription: row.work_description,
        issuedAt: row.issued_at,
      },
    })),
  };

  return NextResponse.json(featureCollection);
}
