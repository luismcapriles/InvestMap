import type { Pool } from "pg";

const METERS_PER_MILE = 1609.344;

interface NearestPointLayerOptions {
  pool: Pool;
  /** Table of point geometries to measure against, e.g. "rail_stations". */
  pointsTable: string;
  /** Per-tract table to upsert results into, e.g. "rail_access". */
  targetTable: string;
  /** Column in targetTable storing the nearest point's id (nullable FK). */
  nearestIdColumn: string;
  /** Column in targetTable storing the distance in miles. */
  distanceColumn: string;
  /** Column in targetTable storing the count of points within radiusMiles.
   * Omit together with radiusMiles when a layer only needs the nearest
   * point (e.g. schools, keyed by level) and not a "count nearby" metric. */
  countColumn?: string;
  radiusMiles?: number;
  /** Raw SQL WHERE-clause fragment ANDed into every query against
   * pointsTable (e.g. "level = 'elementary'"), so one shared points table
   * can be split into several nearest-point results (one call per level).
   * Always a fixed string from our own code, never user input. */
  pointsFilter?: string;
  source: string;
}

/**
 * For every tract, computes the distance in miles from its centroid to the
 * nearest point in `pointsTable` (optionally restricted by `pointsFilter`),
 * and — if `radiusMiles`/`countColumn` are given — how many points fall
 * within that radius of the centroid. Upserts into `targetTable`, keyed by
 * GEOID. Table/column names here are always fixed strings from our own
 * code (never user input), so building the query with them is safe;
 * values (radius, source) go through parameterized placeholders.
 *
 * This is the reusable "point layer + nearest distance" pattern: every
 * spatial layer (rail, grocery, hospitals, parks, schools) calls this the
 * same way, pointing at its own points table and its own per-tract results
 * table. A layer needing several nearest-point results from ONE shared
 * points table (e.g. nearest elementary/middle/high school) calls this once
 * per pointsFilter, all against the same targetTable — each call's
 * ON CONFLICT only touches its own nearestIdColumn/distanceColumn/
 * countColumn, so repeated calls fill in one tract's row column-by-column
 * instead of overwriting each other.
 */
export async function computeNearestPointLayer(options: NearestPointLayerOptions): Promise<number> {
  const {
    pool,
    pointsTable,
    targetTable,
    nearestIdColumn,
    distanceColumn,
    countColumn,
    radiusMiles,
    pointsFilter,
    source,
  } = options;
  const whereClause = pointsFilter ? `WHERE ${pointsFilter}` : "";
  const hasCount = countColumn !== undefined && radiusMiles !== undefined;
  const radiusMeters = radiusMiles !== undefined ? radiusMiles * METERS_PER_MILE : null;

  const countInsertColumn = hasCount ? `, ${countColumn}` : "";
  const countSelectExpr = hasCount
    ? `,
      (
        SELECT count(*)
        FROM ${pointsTable} p
        WHERE ST_DWithin(p.geom::geography, ST_Centroid(t.geom)::geography, params.radius_meters) ${pointsFilter ? `AND ${pointsFilter}` : ""}
      ) AS point_count`
    : "";
  const countUpdateClause = hasCount ? `${countColumn} = EXCLUDED.${countColumn},` : "";

  const result = await pool.query(
    `
    WITH params AS (SELECT $1::double precision AS radius_meters)
    INSERT INTO ${targetTable} (geoid, ${nearestIdColumn}, ${distanceColumn}${countInsertColumn}, source)
    SELECT
      t.geoid,
      nearest.id,
      nearest.distance_miles${countSelectExpr},
      $2
    FROM tracts t
    CROSS JOIN params
    CROSS JOIN LATERAL (
      SELECT p.id, ST_Distance(p.geom::geography, ST_Centroid(t.geom)::geography) / $3 AS distance_miles
      FROM ${pointsTable} p
      ${whereClause}
      ORDER BY p.geom::geography <-> ST_Centroid(t.geom)::geography
      LIMIT 1
    ) AS nearest
    ON CONFLICT (geoid) DO UPDATE SET
      ${nearestIdColumn} = EXCLUDED.${nearestIdColumn},
      ${distanceColumn} = EXCLUDED.${distanceColumn},
      ${countUpdateClause}
      source = EXCLUDED.source,
      updated_at = now();
    `,
    [radiusMeters, source, METERS_PER_MILE]
  );

  return result.rowCount ?? 0;
}
