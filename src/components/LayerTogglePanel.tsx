"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import InfoButton from "./InfoButton";

export interface LayerToggleItem {
  id: string;
  labelKey: string;
  infoTextKey: string;
  zoomHintKey: string;
  enabled: boolean;
  belowMinZoom: boolean;
}

interface LayerTogglePanelProps {
  layers: LayerToggleItem[];
  onToggle: (id: string, enabled: boolean) => void;
}

/** Small floating control listing optional map overlays with on/off
 * switches. Reusable — every Chicago overlay (crime heatmap, permits,
 * violations, and any future one) is just another entry in the `layers`
 * list, driven by src/lib/chicagoOverlayLayers.ts. */
export default function LayerTogglePanel({ layers, onToggle }: LayerTogglePanelProps) {
  const { t } = useLanguage();

  if (layers.length === 0) return null;

  return (
    <div className="absolute left-3 top-3 z-10 w-64 rounded-lg border border-slate-700 bg-slate-900/95 p-3 shadow-lg backdrop-blur">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
        {t("layers.panelTitle")}
      </p>
      <ul className="flex flex-col gap-2.5">
        {layers.map((layer) => (
          <li key={layer.id}>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={layer.enabled}
                onChange={(event) => onToggle(layer.id, event.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-sky-500"
              />
              <span className="flex-1">{t(layer.labelKey)}</span>
              <InfoButton textKey={layer.infoTextKey} />
            </label>
            {layer.enabled && layer.belowMinZoom && (
              <p className="mt-1 pl-6 text-xs text-slate-500">{t(layer.zoomHintKey)}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
