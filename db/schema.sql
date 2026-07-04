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

-- Layer 2: Opportunity Zone designation, one row per tract, keyed by GEOID.
-- The official designation list is defined on 2010 tract boundaries; ours are
-- 2020 boundaries. 'status' is 'yes'/'no' only where a 2020 tract maps
-- cleanly to a single 2010 tract (see loaders/opportunity-zones.ts for the
-- exact rule); otherwise it's 'uncertain' rather than a guess.
CREATE TABLE IF NOT EXISTS opportunity_zones (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  status TEXT NOT NULL CHECK (status IN ('yes', 'no', 'uncertain')),
  matched_2010_tract_geoid TEXT,
  -- vintage/source below are plain-English sentences, kept for anyone
  -- querying the database directly. The app itself displays translated
  -- text built from source_kind + coverage_date (see the panel component
  -- and src/i18n) so the UI actually changes with the language toggle.
  vintage TEXT,
  source TEXT NOT NULL,
  -- 'hud' (primary) or 'cdfiFallback' — which source this run actually used;
  -- keys into panel.opportunityZoneSourceKind in en.json/es.json.
  source_kind TEXT,
  -- Coverage date as reported by the source (e.g. "12/2019"). Not
  -- translated (it's a date, not prose) — interpolated into
  -- panel.opportunityZoneVintageText.
  coverage_date TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE opportunity_zones ADD COLUMN IF NOT EXISTS vintage TEXT;
ALTER TABLE opportunity_zones ADD COLUMN IF NOT EXISTS source_kind TEXT;
ALTER TABLE opportunity_zones ADD COLUMN IF NOT EXISTS coverage_date TEXT;

-- Layer 3: rail station point locations (CTA 'L' + Metra). Not tract-keyed —
-- this is the reference layer that "nearest X" spatial metrics measure
-- against (see src/lib/spatial.ts). All rail stations are loaded regardless
-- of county, since a tract's nearest station may sit just outside our five
-- counties.
CREATE TABLE IF NOT EXISTS rail_stations (
  id TEXT PRIMARY KEY,
  agency TEXT NOT NULL,
  name TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rail_stations_geom_idx ON rail_stations USING GIST (geom);

-- Layer 3b: per-tract rail access, keyed by GEOID. Distance/count are
-- measured from each tract's centroid via the reusable
-- computeNearestPointLayer() helper — the same helper (and this same table
-- shape) applies to later "nearest X" layers like hospitals or grocery.
CREATE TABLE IF NOT EXISTS rail_access (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  nearest_station_id TEXT REFERENCES rail_stations(id),
  nearest_station_distance_miles NUMERIC,
  stations_within_1mi INTEGER,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
