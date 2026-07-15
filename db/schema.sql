-- InvestMap CAP schema. Safe to re-run: every statement is idempotent.

-- SECURITY: every table in the public schema must have Row-Level Security
-- (RLS) enabled, with NO policies defined. This app never talks to
-- Postgres through Supabase's PostgREST/anon-key REST API — every read and
-- write goes through the direct table-owning Postgres connection
-- (src/lib/db.ts, PGHOST/PGUSER/PGPASSWORD), which bypasses RLS entirely
-- (table owners always bypass RLS unless FORCE ROW LEVEL SECURITY is set,
-- which this project deliberately does not use). So enabling RLS with zero
-- policies means: our app keeps working completely unchanged, while
-- PostgREST/anon-key access — which Supabase auto-exposes for every public
-- table by default — is denied outright.
--
-- Any NEW table added to this file needs its own
-- `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` line right after its
-- CREATE TABLE (see the pattern below on every table). As a safety net, the
-- catch-all block at the very end of this file also re-applies RLS to
-- every table in the public schema on each re-run of `npm run db:migrate`,
-- so a forgotten line here is not a silent gap.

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

ALTER TABLE tracts ENABLE ROW LEVEL SECURITY;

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

ALTER TABLE acs_demographics ENABLE ROW LEVEL SECURITY;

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

ALTER TABLE opportunity_zones ENABLE ROW LEVEL SECURITY;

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

ALTER TABLE rail_stations ENABLE ROW LEVEL SECURITY;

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

ALTER TABLE rail_access ENABLE ROW LEVEL SECURITY;

-- Layer 4: OpenStreetMap-derived places, starting with grocery stores
-- (shop=supermarket, shop=grocery). Same "point layer + nearest distance"
-- pattern as rail: grocery_stores is the reference layer, grocery_access is
-- the per-tract result computed by the same computeNearestPointLayer()
-- helper. OSM is community-maintained, so coverage varies by area — always
-- show the source, never invent a store or a distance.
CREATE TABLE IF NOT EXISTS grocery_stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  shop_type TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE grocery_stores ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS grocery_stores_geom_idx ON grocery_stores USING GIST (geom);

CREATE TABLE IF NOT EXISTS grocery_access (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  nearest_store_id TEXT REFERENCES grocery_stores(id),
  nearest_store_distance_miles NUMERIC,
  stores_within_1mi INTEGER,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE grocery_access ENABLE ROW LEVEL SECURITY;

-- Layer 4b: hospitals (amenity=hospital). Hospitals are sparse, so their
-- per-tract "nearby count" uses a 5-mile radius instead of grocery/rail's 1
-- mile — everything else follows the identical pattern.
CREATE TABLE IF NOT EXISTS hospitals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE hospitals ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS hospitals_geom_idx ON hospitals USING GIST (geom);

CREATE TABLE IF NOT EXISTS hospital_access (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  nearest_hospital_id TEXT REFERENCES hospitals(id),
  nearest_hospital_distance_miles NUMERIC,
  hospitals_within_5mi INTEGER,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE hospital_access ENABLE ROW LEVEL SECURITY;

-- Layer 4c: parks (leisure=park). Parks are areas in OSM, not points — we
-- store the centroid Overpass reports for each park's way/relation (its
-- bounding-box center, a practical stand-in for a true polygon centroid),
-- and measure distance/count from that point exactly like every other
-- "nearest place" layer.
CREATE TABLE IF NOT EXISTS parks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE parks ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS parks_geom_idx ON parks USING GIST (geom);

CREATE TABLE IF NOT EXISTS park_access (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  nearest_park_id TEXT REFERENCES parks(id),
  nearest_park_distance_miles NUMERIC,
  parks_within_1mi INTEGER,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE park_access ENABLE ROW LEVEL SECURITY;

-- Layer 5: FEMA flood hazard zones (raw polygons from the National Flood
-- Hazard Layer). Unlike every layer above, this one is used as a POLYGON
-- OVERLAY, not a nearest-point reference — Part 2 computes what share of
-- each tract's area intersects an SFHA (Special Flood Hazard Area, the
-- high-risk 1%-annual-chance floodplain) polygon here. is_sfha comes
-- directly from FEMA's own SFHA_TF field rather than us re-deriving it
-- from the zone code, since FEMA's classification is authoritative.
--
-- One row per polygon PART, not per FEMA record: FEMA's own GFID (which it
-- calls a stable global ID) is NOT unique per row as delivered — a single
-- record (typically a low-risk Zone X area, defined as "everywhere not in
-- a more specific zone") can be split by the service into many thousands
-- of separate ring/part features that all repeat the same GFID. Storing
-- each part as its own row (id is a synthetic per-part key; gfid keeps
-- FEMA's original identifier for reference/provenance) avoids needing to
-- merge tens of thousands of parts into one impractically large geometry,
-- and Part 2's spatial queries handle many small rows just as correctly
-- via ST_Union/ST_Intersection as one combined row would.
CREATE TABLE IF NOT EXISTS flood_zones (
  id TEXT PRIMARY KEY,
  gfid TEXT NOT NULL,
  fld_zone TEXT NOT NULL,
  zone_subtype TEXT,
  is_sfha BOOLEAN NOT NULL,
  dfirm_id TEXT,
  geom GEOMETRY(MultiPolygon, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE flood_zones ENABLE ROW LEVEL SECURITY;

-- Adds gfid to a database that already ran an earlier version of this table
-- (CREATE TABLE IF NOT EXISTS is a no-op there). Nullable here since ALTER
-- TABLE can't retroactively enforce NOT NULL on a table with existing rows;
-- the loader always populates it on every insert.
ALTER TABLE flood_zones ADD COLUMN IF NOT EXISTS gfid TEXT;

CREATE INDEX IF NOT EXISTS flood_zones_gfid_idx ON flood_zones (gfid);

CREATE INDEX IF NOT EXISTS flood_zones_is_sfha_idx ON flood_zones (is_sfha);

CREATE INDEX IF NOT EXISTS flood_zones_geom_idx ON flood_zones USING GIST (geom);

-- Layer 5b: per-tract flood risk, keyed by GEOID — computed from flood_zones
-- (Layer 5) via polygon overlay (share of tract area inside an SFHA), not a
-- nearest-point measurement like the layers above.
--
-- is_high_risk is a THREE-state flag, not a boolean: FEMA has not mapped
-- every square foot of these counties. Where a tract isn't (almost) fully
-- covered by a flood_zones polygon of some kind, computing a percentage
-- would silently treat the unmapped remainder as "no risk" — instead both
-- columns are left representing 'not_determined'. pct_area_sfha is NULL
-- exactly when is_high_risk = 'not_determined'.
CREATE TABLE IF NOT EXISTS flood_risk (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  pct_area_sfha NUMERIC,
  is_high_risk TEXT NOT NULL CHECK (is_high_risk IN ('yes', 'no', 'not_determined')),
  source TEXT NOT NULL,
  retrieved_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE flood_risk ENABLE ROW LEVEL SECURITY;

-- Layer 6: ISBE-rated public schools (point layer), same "point layer +
-- nearest distance" shape as rail/grocery/hospital/park above, except the
-- point itself also carries the rating. level is restricted to the three
-- this project's nearest-school lookup cares about — schools ISBE classifies
-- as "Special School" (or anything else) are left out of this table entirely
-- rather than forced into one of the three.
--
-- summative_designation is nullable: ISBE does not rate every school (e.g.
-- some very new or very small schools). A missing rating is stored as NULL
-- ("not rated"), never guessed. A school missing a geocoded location is not
-- in this table at all (dropped from the spatial layer, per the loader's
-- Part 1 report) rather than placed at a fabricated point.
CREATE TABLE IF NOT EXISTS schools (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('elementary', 'middle', 'high')),
  summative_designation TEXT CHECK (
    summative_designation IS NULL OR summative_designation IN
    ('Exemplary', 'Commendable', 'Targeted', 'Comprehensive', 'Intensive')
  ),
  school_year TEXT NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS schools_geom_idx ON schools USING GIST (geom);

CREATE INDEX IF NOT EXISTS schools_level_idx ON schools (level);

-- Layer 6b: per-tract nearest elementary/middle/high school, keyed by
-- GEOID. Three nearest-point results from the SAME schools table (split by
-- level), computed via three calls to the shared computeNearestPointLayer()
-- helper — each call only touches its own pair of columns below.
CREATE TABLE IF NOT EXISTS school_access (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  nearest_elementary_id TEXT REFERENCES schools(id),
  nearest_elementary_distance_miles NUMERIC,
  nearest_middle_id TEXT REFERENCES schools(id),
  nearest_middle_distance_miles NUMERIC,
  nearest_high_id TEXT REFERENCES schools(id),
  nearest_high_distance_miles NUMERIC,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE school_access ENABLE ROW LEVEL SECURITY;

-- Layer 7: Zillow ZIP-level home value & rent indexes (ZHVI/ZORI). Stored
-- per ZIP, never per tract — Zillow only publishes these at ZIP
-- resolution, and Part 2 maps each tract to its dominant ZIP separately
-- (tract_zip_crosswalk below) rather than duplicating the ZIP figures onto
-- every tract row here. Latest month plus values from 12 and 60 months
-- prior are stored so Part 2 can compute appreciation without re-fetching.
-- A ZIP missing from a Zillow file (insufficient listings/coverage) simply
-- has NULL columns here — never fabricated or zeroed.
CREATE TABLE IF NOT EXISTS zip_metrics (
  zip TEXT PRIMARY KEY,
  state TEXT,
  home_value_latest NUMERIC,
  home_value_12mo_ago NUMERIC,
  home_value_60mo_ago NUMERIC,
  rent_latest NUMERIC,
  rent_12mo_ago NUMERIC,
  rent_60mo_ago NUMERIC,
  data_month TEXT NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE zip_metrics ENABLE ROW LEVEL SECURITY;

-- Layer 7b: each tract's DOMINANT ZIP, keyed by GEOID — the ZIP with the
-- largest share of THAT TRACT's own residential addresses (not the ZIP's),
-- from HUD's official USPS ZIP-to-Census-Tract crosswalk (the "tract-zip"
-- direction, type 6 — res_ratio there is defined relative to the tract).
-- A tract with no crosswalk row at all (e.g. entirely non-residential) has
-- no row here — never guessed at.
CREATE TABLE IF NOT EXISTS tract_zip_crosswalk (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  zip TEXT NOT NULL,
  residential_ratio NUMERIC NOT NULL,
  crosswalk_vintage TEXT NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tract_zip_crosswalk ENABLE ROW LEVEL SECURITY;

-- Layer 7c: per-tract computed market metrics (Part 2), keyed by GEOID —
-- derived from tract_zip_crosswalk + zip_metrics, not stored redundantly
-- per-ZIP. Every figure is NULL unless every value it depends on is itself
-- real (see loaders/market-metrics.ts) — never a fabricated number. A tract
-- absent from tract_zip_crosswalk (no dominant ZIP) has no row here either.
CREATE TABLE IF NOT EXISTS market_metrics (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  zip TEXT,
  home_value NUMERIC,
  pct_appreciation_1yr NUMERIC,
  pct_appreciation_5yr NUMERIC,
  rent NUMERIC,
  rent_yield_pct NUMERIC,
  data_month TEXT,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE market_metrics ENABLE ROW LEVEL SECURITY;

-- Layer 8: FBI agency-level crime data (Part 1a) — one row per Illinois
-- law enforcement agency whose county overlaps our five counties, for the
-- auto-detected latest year with a complete 12 months of statewide
-- reporting. Includes every agency type FBI reports (city, county,
-- university, other) for transparency, even though only 'City' and
-- 'County' types are ever used as crosswalk match candidates (Part 1c) — a
-- university or park-district agency doesn't police a whole municipality.
-- violent_count/property_count/population_covered, and therefore the
-- rates, are NULL if the agency's year of monthly data was incomplete —
-- never summed from partial months as if it were a full year.
CREATE TABLE IF NOT EXISTS fbi_agencies (
  ori TEXT PRIMARY KEY,
  agency_name TEXT NOT NULL,
  agency_type TEXT NOT NULL,
  counties TEXT NOT NULL,
  population_covered INTEGER,
  violent_count INTEGER,
  property_count INTEGER,
  violent_rate_per_1000 NUMERIC,
  property_rate_per_1000 NUMERIC,
  year INTEGER NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE fbi_agencies ENABLE ROW LEVEL SECURITY;

-- Layer 8b: TIGER incorporated place boundaries (Part 1a, spatial reference
-- layer) — the "which municipality is this tract mostly in" input for the
-- crosswalk below. Loaded for the whole state (not just our five counties)
-- since a border tract's dominant place could technically sit just outside
-- them, though in practice every one of our tracts' dominant place is
-- local.
CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  geom GEOMETRY(MultiPolygon, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE places ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS places_geom_idx ON places USING GIST (geom);

-- Layer 8c: per-tract dominant place (or county fallback) and matched FBI
-- agency (Part 1b) — the crosswalk step. is_place distinguishes "matched an
-- incorporated place" from "fell back to the county" (unincorporated
-- area) — assigned_area_name holds whichever name was actually used for
-- the FBI name-match attempt. match_status is 'not_available' whenever the
-- name match wasn't confident (zero or multiple plausible FBI agencies, or
-- the matched agency's own data was incomplete for the year) — matched_ori
-- is NULL in that case, never a guessed agency.
--
-- is_sheriff_fallback: true when a PLACE had no matching agency of its own
-- (e.g. a small village with no police department) and the tract was
-- instead matched to that tract's own COUNTY sheriff, since many small
-- Illinois villages are actually policed by the county — a real,
-- identifiable agency's rate, more honest than leaving it blank. Only
-- applied where the sheriff itself has real rates; the panel must label
-- these "(approximate)" since the sheriff is standing in for the village's
-- own (nonexistent) department, not the village's real number.
CREATE TABLE IF NOT EXISTS tract_agency_crosswalk (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  assigned_area_name TEXT NOT NULL,
  is_place BOOLEAN NOT NULL,
  matched_ori TEXT REFERENCES fbi_agencies(ori),
  match_status TEXT NOT NULL CHECK (match_status IN ('matched', 'not_available')),
  is_sheriff_fallback BOOLEAN NOT NULL DEFAULT false,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tract_agency_crosswalk ENABLE ROW LEVEL SECURITY;

-- Adds is_sheriff_fallback to a database that already ran an earlier
-- version of this table (CREATE TABLE IF NOT EXISTS is a no-op there).
ALTER TABLE tract_agency_crosswalk ADD COLUMN IF NOT EXISTS is_sheriff_fallback BOOLEAN NOT NULL DEFAULT false;

-- Layer 8d: per-tract computed crime rates (Part 2), keyed by GEOID —
-- derived from tract_agency_crosswalk + fbi_agencies, not stored
-- redundantly per-agency. Only tracts with match_status = 'matched' get a
-- row here — a tract with none simply has no row, same "absence means not
-- loaded" convention as every other computed layer in this project.
-- is_sheriff_fallback is carried over from the crosswalk so the panel can
-- label a sheriff standing in for a village's own (nonexistent) department
-- as "(approximate)" — translatable, so it's built client-side from this
-- flag rather than baked into agency_name as English text.
--
-- crime_index / crime_risk_band: the combined, metro-relative Crime Risk
-- score shown as the panel's headline (see src/lib/crimeRisk.ts for the
-- weighting and band-cutoff constants — Phase 4 reuses the same score as
-- one Investment Grade input). Both are NULL whenever either the violent
-- or property rate is missing — a tract is never banded on partial data.
CREATE TABLE IF NOT EXISTS crime_rates (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  agency_name TEXT,
  is_sheriff_fallback BOOLEAN NOT NULL DEFAULT false,
  violent_rate_per_1000 NUMERIC,
  property_rate_per_1000 NUMERIC,
  crime_index NUMERIC,
  crime_risk_band TEXT CHECK (crime_risk_band IS NULL OR crime_risk_band IN ('low', 'moderate', 'high', 'very_high')),
  year INTEGER,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE crime_rates ENABLE ROW LEVEL SECURITY;

-- Adds columns to a database that already ran an earlier version of this
-- table (CREATE TABLE IF NOT EXISTS is a no-op there).
ALTER TABLE crime_rates ADD COLUMN IF NOT EXISTS is_sheriff_fallback BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE crime_rates ADD COLUMN IF NOT EXISTS crime_index NUMERIC;
ALTER TABLE crime_rates ADD COLUMN IF NOT EXISTS crime_risk_band TEXT;

-- Phase 3h: Chicago-only VISUAL overlays (crime heatmap, permits,
-- violations — see src/lib/chicagoOverlays.ts for the shared window/zoom
-- constants). These are rendered straight from their own tables onto the
-- map and are NEVER joined to tracts, NEVER read by any tract API route,
-- and NEVER feed the Investment Grade or any other tract score.
--
-- Each loader TRUNCATEs and fully reloads its table on every run, since the
-- pull window (last N months) slides forward each time — there's no
-- incremental append, so a stale out-of-window row can never linger.
--
-- chicago_overlay_loads: one row per overlay layer, recording what the most
-- recent loader run actually pulled — shown to the maintainer (not the map
-- UI) as a record of the pull date and window, per Phase 3h's requirement
-- to record rather than silently re-pull.
CREATE TABLE IF NOT EXISTS chicago_overlay_loads (
  layer_id TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  row_count INTEGER NOT NULL,
  source TEXT NOT NULL,
  pulled_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chicago_overlay_loads ENABLE ROW LEVEL SECURITY;

-- Layer 9a: Chicago reported crimes ("Crimes - 2001 to Present"), last N
-- months only. id is the Socrata dataset's own row id (stable across runs).
CREATE TABLE IF NOT EXISTS chicago_crimes (
  id TEXT PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL,
  primary_type TEXT,
  description TEXT,
  location_description TEXT,
  arrest BOOLEAN,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chicago_crimes ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS chicago_crimes_geom_idx ON chicago_crimes USING GIST (geom);

-- Layer 9b: Chicago building permits ("Building Permits"), last N months
-- only, by issue_date.
CREATE TABLE IF NOT EXISTS chicago_permits (
  id TEXT PRIMARY KEY,
  permit_number TEXT,
  permit_type TEXT,
  work_description TEXT,
  issued_at TIMESTAMPTZ NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chicago_permits ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS chicago_permits_geom_idx ON chicago_permits USING GIST (geom);

-- Layer 9c: Chicago building/code violations ("Building Violations"), last
-- N months only, by violation_date.
CREATE TABLE IF NOT EXISTS chicago_violations (
  id TEXT PRIMARY KEY,
  violation_code TEXT,
  violation_description TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chicago_violations ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS chicago_violations_geom_idx ON chicago_violations USING GIST (geom);

-- Phase 4a: Investment Grade engine, keyed by GEOID. Part 1 stores only
-- the *_score columns below — each metric's 0-100 percentile-rank score,
-- oriented so 100 is always the best tract for that metric (see
-- src/lib/investmentGrade.ts for the metric list, each one's direction,
-- and the weights/band cutoffs Part 2 uses to combine them). A NULL score
-- means the tract lacked that metric's underlying data — never imputed.
-- Part 2 adds grade_score/letter_grade/completeness_pct via ALTER TABLE,
-- this project's usual phased-rollout pattern (see crime_rates for the
-- same pattern with crime_index/crime_risk_band).
-- grade_score / letter_grade / completeness_pct (Part 2): the composite
-- grade — a weighted average of whichever *_score columns a tract has,
-- with missing metrics' weights dropped and the rest rescaled to sum to
-- 100 (see INVESTMENT_GRADE_DEFAULT_WEIGHTS in src/lib/investmentGrade.ts).
-- completeness_pct is the share of total intended weight that was actually
-- available; below INVESTMENT_GRADE_MIN_COMPLETENESS, grade_score and
-- letter_grade stay NULL ("insufficient data") rather than averaging just
-- one or two metrics. letter_grade is a QUANTILE band over graded tracts'
-- own grade_score distribution (INVESTMENT_GRADE_BAND_CUTOFFS) — relative
-- to the metro, not an absolute score threshold.
CREATE TABLE IF NOT EXISTS investment_grade (
  geoid TEXT PRIMARY KEY REFERENCES tracts(geoid),
  crime_score NUMERIC,
  appreciation_score NUMERIC,
  income_score NUMERIC,
  transit_score NUMERIC,
  owner_occupancy_score NUMERIC,
  schools_score NUMERIC,
  population_growth_score NUMERIC,
  vacancy_score NUMERIC,
  rent_yield_score NUMERIC,
  grade_score NUMERIC,
  letter_grade TEXT CHECK (letter_grade IS NULL OR letter_grade IN ('A+', 'A', 'B', 'C', 'D')),
  completeness_pct NUMERIC,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE investment_grade ENABLE ROW LEVEL SECURITY;

-- Adds columns to a database that already ran the Part 1 version of this
-- table (CREATE TABLE IF NOT EXISTS is a no-op there).
ALTER TABLE investment_grade ADD COLUMN IF NOT EXISTS grade_score NUMERIC;
ALTER TABLE investment_grade ADD COLUMN IF NOT EXISTS letter_grade TEXT;
ALTER TABLE investment_grade ADD COLUMN IF NOT EXISTS completeness_pct NUMERIC;

-- Catch-all safety net: ensures RLS is enabled (still with no policies) on
-- every table in the public schema, including any added above without its
-- own ALTER TABLE ... ENABLE ROW LEVEL SECURITY line. Re-running this file
-- (npm run db:migrate) after adding a new CREATE TABLE is enough to close
-- it off from PostgREST/anon-key access too — enabling RLS on an
-- already-enabled table is a harmless no-op, so this is safe on every run.
DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.tablename);
  END LOOP;
END $$;
