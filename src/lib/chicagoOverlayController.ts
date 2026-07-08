import mapboxgl from "mapbox-gl";
import { CHICAGO_OVERLAY_MIN_ZOOM } from "./chicagoOverlays";
import type { ChicagoOverlayConfig } from "./chicagoOverlayLayers";

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

export interface ChicagoOverlayStatus {
  enabled: boolean;
  belowMinZoom: boolean;
  loading: boolean;
  pointCount: number;
}

export type ChicagoOverlayStatusListener = (status: ChicagoOverlayStatus) => void;

export interface ChicagoOverlayController {
  setEnabled: (enabled: boolean) => void;
  /** Re-checks zoom and, if at/above CHICAGO_OVERLAY_MIN_ZOOM and enabled,
   * re-fetches points for the current viewport. Called on every map
   * "moveend" (already debounced by the caller) and whenever setEnabled
   * turns the layer on. */
  refresh: () => void;
  destroy: () => void;
}

/**
 * Sets up one Chicago overlay's GeoJSON source + Mapbox layers on `map`,
 * and manages its on/off state and viewport-bounded data fetching. Shared
 * machinery for every overlay in chicagoOverlayLayers.ts — a heatmap and a
 * clustered-points overlay both just plug their own layer configs in.
 *
 * Zoom-gated: below CHICAGO_OVERLAY_MIN_ZOOM the source is cleared and
 * nothing is fetched, so panning around zoomed-out never downloads points.
 * Guards against out-of-order responses (a slow older fetch resolving after
 * a newer one) with a request-sequence counter.
 *
 * For kind: "clustered-points" configs, also wires: clicking a cluster
 * blob zooms in to expand it (standard Mapbox cluster-expansion pattern),
 * and clicking an individual point opens a popup built from
 * config.popup.buildContent. `translate` is a stable function that always
 * reads the current language (see MapView.tsx) so popup labels update
 * immediately on a language switch without recreating the controller.
 */
export function createChicagoOverlayController(
  map: mapboxgl.Map,
  config: ChicagoOverlayConfig,
  onStatusChange: ChicagoOverlayStatusListener,
  translate: (key: string) => string
): ChicagoOverlayController {
  map.addSource(config.id, {
    type: "geojson",
    data: EMPTY_FEATURE_COLLECTION,
    ...(config.cluster
      ? { cluster: true, clusterMaxZoom: config.cluster.maxZoom, clusterRadius: config.cluster.radius }
      : {}),
  });
  for (const layer of config.layers) {
    map.addLayer({ ...layer, layout: { ...layer.layout, visibility: "none" } });
  }

  const clusterLayerId = `${config.id}-clusters`;
  if (map.getLayer(clusterLayerId)) {
    map.on("click", clusterLayerId, (e) => {
      const features = map.queryRenderedFeatures(e.point, { layers: [clusterLayerId] });
      const clusterId = features[0]?.properties?.cluster_id;
      const geometry = features[0]?.geometry;
      if (clusterId === undefined || geometry?.type !== "Point") return;

      const source = map.getSource(config.id) as mapboxgl.GeoJSONSource | undefined;
      source?.getClusterExpansionZoom(clusterId, (err, zoom) => {
        if (err || zoom == null) return;
        map.easeTo({ center: geometry.coordinates as [number, number], zoom });
      });
    });
    map.on("mouseenter", clusterLayerId, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", clusterLayerId, () => {
      map.getCanvas().style.cursor = "";
    });
  }

  if (config.popup) {
    const { unclusteredLayerId, buildContent } = config.popup;
    map.on("click", unclusteredLayerId, (e) => {
      const feature = e.features?.[0];
      if (!feature || feature.geometry.type !== "Point") return;
      const coordinates = feature.geometry.coordinates.slice() as [number, number];
      new mapboxgl.Popup({ closeButton: true, maxWidth: "260px" })
        .setLngLat(coordinates)
        .setHTML(buildContent(feature.properties ?? {}, translate))
        .addTo(map);
    });
    map.on("mouseenter", unclusteredLayerId, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", unclusteredLayerId, () => {
      map.getCanvas().style.cursor = "";
    });
  }

  let enabled = false;
  let requestSeq = 0;
  let pointCount = 0;

  function setLayersVisible(visible: boolean) {
    for (const layer of config.layers) {
      map.setLayoutProperty(layer.id, "visibility", visible ? "visible" : "none");
    }
  }

  function emitStatus(partial: Partial<ChicagoOverlayStatus>) {
    onStatusChange({
      enabled,
      belowMinZoom: false,
      loading: false,
      pointCount,
      ...partial,
    });
  }

  function clearData() {
    const source = map.getSource(config.id) as mapboxgl.GeoJSONSource | undefined;
    source?.setData(EMPTY_FEATURE_COLLECTION);
    pointCount = 0;
  }

  function refresh() {
    if (!enabled) return;

    const zoom = map.getZoom();
    if (zoom < CHICAGO_OVERLAY_MIN_ZOOM) {
      clearData();
      emitStatus({ belowMinZoom: true, loading: false, pointCount: 0 });
      return;
    }

    const bounds = map.getBounds();
    if (!bounds) return;
    const thisRequest = ++requestSeq;
    emitStatus({ belowMinZoom: false, loading: true });

    const params = new URLSearchParams({
      minLng: String(bounds.getWest()),
      minLat: String(bounds.getSouth()),
      maxLng: String(bounds.getEast()),
      maxLat: String(bounds.getNorth()),
    });

    fetch(`${config.apiPath}?${params.toString()}`)
      .then((res) => {
        if (!res.ok) throw new Error(`${config.apiPath} returned HTTP ${res.status}`);
        return res.json();
      })
      .then((featureCollection: GeoJSON.FeatureCollection) => {
        if (thisRequest !== requestSeq) return; // a newer request already resolved
        const source = map.getSource(config.id) as mapboxgl.GeoJSONSource | undefined;
        source?.setData(featureCollection);
        pointCount = featureCollection.features.length;
        emitStatus({ belowMinZoom: false, loading: false, pointCount });
      })
      .catch((err) => {
        if (thisRequest !== requestSeq) return;
        console.error(`Chicago overlay "${config.id}" fetch failed:`, err);
        emitStatus({ belowMinZoom: false, loading: false, pointCount: 0 });
      });
  }

  function setEnabled(next: boolean) {
    enabled = next;
    setLayersVisible(next);
    if (next) {
      refresh();
    } else {
      requestSeq += 1; // invalidate any in-flight request
      clearData();
      emitStatus({ belowMinZoom: false, loading: false, pointCount: 0 });
    }
  }

  function destroy() {
    requestSeq += 1;
    for (const layer of config.layers) {
      if (map.getLayer(layer.id)) map.removeLayer(layer.id);
    }
    if (map.getSource(config.id)) map.removeSource(config.id);
  }

  return { setEnabled, refresh, destroy };
}
