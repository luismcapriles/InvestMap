"use client";

import { useCallback, useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { IL_COUNTY_NAMES } from "@/lib/counties";
import { CHICAGO_OVERLAYS } from "@/lib/chicagoOverlayLayers";
import {
  createChicagoOverlayController,
  type ChicagoOverlayController,
  type ChicagoOverlayStatus,
} from "@/lib/chicagoOverlayController";
import { CHICAGO_OVERLAY_FETCH_DEBOUNCE_MS } from "@/lib/chicagoOverlays";
import { useLanguage } from "@/i18n/LanguageProvider";
import {
  INVESTMENT_GRADE_BAND_COLORS,
  INVESTMENT_GRADE_INSUFFICIENT_COLOR,
  INVESTMENT_GRADE_RECOLOR_DEBOUNCE_MS,
  type InvestmentGradeBand,
} from "@/lib/investmentGrade";
import { CHICAGO_METRO_BOUNDS } from "@/lib/mapboxSearch";

/** A location picked from the search bar (Phase 4c) — `id` is a fresh
 * value (not derived from the coordinates) on every search selection, so
 * picking the exact same suggestion twice in a row still re-triggers the
 * fly-to/marker effect below (React state change detection wouldn't fire
 * on identical lng/lat alone). */
export interface SearchedLocation {
  id: string;
  longitude: number;
  latitude: number;
}

export interface SelectedTract {
  geoid: string;
  tractCode: string;
  countyName: string;
}

/** A tract found to contain a search-bar result (Phase 4c Part 2), or
 * null if that location fell outside every tract (out of coverage). `id`
 * mirrors the triggering SearchedLocation's id for the same re-trigger-on-
 * repeat-selection reason documented there. */
export interface LocatedTract {
  id: string;
  geoid: string;
}

interface MapViewProps {
  onSelectTract: (tract: SelectedTract | null) => void;
  /** Which Chicago overlays (by id, see chicagoOverlayLayers.ts) are
   * currently switched on in the layer-toggle panel. */
  overlayEnabled: Record<string, boolean>;
  /** Reports each overlay's live status (zoomed out too far, loading,
   * point count) back up so the toggle panel can show a "zoom in" hint. */
  onOverlayStatusChange: (id: string, status: ChicagoOverlayStatus) => void;
  /** Whether tracts are colored by their Investment Grade (the headline
   * layer, on by default) or shown in the plain flat color from before
   * Phase 4a. */
  investmentGradeEnabled: boolean;
  /** Every tract's CURRENT letter grade under whatever weights are active
   * right now (Phase 4b) — null/absent means "insufficient data" (gray).
   * Recomputed live in page.tsx as the weight sliders move; MapView just
   * repaints feature-state from whatever this is on each change, debounced
   * so a fast drag doesn't repaint ~1,900 features every frame. Before
   * this is populated (the bulk scores fetch hasn't resolved yet), the map
   * shows the server's default-weight GRADE from /api/tracts instead. */
  gradeByGeoid: Record<string, InvestmentGradeBand | null> | null;
  /** The most recently picked search-bar result (Phase 4c Part 1), or
   * null — flies the map there and drops a marker. */
  searchedLocation: SearchedLocation | null;
  /** Which tract (if any) contains the current searchedLocation (Phase 4c
   * Part 2, looked up server-side by page.tsx) — selects/highlights it the
   * exact same way a direct click does. Null searchedLocation-with-no-
   * tract (out of coverage) is handled entirely in page.tsx/TractPanel;
   * MapView only ever selects a REAL tract here, never fabricates one. */
  locatedTract: LocatedTract | null;
}

const TRACT_SOURCE_ID = "il-tracts";
const TRACT_FILL_LAYER_ID = "il-tracts-fill";
const TRACT_LINE_LAYER_ID = "il-tracts-line";

/** Never zooms OUT to show a search result — only in, if the map happens
 * to be more zoomed out than this. Close enough to see individual blocks
 * without being jarring for an address that's already on screen. */
const SEARCH_FLY_TO_MIN_ZOOM = 15;

/** Investment Grade fill color, built from the shared A+-D palette in
 * src/lib/investmentGrade.ts. Reads the "grade" FEATURE STATE (not a
 * GeoJSON property) so it can be repainted per tract without re-fetching
 * or re-setting the whole source — see applyGrade()/the debounced effect
 * below. When off, tracts fall back to the flat color used before Phase
 * 4a. Selection is shown via the line layer's highlight (see
 * TRACT_LINE_LAYER_ID below) rather than swapping the fill to blue — with
 * real grade data in the fill, hiding it behind a "selected" color would
 * bury the one thing you clicked the tract to see.
 */
function fillColorExpression(investmentGradeEnabled: boolean): mapboxgl.DataDrivenPropertyValueSpecification<string> {
  if (!investmentGradeEnabled) {
    return ["case", ["boolean", ["feature-state", "selected"], false], "#38bdf8", "#1e3a5f"];
  }
  return [
    "match",
    ["feature-state", "grade"],
    "A+", INVESTMENT_GRADE_BAND_COLORS["A+"],
    "A", INVESTMENT_GRADE_BAND_COLORS.A,
    "B", INVESTMENT_GRADE_BAND_COLORS.B,
    "C", INVESTMENT_GRADE_BAND_COLORS.C,
    "D", INVESTMENT_GRADE_BAND_COLORS.D,
    INVESTMENT_GRADE_INSUFFICIENT_COLOR,
  ];
}

function fillOpacityExpression(investmentGradeEnabled: boolean): mapboxgl.DataDrivenPropertyValueSpecification<number> {
  return investmentGradeEnabled
    ? ["case", ["boolean", ["feature-state", "selected"], false], 0.85, 0.65]
    : ["case", ["boolean", ["feature-state", "selected"], false], 0.55, 0.25];
}

export default function MapView({
  onSelectTract,
  overlayEnabled,
  onOverlayStatusChange,
  investmentGradeEnabled,
  gradeByGeoid,
  searchedLocation,
  locatedTract,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const selectedIdRef = useRef<number | string | null>(null);
  const overlayControllersRef = useRef<Record<string, ChicagoOverlayController>>({});
  const mapLoadedRef = useRef(false);
  const searchMarkerRef = useRef<mapboxgl.Marker | null>(null);
  // Maps GEOID -> the numeric feature id Mapbox auto-assigned (generateId)
  // in source-array order, so grade repaints can target one tract via
  // setFeatureState without a full source reload.
  const geoidToFeatureIdRef = useRef<Map<string, number>>(new Map());
  // The full tracts FeatureCollection, kept around (not just its
  // geoid->id mapping) so the search-selection effect below can look up a
  // located tract's TRACT/COUNTY_NAME properties without a second fetch.
  const tractsDataRef = useRef<GeoJSON.FeatureCollection | null>(null);

  // Selects a tract exactly the way clicking it does: swaps the
  // "selected" feature-state and calls onSelectTract. The click handler
  // and the search-driven selection effect (Phase 4c Part 2) both call
  // this SAME function rather than each reimplementing it.
  const selectTractByFeatureId = useCallback(
    (featureId: number, properties: Record<string, unknown>) => {
      const map = mapRef.current;
      if (!map) return;

      if (selectedIdRef.current !== null) {
        map.setFeatureState({ source: TRACT_SOURCE_ID, id: selectedIdRef.current }, { selected: false });
      }
      map.setFeatureState({ source: TRACT_SOURCE_ID, id: featureId }, { selected: true });
      selectedIdRef.current = featureId;

      const countyCode = String(properties.COUNTY ?? "");
      onSelectTract({
        geoid: String(properties.GEOID ?? ""),
        tractCode: String(properties.TRACT ?? ""),
        countyName: (properties.COUNTY_NAME as string | undefined) ?? IL_COUNTY_NAMES[countyCode] ?? "Unknown",
      });
    },
    [onSelectTract]
  );

  // Read inside the map-load handler so it always sees the latest values
  // without needing to be in the map-creation effect's dependency array
  // (which must stay stable — recreating the whole map on every toggle
  // would be very wasteful).
  const overlayEnabledRef = useRef(overlayEnabled);
  useEffect(() => {
    overlayEnabledRef.current = overlayEnabled;
  }, [overlayEnabled]);

  const investmentGradeEnabledRef = useRef(investmentGradeEnabled);
  useEffect(() => {
    investmentGradeEnabledRef.current = investmentGradeEnabled;
  }, [investmentGradeEnabled]);

  // Same "stable function, latest value via ref" pattern for popup label
  // translation — clustered-overlay popups (permits, violations) call this
  // when built, so switching language updates future popups without
  // recreating the map or its overlay controllers.
  const { t } = useLanguage();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const translate = useCallback((key: string) => tRef.current(key), []);

  useEffect(() => {
    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
    if (!token) {
      console.error(
        "Missing NEXT_PUBLIC_MAPBOX_TOKEN. Add it to .env.local to load the map."
      );
      return;
    }
    if (!containerRef.current || mapRef.current) return;

    mapboxgl.accessToken = token;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/dark-v11",
      bounds: CHICAGO_METRO_BOUNDS,
      fitBoundsOptions: { padding: 24 },
    });
    mapRef.current = map;

    map.addControl(new mapboxgl.NavigationControl(), "top-right");

    // Fetched here (not handed to Mapbox as a source URL) so the feature
    // array order — and therefore each feature's generateId'd numeric id
    // — is known up front, letting grade repaints target features by
    // GEOID via setFeatureState instead of reloading the whole source.
    const tractsDataPromise = fetch("/api/tracts").then((res) => res.json());

    map.on("load", async () => {
      const tractsData = await tractsDataPromise;
      tractsDataRef.current = tractsData;

      map.addSource(TRACT_SOURCE_ID, {
        type: "geojson",
        data: tractsData,
        generateId: true,
      });

      const geoidToFeatureId = new Map<string, number>();
      tractsData.features.forEach((feature: GeoJSON.Feature, index: number) => {
        const geoid = feature.properties?.GEOID;
        if (geoid) geoidToFeatureId.set(geoid, index);
      });
      geoidToFeatureIdRef.current = geoidToFeatureId;

      map.addLayer({
        id: TRACT_FILL_LAYER_ID,
        type: "fill",
        source: TRACT_SOURCE_ID,
        paint: {
          "fill-color": fillColorExpression(investmentGradeEnabledRef.current),
          "fill-opacity": fillOpacityExpression(investmentGradeEnabledRef.current),
        },
      });

      map.addLayer({
        id: TRACT_LINE_LAYER_ID,
        type: "line",
        source: TRACT_SOURCE_ID,
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#7dd3fc",
            "#3b6ea5",
          ],
          "line-width": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            2,
            0.6,
          ],
        },
      });

      // Seeds fill-color's feature-state from the server's default-weight
      // GRADE (already in each feature's properties) so the map is
      // correctly colored immediately, before page.tsx's bulk per-metric
      // scores fetch resolves and starts driving live-weighted repaints.
      for (const id of geoidToFeatureId.values()) {
        const feature = tractsData.features[id];
        map.setFeatureState({ source: TRACT_SOURCE_ID, id }, { grade: feature.properties?.GRADE ?? null });
      }

      map.on("mouseenter", TRACT_FILL_LAYER_ID, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", TRACT_FILL_LAYER_ID, () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("click", TRACT_FILL_LAYER_ID, (e) => {
        const feature = e.features?.[0];
        if (!feature || feature.id === undefined) return;
        selectTractByFeatureId(Number(feature.id), feature.properties ?? {});
      });

      // Chicago-only visual overlays (Phase 3h) — added above the tract
      // layers so they render on top. Each starts off; the toggle panel
      // turns them on via the separate effect below.
      for (const config of CHICAGO_OVERLAYS) {
        const controller = createChicagoOverlayController(
          map,
          config,
          (status) => onOverlayStatusChange(config.id, status),
          translate
        );
        overlayControllersRef.current[config.id] = controller;
        controller.setEnabled(Boolean(overlayEnabledRef.current[config.id]));
      }

      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      map.on("moveend", () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          for (const controller of Object.values(overlayControllersRef.current)) {
            controller.refresh();
          }
        }, CHICAGO_OVERLAY_FETCH_DEBOUNCE_MS);
      });

      mapLoadedRef.current = true;
    });

    return () => {
      mapLoadedRef.current = false;
      overlayControllersRef.current = {};
      map.remove();
      mapRef.current = null;
    };
  }, [onSelectTract, onOverlayStatusChange, translate, selectTractByFeatureId]);

  // Applies layer-toggle-panel changes to already-created overlay
  // controllers. Deliberately a separate effect from map creation above —
  // overlayEnabled changes on every toggle click and must never recreate
  // the map itself.
  useEffect(() => {
    if (!mapLoadedRef.current) return;
    for (const config of CHICAGO_OVERLAYS) {
      const controller = overlayControllersRef.current[config.id];
      controller?.setEnabled(Boolean(overlayEnabled[config.id]));
    }
  }, [overlayEnabled]);

  // Same reasoning as above: toggling the Investment Grade fill must not
  // recreate the map, just repaint the existing layer.
  useEffect(() => {
    if (!mapLoadedRef.current || !mapRef.current) return;
    const map = mapRef.current;
    map.setPaintProperty(TRACT_FILL_LAYER_ID, "fill-color", fillColorExpression(investmentGradeEnabled));
    map.setPaintProperty(TRACT_FILL_LAYER_ID, "fill-opacity", fillOpacityExpression(investmentGradeEnabled));
  }, [investmentGradeEnabled]);

  // Repaints every tract's grade feature-state when the live-weighted
  // grades change (Phase 4b weight sliders). Debounced — computeGrades
  // itself is cheap and page.tsx recomputes it on every slider tick, but
  // ~1,900 setFeatureState calls per tick would not stay smooth while
  // dragging, so only the last tick within the debounce window actually
  // repaints the map.
  useEffect(() => {
    if (!mapLoadedRef.current || !mapRef.current || !gradeByGeoid) return;
    const map = mapRef.current;

    const timer = setTimeout(() => {
      for (const [geoid, id] of geoidToFeatureIdRef.current) {
        map.setFeatureState({ source: TRACT_SOURCE_ID, id }, { grade: gradeByGeoid[geoid] ?? null });
      }
    }, INVESTMENT_GRADE_RECOLOR_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [gradeByGeoid]);

  // Flies to and drops a marker for a search-bar result (Phase 4c Part 1),
  // or removes the marker when the search is cleared (searchedLocation ->
  // null). Only zooms IN (SEARCH_FLY_TO_MIN_ZOOM), never out, and replaces
  // any previous search marker rather than stacking them.
  useEffect(() => {
    if (!mapLoadedRef.current || !mapRef.current) return;
    const map = mapRef.current;

    if (!searchedLocation) {
      searchMarkerRef.current?.remove();
      searchMarkerRef.current = null;
      return;
    }

    searchMarkerRef.current?.remove();
    searchMarkerRef.current = new mapboxgl.Marker({ color: "#38bdf8" })
      .setLngLat([searchedLocation.longitude, searchedLocation.latitude])
      .addTo(map);

    map.flyTo({
      center: [searchedLocation.longitude, searchedLocation.latitude],
      zoom: Math.max(map.getZoom(), SEARCH_FLY_TO_MIN_ZOOM),
      essential: true,
    });
  }, [searchedLocation]);

  // Selects a tract found to contain a search result (Phase 4c Part 2),
  // via the SAME selectTractByFeatureId a direct click uses — looks up
  // the feature id and properties already sitting in
  // geoidToFeatureIdRef/tractsDataRef from the initial tracts fetch, no
  // extra network round-trip. Out-of-coverage searches never reach here
  // (page.tsx only sets locatedTract when a tract was actually found).
  useEffect(() => {
    if (!mapLoadedRef.current || !locatedTract) return;

    const featureId = geoidToFeatureIdRef.current.get(locatedTract.geoid);
    const feature = featureId !== undefined ? tractsDataRef.current?.features[featureId] : undefined;
    if (featureId === undefined || !feature) return;

    selectTractByFeatureId(featureId, feature.properties ?? {});
  }, [locatedTract, selectTractByFeatureId]);

  return <div ref={containerRef} className="h-full w-full" />;
}
