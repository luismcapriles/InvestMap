import type { LngLatBoundsLike } from "mapbox-gl";

/**
 * Shared config + thin client for Mapbox's Search Box API (Phase 4c) —
 * confirmed live with the project's existing public Mapbox token (the
 * same NEXT_PUBLIC_MAPBOX_TOKEN MapView.tsx already uses for the map
 * itself; no new key needed, since it's already a public/browser-safe
 * token). Search Box API, not the classic Geocoding API, per Mapbox's own
 * guidance: it's purpose-built for interactive type-ahead search (a
 * lightweight /suggest call per keystroke, then one /retrieve call for
 * full coordinates only once the user picks a result), billed per
 * completed search session rather than per keystroke.
 */

/** Bounding box covering Cook, DuPage, Lake, McHenry, and Will counties —
 * the same box MapView.tsx uses to fit the initial map view. Passed to
 * Search Box API's `bbox` param to RESTRICT suggestions to the metro, so
 * a bare ZIP or neighborhood name resolves here rather than a same-named
 * place elsewhere in the country (confirmed live: searching "Springfield"
 * with this bbox correctly excludes Illinois's own state capital, which
 * sits outside these five counties). */
export const CHICAGO_METRO_BOUNDS: LngLatBoundsLike = [
  [-88.71, 41.11],
  [-87.52, 42.49],
];

const CHICAGO_METRO_BBOX_PARAM = "-88.71,41.11,-87.52,42.49";

/** Feature types worth surfacing for "address, ZIP code, neighborhood, or
 * city" search — deliberately excludes Mapbox's POI/business categories,
 * which would otherwise clutter results with restaurants, shops, etc. */
const SEARCH_TYPES = "address,street,postcode,neighborhood,locality,place";

export const SEARCH_DEBOUNCE_MS = 200;
export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_SUGGESTION_LIMIT = 6;

const SEARCH_BOX_BASE_URL = "https://api.mapbox.com/search/searchbox/v1";

export interface SearchSuggestion {
  mapboxId: string;
  name: string;
  placeFormatted: string;
  featureType: string;
}

export interface SearchResultLocation {
  longitude: number;
  latitude: number;
  name: string;
  placeFormatted: string;
}

interface RawSuggestion {
  mapbox_id: string;
  name: string;
  place_formatted?: string;
  feature_type: string;
}

/** Suggestions for the current query text — call on every debounced
 * keystroke. `sessionToken` must be the SAME value across every
 * suggest/retrieve call within one search (Mapbox's session-billing unit)
 * and a freshly generated one for the next search. */
export async function fetchSearchSuggestions(
  query: string,
  sessionToken: string,
  accessToken: string
): Promise<SearchSuggestion[]> {
  const params = new URLSearchParams({
    q: query,
    session_token: sessionToken,
    access_token: accessToken,
    bbox: CHICAGO_METRO_BBOX_PARAM,
    types: SEARCH_TYPES,
    limit: String(SEARCH_SUGGESTION_LIMIT),
    language: "en",
  });
  const res = await fetch(`${SEARCH_BOX_BASE_URL}/suggest?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Mapbox Search Box suggest failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { suggestions?: RawSuggestion[] };
  return (data.suggestions ?? []).map((s) => ({
    mapboxId: s.mapbox_id,
    name: s.name,
    placeFormatted: s.place_formatted ?? "",
    featureType: s.feature_type,
  }));
}

/** Full coordinates for a suggestion the user picked — call once,
 * immediately after suggest, with the SAME sessionToken. */
export async function retrieveSearchResult(
  mapboxId: string,
  sessionToken: string,
  accessToken: string
): Promise<SearchResultLocation | null> {
  const params = new URLSearchParams({ session_token: sessionToken, access_token: accessToken });
  const res = await fetch(`${SEARCH_BOX_BASE_URL}/retrieve/${mapboxId}?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Mapbox Search Box retrieve failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const feature = data.features?.[0];
  if (!feature) return null;
  const [longitude, latitude] = feature.geometry.coordinates as [number, number];
  return {
    longitude,
    latitude,
    name: feature.properties?.name ?? "",
    placeFormatted: feature.properties?.place_formatted ?? "",
  };
}
