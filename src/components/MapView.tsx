"use client";

import { useEffect, useRef } from "react";
import mapboxgl, { type LngLatBoundsLike } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { IL_COUNTY_NAMES } from "@/lib/counties";

export interface SelectedTract {
  geoid: string;
  tractCode: string;
  countyName: string;
}

interface MapViewProps {
  onSelectTract: (tract: SelectedTract | null) => void;
}

const TRACT_SOURCE_ID = "il-tracts";
const TRACT_FILL_LAYER_ID = "il-tracts-fill";
const TRACT_LINE_LAYER_ID = "il-tracts-line";

// Bounding box covering Cook, DuPage, Lake, McHenry, and Will counties.
const CHICAGO_METRO_BOUNDS: LngLatBoundsLike = [
  [-88.71, 41.11],
  [-87.52, 42.49],
];

export default function MapView({ onSelectTract }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const selectedIdRef = useRef<number | string | null>(null);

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

    map.on("load", () => {
      map.addSource(TRACT_SOURCE_ID, {
        type: "geojson",
        data: "/api/tracts",
        generateId: true,
      });

      map.addLayer({
        id: TRACT_FILL_LAYER_ID,
        type: "fill",
        source: TRACT_SOURCE_ID,
        paint: {
          "fill-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#38bdf8",
            "#1e3a5f",
          ],
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            0.55,
            0.25,
          ],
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
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [onSelectTract]);

  return <div ref={containerRef} className="h-full w-full" />;
}
