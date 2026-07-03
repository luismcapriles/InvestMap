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
  /** Column in targetTable storing the count of points within radiusMiles. */
  countColumn: string;
  radiusMiles: number;
  source: string;
}

/**
 * For every tract, computes the distance in miles from its centroid to the
 * nearest point in `pointsTable`, and how many points fall within
 * `radiusMiles` of that centroid. Upserts into `targetTable`, keyed by
 * GEOID. Table/column names here are always fixed strings from our own
 * code (never user input), so building the query with them is safe;
 * values (radius, source) go through parameterized placeholders.
 *
 * This is the reusable "point layer + nearest distance" pattern: every
 * future spatial layer (nearby hospitals, grocery stores, schools, etc.)
 * calls this the same way, pointing at its own points table and its own
 * per-tract results table.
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
    source,
  } = options;
  const radiusMeters = radiusMiles * METERS_PER_MILE;

  const result = await pool.query(
    `
    INSERT INTO ${targetTable} (geoid, ${nearestIdColumn}, ${distanceColumn}, ${countColumn}, source)
    SELECT
      t.geoid,
      nearest.id,
      nearest.distance_miles,
      (
        SELECT count(*)
        FROM ${pointsTable} p
        WHERE ST_DWithin(p.geom::geography, ST_Centroid(t.geom)::geography, $1)
      ) AS point_count,
      $2
    FROM tracts t
    CROSS JOIN LATERAL (
      SELECT p.id, ST_Distance(p.geom::geography, ST_Centroid(t.geom)::geography) / $3 AS distance_miles
      FROM ${pointsTable} p
      ORDER BY p.geom::geography <-> ST_Centroid(t.geom)::geography
      LIMIT 1
    ) AS nearest
    ON CONFLICT (geoid) DO UPDATE SET
      ${nearestIdColumn} = EXCLUDED.${nearestIdColumn},
      ${distanceColumn} = EXCLUDED.${distanceColumn},
      ${countColumn} = EXCLUDED.${countColumn},
      source = EXCLUDED.source,
      updated_at = now();
    `,
    [radiusMeters, source, METERS_PER_MILE]
  );

  return result.rowCount ?? 0;
}
