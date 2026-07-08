"use client";

import { useCallback, useMemo, useState } from "react";
import MapView, { type SelectedTract } from "@/components/MapView";
import TractPanel from "@/components/TractPanel";
import LanguageToggle from "@/components/LanguageToggle";
import LayerTogglePanel from "@/components/LayerTogglePanel";
import InvestmentGradeLegend from "@/components/InvestmentGradeLegend";
import { useLanguage } from "@/i18n/LanguageProvider";
import { CHICAGO_OVERLAYS } from "@/lib/chicagoOverlayLayers";
import type { ChicagoOverlayStatus } from "@/lib/chicagoOverlayController";

export default function Home() {
  const [selectedTract, setSelectedTract] = useState<SelectedTract | null>(null);
  const [overlayEnabled, setOverlayEnabled] = useState<Record<string, boolean>>({});
  const [overlayStatus, setOverlayStatus] = useState<Record<string, ChicagoOverlayStatus>>({});
  const [investmentGradeEnabled, setInvestmentGradeEnabled] = useState(true);
  const { t } = useLanguage();

  const handleSelectTract = useCallback((tract: SelectedTract | null) => {
    setSelectedTract(tract);
  }, []);

  const handleOverlayStatusChange = useCallback((id: string, status: ChicagoOverlayStatus) => {
    setOverlayStatus((prev) => ({ ...prev, [id]: status }));
  }, []);

  const handleToggleOverlay = useCallback((id: string, enabled: boolean) => {
    setOverlayEnabled((prev) => ({ ...prev, [id]: enabled }));
  }, []);

  const layerToggleItems = useMemo(
    () =>
      CHICAGO_OVERLAYS.map((config) => ({
        id: config.id,
        labelKey: config.labelKey,
        infoTextKey: config.infoTextKey,
        zoomHintKey: config.zoomHintKey,
        enabled: Boolean(overlayEnabled[config.id]),
        belowMinZoom: Boolean(overlayStatus[config.id]?.belowMinZoom),
      })),
    [overlayEnabled, overlayStatus]
  );

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-5 py-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t("appTitle")}</h1>
          <p className="text-xs text-slate-400">{t("appSubtitle")}</p>
        </div>
        <LanguageToggle />
      </header>

      <div className="flex flex-1 overflow-hidden">
        <main className="relative flex-1">
          <MapView
            onSelectTract={handleSelectTract}
            overlayEnabled={overlayEnabled}
            onOverlayStatusChange={handleOverlayStatusChange}
            investmentGradeEnabled={investmentGradeEnabled}
          />
          <div className="absolute left-3 top-3 z-10 flex flex-col gap-3">
            <InvestmentGradeLegend enabled={investmentGradeEnabled} onToggle={setInvestmentGradeEnabled} />
            <LayerTogglePanel layers={layerToggleItems} onToggle={handleToggleOverlay} />
          </div>
        </main>
        <div className="w-80 shrink-0">
          <TractPanel selectedTract={selectedTract} />
        </div>
      </div>
    </div>
  );
}
