# InvestMap CAP — Phase 2

A free, interactive map of U.S. Census tracts across the five-county Chicago
metro area (Cook, DuPage, Lake, McHenry, Will), backed by a real spatial
database. Click a tract to see its ID, county, and real ACS demographics
(median income, % owner-occupied, % vacant, population, % Hispanic/Latino),
each labeled with its source and year. A language toggle switches all text
between English and Spanish. No accounts, no AI — those come later.

## What's in this project

```
db/schema.sql                   The database schema (tracts + acs_demographics tables)
loaders/tracts.ts                Loads tract geometries into the database
loaders/acs-demographics.ts      Loads ACS 5-Year demographics into the database
scripts/db-check.ts              Verifies the app can reach the database
scripts/db-migrate.ts            Applies db/schema.sql
scripts/fetch-tract-data.mjs     Re-downloads & rebuilds tract boundaries from Census TIGERweb
src/lib/db.ts                    Shared, server-only Postgres connection
src/app/api/tracts/              API route: tract geometries, read from the database
src/app/api/tracts/[geoid]/demographics/  API route: one tract's demographics
src/app/                         The page and its layout (Next.js App Router)
src/components/MapView.tsx       The Mapbox map (loads tracts via /api/tracts)
src/components/TractPanel.tsx    The side panel (fetches demographics per tract)
src/components/LanguageToggle.tsx  The EN/ES switch button
src/i18n/                        English & Spanish text files + the toggle logic
src/lib/counties.ts              County FIPS code → county name lookup
public/data/il-tracts.geojson    Phase 1 static tract file — now only used as the
                                  source the tracts loader reads from, not served directly
```

**The "one table per layer" pattern:** `tracts` never changes. Every new data
layer (ACS demographics today; crime, permits, schools, etc. later) gets its
own table keyed by `geoid`, its own loader in `loaders/`, and its own API
route. To add a layer in a later phase: copy `loaders/acs-demographics.ts` and
`db/schema.sql`'s `acs_demographics` table as templates.

## 1. Get your credentials

You already have a Mapbox token from Phase 1. Two more are needed now:

**Supabase connection (server-only, never sent to the browser):**
1. In your Supabase project, click **Connect** (top of the page).
2. Choose **Transaction pooler** or **Session pooler** as the connection type — not
   "Direct connection." Direct connections are IPv6-only and won't resolve on
   most home networks.
3. Copy the **Host**, **Port**, and **User** shown there, plus your database password.
4. In `.env.local`, fill in:
   ```
   PGHOST=aws-0-your-region.pooler.supabase.com
   PGPORT=6543
   PGUSER=postgres.your_project_ref
   PGPASSWORD=your_actual_password
   PGDATABASE=postgres
   ```
   These are passed as separate fields (not one connection URL), so special
   characters in your password never need URL-encoding.
5. In the Supabase SQL editor, confirm PostGIS is enabled (Database > Extensions
   > search "postgis" > Enable). `npm run db:check` (below) also verifies this.

**Census API key (server-only, used only by the ACS loader):**
1. Get a free key at https://api.census.gov/data/key_signup.html.
2. In `.env.local`: `CENSUS_API_KEY=your_key_here`.

`.env.local` is gitignored — none of this is ever committed.

## 2. Install, connect, and load data

Run these once, in order:

```
npm install
npm run db:check      # confirms the app can reach your database + PostGIS
npm run db:migrate     # creates the tracts and acs_demographics tables
npm run load:tracts    # loads ~1,950 tract geometries
npm run load:acs       # loads ACS demographics for each tract
```

All four are safe to re-run any time (e.g. after a schema change, or to
refresh demographics with a newer ACS release) — they upsert by ID rather
than duplicating rows.

## 3. Run the app

```
npm run dev
```

Then open **http://localhost:3000**.

## What you should see

- The same dark-themed, pannable/zoomable map as Phase 1 — but now every tract
  boundary is being read live from your Supabase database through
  `/api/tracts`, not from a static file.
- Clicking a tract shows its **Tract ID** and **County**, plus a
  **Demographics** section with median household income, % owner-occupied, %
  vacant, total population, and % Hispanic/Latino — each pulled live from
  `/api/tracts/[geoid]/demographics`.
- A **Source** line under the numbers naming the Census Bureau and the exact
  ACS vintage (2020-2024 ACS 5-Year Estimates).
- A few tracts (very low-population areas like airports or industrial zones)
  may show "N/A" for one or more values — that's the Census Bureau's own data
  suppression, passed through honestly rather than invented.
- The English/Spanish toggle still switches every label, including the new
  demographic ones.

## Checklist

- [ ] `npm run db:check` connects successfully and prints a PostGIS version
- [ ] `npm run load:tracts` reports loading ~1,950 tracts
- [ ] `npm run load:acs` reports loading ~1,950 demographic records
- [ ] `npm run dev` starts and the map loads at localhost:3000
- [ ] The map still shows tracts across all five counties, panning/zooming still works
- [ ] Clicking a tract shows income / % owner-occupied / % vacant / population / % Hispanic-Latino, with a source and year line
- [ ] The language toggle switches both the tract details and demographics labels

## Keeping the database awake (heartbeat)

Supabase pauses free-tier projects after 7 days with no database activity.
A GitHub Actions workflow (`.github/workflows/keep-alive.yml`) runs a small,
real query (`SELECT count(*) FROM tracts`) against the database roughly
every 1-3 days, so the project never goes idle. It connects directly to
Postgres with the same `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`/`PGDATABASE`
credentials the app itself uses — not Supabase's REST API, which RLS
locks down and wouldn't count as real activity anyway.

**Setup:** in the GitHub repo, go to **Settings > Secrets and variables >
Actions** and add five repository secrets with those same five names and
the same values as your `.env.local`.

**To run it manually** (e.g. right after setting it up, to confirm it
works): go to the **Actions** tab on GitHub, click **Keep Supabase
database alive** in the left sidebar, click **Run workflow** (top right),
then **Run workflow** again in the dropdown. A successful run shows a
green checkmark and its log ends with a line like `Heartbeat OK at
2026-07-23T08:13:00Z: tracts table has 1950 rows.` If it fails, GitHub
emails the address on your GitHub account.

**Two things that can quietly break it:**
1. If you ever rotate your database password in Supabase, update the
   `PGPASSWORD` secret in GitHub too — the old one will make the workflow
   fail (and email you).
2. GitHub automatically disables scheduled workflows on repos with no
   commits for about 60 days. If this repo goes dormant that long, the
   heartbeat itself stops running silently — check the Actions tab if
   you're ever unsure it's still active.

## Data sources

- **Tract boundaries:** U.S. Census Bureau TIGERweb (`Census Tracts` layer,
  2025 vintage) — see `scripts/fetch-tract-data.mjs`.
- **Demographics:** U.S. Census Bureau ACS 5-Year Data Profile
  (`2020-2024 ACS 5-Year Estimates`, dataset year 2024 — the current release
  as of this build, confirmed against the Census Bureau's own dataset catalog
  before use). Variable codes (confirmed against the official 2024 ACS5 Data
  Profile variable list, not guessed):
  - `DP03_0062E` — Median household income (dollars)
  - `DP04_0046PE` — Percent owner-occupied (of occupied housing units)
  - `DP04_0003PE` — Percent vacant (of total housing units)
  - `DP05_0001E` — Total population
  - `DP05_0090PE` — Percent Hispanic or Latino (of any race)

  See `loaders/acs-demographics.ts` for the full pipeline. Missing values are
  stored as `null` and shown as "N/A" — never invented.
