-- InvestMap CAP schema. Safe to re-run: every statement is idempotent.

CREATE EXTENSION IF NOT EXISTS postgis;

-- One row per Census tract. Every future data layer joins to this by GEOID.
CREATE TABLE IF NOT EXISTS tracts (
  geoid TEXT PRIMARY KEY,
  state_fips TEXT NOT NULL,
  county_fips TEXT NOT NULL,
  county_name TEXT NOT NULL,
  tract_code TEXT NOT NULL,
  geom GEOMETRY(MultiPolygon, 4326) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tracts_geom_idx ON tracts USING GIST (geom);

-- Layer 1: ACS 5-year demographics, one row per tract, keyed by GEOID.
-- Later layers (e.g. crime, permits, schools) follow this same shape:
-- their own table, primary key GEOID, foreign key to tracts, own vintage/source columns.
CREATE TABLE IF NOT EXISTS acs_demographics (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  median_household_income INTEGER,
  pct_owner_occupied NUMERIC,
  pct_vacant NUMERIC,
  total_population INTEGER,
  pct_hispanic_latino NUMERIC,
  acs_vintage TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'U.S. Census Bureau, American Community Survey 5-Year Estimates',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
