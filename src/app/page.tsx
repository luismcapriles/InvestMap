"use client";

import { useCallback, useState } from "react";
import MapView, { type SelectedTract } from "@/components/MapView";
import TractPanel from "@/components/TractPanel";
import LanguageToggle from "@/components/LanguageToggle";
import { useLanguage } from "@/i18n/LanguageProvider";

export default function Home() {
  const [selectedTract, setSelectedTract] = useState<SelectedTract | null>(null);
  const { t } = useLanguage();

  const handleSelectTract = useCallback((tract: SelectedTract | null) => {
    setSelectedTract(tract);
  }, []);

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
          <MapView onSelectTract={handleSelectTract} />
        </main>
        <div className="w-80 shrink-0">
          <TractPanel selectedTract={selectedTract} />
        </div>
      </div>
    </div>
  );
}
