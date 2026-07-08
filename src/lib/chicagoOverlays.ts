/**
 * Shared config for Phase 3h Chicago-only visual overlays (crime heatmap,
 * building permits, code violations). Named constants here, not magic
 * numbers scattered across the loaders/API routes/map code, so the pull
 * window, zoom gate, and fetch throttling can each be tuned in one place.
 *
 * These overlays are VISUAL ONLY — every value here governs how much is
 * downloaded/displayed, never anything that feeds the Investment Grade or
 * any tract score.
 */

/** How many months back each loader pulls from the City of Chicago Data
 * Portal. Deliberately short — these source datasets go back to 2001+, and
 * downloading the full history would blow past Supabase's free-tier
 * storage. Each loader TRUNCATEs and reloads its table every run, so this
 * window slides forward each time rather than accumulating. */
export const CHICAGO_OVERLAY_WINDOW_MONTHS = 12;

/** Minimum Mapbox zoom level before the map requests overlay points at all.
 * Below this, the layer shows a "zoom in" hint instead of fetching — city
 * zoom is roughly 10-11, individual blocks become legible around 15-16, so
 * 14 lands at "neighborhood level." */
export const CHICAGO_OVERLAY_MIN_ZOOM = 14;

/** Delay (ms) after the map stops moving before requesting new overlay
 * points, so panning/zooming doesn't fire a request per frame. */
export const CHICAGO_OVERLAY_FETCH_DEBOUNCE_MS = 400;

/** Hard cap on points returned per viewport request, enforced server-side
 * regardless of the client — a safety limit against a huge bbox slipping
 * through, not a display-density tuning knob. */
export const CHICAGO_OVERLAY_MAX_POINTS = 5000;
