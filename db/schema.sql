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
  median_home_value INTEGER,
  median_gross_rent INTEGER,
  -- Population change vs. the preceding NON-OVERLAPPING ACS 5-year vintage
  -- (e.g. current 2020-2024 vs. prior 2015-2019), per Census Bureau guidance
  -- against comparing overlapping 5-year periods. population_change_vintage
  -- records which prior period was actually used, or is null if that period
  -- wasn't available for this tract (e.g. redrawn tract boundaries).
  population_change INTEGER,
  pct_population_change NUMERIC,
  population_change_vintage TEXT,
  acs_vintage TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'U.S. Census Bureau, American Community Survey 5-Year Estimates',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Adds the Phase 3a columns above to a database that already ran the Phase 2
-- version of this file (CREATE TABLE IF NOT EXISTS is a no-op there).
ALTER TABLE acs_demographics ADD COLUMN IF NOT EXISTS median_home_value INTEGER;
ALTER TABLE acs_demographics ADD COLUMN IF NOT EXISTS median_gross_rent INTEGER;
ALTER TABLE acs_demographics ADD COLUMN IF NOT EXISTS population_change INTEGER;
ALTER TABLE acs_demographics ADD COLUMN IF NOT EXISTS pct_population_change NUMERIC;
ALTER TABLE acs_demographics ADD COLUMN IF NOT EXISTS population_change_vintage TEXT;
