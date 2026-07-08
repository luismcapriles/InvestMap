import type mapboxgl from "mapbox-gl";

export type ChicagoOverlayKind = "heatmap" | "clustered-points";

export interface ChicagoOverlayPopupConfig {
  /** The unclustered-point layer id that clicks should open a popup for
   * (the clustered "blob" layer instead zooms in — see
   * chicagoOverlayController.ts). */
  unclusteredLayerId: string;
  /** Builds the popup's inner HTML from a clicked feature's properties.
   * Receives the translate function so labels follow the current language.
   * Must escape any dataset text itself (see escapeHtml below) — this HTML
   * goes straight into a Mapbox popup via setHTML. */
  buildContent: (properties: Record<string, unknown>, t: (key: string) => string) => string;
}

export interface ChicagoOverlayConfig {
  /** Stable id used as the toggle-panel key, the GeoJSON source id, and the
   * prefix for every Mapbox layer id this overlay adds. */
  id: string;
  /** Server route returning this overlay's points for the current viewport. */
  apiPath: string;
  kind: ChicagoOverlayKind;
  /** i18n key for the toggle-panel label. */
  labelKey: string;
  /** i18n key for the info-button popover text. */
  infoTextKey: string;
  /** i18n key for the "zoom in to see detail" hint shown when this overlay
   * is on but the map is zoomed out past CHICAGO_OVERLAY_MIN_ZOOM. Worded
   * per-dataset (e.g. "...crime detail" vs. "...permit detail"), not a
   * single generic string. */
  zoomHintKey: string;
  /** Full Mapbox layer definitions for this overlay — each must set
   * `source` to this config's `id` (used as the GeoJSON source id too). */
  layers: mapboxgl.LayerSpecification[];
  /** Only for kind: "clustered-points" — passed straight to the GeoJSON
   * source so nearby points collapse into a single clickable blob until
   * zoomed in, instead of thousands of overlapping circles. */
  cluster?: { maxZoom: number; radius: number };
  /** Only for kind: "clustered-points" — wires click-to-popup on the
   * unclustered layer. */
  popup?: ChicagoOverlayPopupConfig;
}

/** Escapes text pulled from an external dataset before it's injected into
 * a Mapbox popup's HTML — permit/violation descriptions are free text from
 * the City of Chicago and must never be trusted as safe markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(value: unknown): string {
  const s = typeof value === "string" ? value : "";
  return s.slice(0, 10) || "—";
}

function textOrDash(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0 ? value : "—";
}

const CLUSTER_CIRCLE_PAINT_COLORS = {
  small: "#38bdf8",
  medium: "#fbbf24",
  large: "#f87171",
};

function clusterLayers(id: string, pointColor: string): mapboxgl.LayerSpecification[] {
  return [
    {
      id: `${id}-clusters`,
      type: "circle",
      source: id,
      filter: ["has", "point_count"],
      paint: {
        "circle-color": [
          "step",
          ["get", "point_count"],
          CLUSTER_CIRCLE_PAINT_COLORS.small,
          25, CLUSTER_CIRCLE_PAINT_COLORS.medium,
          100, CLUSTER_CIRCLE_PAINT_COLORS.large,
        ],
        "circle-radius": ["step", ["get", "point_count"], 14, 25, 18, 100, 24],
        "circle-opacity": 0.85,
        "circle-stroke-width": 1,
        "circle-stroke-color": "#0f172a",
      },
    },
    {
      id: `${id}-cluster-count`,
      type: "symbol",
      source: id,
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-size": 12,
      },
      paint: {
        "text-color": "#0f172a",
      },
    },
    {
      id: `${id}-unclustered-point`,
      type: "circle",
      source: id,
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": pointColor,
        "circle-radius": 6,
        "circle-opacity": 0.9,
        "circle-stroke-width": 1,
        "circle-stroke-color": "#0f172a",
      },
    },
  ];
}

/** Registry of every Chicago-only visual overlay. Adding a future overlay
 * means adding one entry here — the toggle panel, the Mapbox
 * source/layer lifecycle, and the viewport-fetch machinery in
 * chicagoOverlayController.ts all read from this list. */
export const CHICAGO_OVERLAYS: ChicagoOverlayConfig[] = [
  {
    id: "chicago-crimes",
    apiPath: "/api/chicago/crimes",
    kind: "heatmap",
    labelKey: "layers.chicagoCrimes",
    infoTextKey: "info.chicagoCrimes",
    zoomHintKey: "layers.chicagoCrimesZoomHint",
    layers: [
      {
        id: "chicago-crimes-heatmap",
        type: "heatmap",
        source: "chicago-crimes",
        paint: {
          "heatmap-weight": 1,
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 14, 1, 18, 3],
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0, "rgba(0,0,0,0)",
            0.2, "#2563eb",
            0.4, "#22d3ee",
            0.6, "#facc15",
            0.8, "#fb923c",
            1, "#ef4444",
          ],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 14, 8, 18, 24],
          "heatmap-opacity": 0.75,
        },
      },
    ],
  },
  {
    id: "chicago-permits",
    apiPath: "/api/chicago/permits",
    kind: "clustered-points",
    labelKey: "layers.chicagoPermits",
    infoTextKey: "info.chicagoPermits",
    zoomHintKey: "layers.chicagoPermitsZoomHint",
    cluster: { maxZoom: 16, radius: 50 },
    layers: clusterLayers("chicago-permits", "#22c55e"),
    popup: {
      unclusteredLayerId: "chicago-permits-unclustered-point",
      buildContent: (props, t) => `
        <div style="font-size:12px;line-height:1.5;color:#0f172a;min-width:180px;">
          <p style="margin:0 0 4px;font-weight:600;">${escapeHtml(textOrDash(props.permitType))}</p>
          <p style="margin:0 0 4px;">${escapeHtml(textOrDash(props.workDescription))}</p>
          <p style="margin:0;color:#475569;">${escapeHtml(t("layers.popupIssueDateLabel"))}: ${formatDate(props.issuedAt)}</p>
        </div>
      `,
    },
  },
  {
    id: "chicago-violations",
    apiPath: "/api/chicago/violations",
    kind: "clustered-points",
    labelKey: "layers.chicagoViolations",
    infoTextKey: "info.chicagoViolations",
    zoomHintKey: "layers.chicagoViolationsZoomHint",
    cluster: { maxZoom: 16, radius: 50 },
    layers: clusterLayers("chicago-violations", "#f97316"),
    popup: {
      unclusteredLayerId: "chicago-violations-unclustered-point",
      buildContent: (props, t) => `
        <div style="font-size:12px;line-height:1.5;color:#0f172a;min-width:180px;">
          <p style="margin:0 0 4px;font-weight:600;">${escapeHtml(textOrDash(props.violationDescription))}</p>
          <p style="margin:0 0 4px;color:#475569;">${escapeHtml(t("layers.popupCodeLabel"))}: ${escapeHtml(textOrDash(props.violationCode))}</p>
          <p style="margin:0;color:#475569;">${escapeHtml(t("layers.popupDateLabel"))}: ${formatDate(props.occurredAt)}</p>
        </div>
      `,
    },
  },
];
