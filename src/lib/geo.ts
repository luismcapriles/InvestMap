import type { Pool } from "pg";

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

const MILES_PER_DEGREE_LAT = 69.0;

/** Expands a bounding box outward by bufferMiles in every direction — used
 * so tracts near a county's edge still get correct nearest-place distances
 * to places just outside it. */
export function bufferBoundingBox(bbox: BoundingBox, bufferMiles: number): BoundingBox {
  const latBuffer = bufferMiles / MILES_PER_DEGREE_LAT;
  const avgLat = (bbox.minLat + bbox.maxLat) / 2;
  const milesPerDegreeLon = MILES_PER_DEGREE_LAT * Math.cos((avgLat * Math.PI) / 180);
  const lonBuffer = bufferMiles / milesPerDegreeLon;
  return {
    minLat: bbox.minLat - latBuffer,
    maxLat: bbox.maxLat + latBuffer,
    minLon: bbox.minLon - lonBuffer,
    maxLon: bbox.maxLon + lonBuffer,
  };
}

export interface CountyBoundingBox extends BoundingBox {
  countyFips: string;
  countyName: string;
}

interface CountyBoundingBoxRow {
  county_fips: string;
  county_name: string;
  min_lat: string;
  max_lat: string;
  min_lon: string;
  max_lon: string;
}

/** Reads each county's actual tract extent from our own data, so OSM
 * queries are chunked to real, current coverage rather than a hardcoded box. */
export async function fetchCountyBoundingBoxes(pool: Pool): Promise<CountyBoundingBox[]> {
  const result = await pool.query<CountyBoundingBoxRow>(`
    SELECT county_fips, county_name,
      ST_YMin(ST_Extent(geom)) AS min_lat, ST_YMax(ST_Extent(geom)) AS max_lat,
      ST_XMin(ST_Extent(geom)) AS min_lon, ST_XMax(ST_Extent(geom)) AS max_lon
    FROM tracts
    GROUP BY county_fips, county_name
    ORDER BY county_name;
  `);
  return result.rows.map((row) => ({
    countyFips: row.county_fips,
    countyName: row.county_name,
    minLat: Number(row.min_lat),
    maxLat: Number(row.max_lat),
    minLon: Number(row.min_lon),
    maxLon: Number(row.max_lon),
  }));
}
