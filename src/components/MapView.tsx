"use client";

import { useCallback, useEffect, useRef } from "react";
import mapboxgl, { type LngLatBoundsLike } from "mapbox-gl";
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

export interface SelectedTract {
  geoid: string;
  tractCode: string;
  countyName: string;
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
}

const TRACT_SOURCE_ID = "il-tracts";
const TRACT_FILL_LAYER_ID = "il-tracts-fill";
const TRACT_LINE_LAYER_ID = "il-tracts-line";

// Bounding box covering Cook, DuPage, Lake, McHenry, and Will counties.
const CHICAGO_METRO_BOUNDS: LngLatBoundsLike = [
  [-88.71, 41.11],
  [-87.52, 42.49],
];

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
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const selectedIdRef = useRef<number | string | null>(null);
  const overlayControllersRef = useRef<Record<string, ChicagoOverlayController>>({});
  const mapLoadedRef = useRef(false);
  // Maps GEOID -> the numeric feature id Mapbox auto-assigned (generateId)
  // in source-array order, so grade repaints can target one tract via
  // setFeatureState without a full source reload.
  const geoidToFeatureIdRef = useRef<Map<string, number>>(new Map());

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

        if (selectedIdRef.current !== null) {
          map.setFeatureState(
            { source: TRACT_SOURCE_ID, id: selectedIdRef.current },
            { selected: false }
          );
        }
        map.setFeatureState(
          { source: TRACT_SOURCE_ID, id: feature.id },
          { selected: true }
        );
        selectedIdRef.current = feature.id;

        const props = feature.properties ?? {};
        const countyCode = String(props.COUNTY ?? "");
        onSelectTract({
          geoid: String(props.GEOID ?? ""),
          tractCode: String(props.TRACT ?? ""),
          countyName: props.COUNTY_NAME ?? IL_COUNTY_NAMES[countyCode] ?? "Unknown",
        });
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
  }, [onSelectTract, onOverlayStatusChange, translate]);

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

  return <div ref={containerRef} className="h-full w-full" />;
}
