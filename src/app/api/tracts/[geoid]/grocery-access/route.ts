import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface GroceryAccessRow {
  geoid: string;
  nearest_store_distance_miles: string | null;
  stores_within_1mi: number | null;
  source: string;
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/grocery-access">
) {
  const { geoid } = await ctx.params;

  const rows = await query<GroceryAccessRow>(
    `SELECT geoid, nearest_store_distance_miles, stores_within_1mi, source
     FROM grocery_access
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No grocery access data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  return NextResponse.json({
    geoid: row.geoid,
    nearestStoreDistanceMiles:
      row.nearest_store_distance_miles === null ? null : Number(row.nearest_store_distance_miles),
    storesWithin1Mile: row.stores_within_1mi,
    source: row.source,
  });
}
