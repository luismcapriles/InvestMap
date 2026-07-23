"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UserButton } from "@clerk/nextjs";
import MapView, { type LocatedTract, type SearchedLocation, type SelectedTract } from "@/components/MapView";
import TractPanel from "@/components/TractPanel";
import LanguageToggle from "@/components/LanguageToggle";
import LayerTogglePanel from "@/components/LayerTogglePanel";
import InvestmentGradeLegend from "@/components/InvestmentGradeLegend";
import StrategyPanel from "@/components/StrategyPanel";
import WeightsPanel from "@/components/WeightsPanel";
import SearchBar from "@/components/SearchBar";
import { useLanguage } from "@/i18n/LanguageProvider";
import { CHICAGO_OVERLAYS } from "@/lib/chicagoOverlayLayers";
import type { ChicagoOverlayStatus } from "@/lib/chicagoOverlayController";
import {
  computeGrades,
  INVESTMENT_GRADE_DEFAULT_WEIGHTS,
  INVESTMENT_GRADE_METRICS,
  type InvestmentGradeBand,
  type InvestmentGradeMetricId,
} from "@/lib/investmentGrade";

interface BulkScoreTract {
  geoid: string;
  scores: Partial<Record<InvestmentGradeMetricId, number | null>>;
}

const WEIGHTS_STORAGE_KEY = "investmap.investmentGradeWeights";

/** Validates parsed localStorage JSON has every metric mapped to a finite
 * number before trusting it as weights — a stale key from an earlier
 * schema (or hand-edited localStorage) should fall back to defaults, never
 * crash or silently produce NaN grades. */
function parseStoredWeights(raw: string | null): Record<InvestmentGradeMetricId, number> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const valid = INVESTMENT_GRADE_METRICS.every((m) => typeof parsed[m.id] === "number" && Number.isFinite(parsed[m.id]));
    return valid ? (parsed as Record<InvestmentGradeMetricId, number>) : null;
  } catch {
    return null;
  }
}

export default function Home() {
  const [selectedTract, setSelectedTract] = useState<SelectedTract | null>(null);
  const [searchedLocation, setSearchedLocation] = useState<SearchedLocation | null>(null);
  const [locatedTract, setLocatedTract] = useState<LocatedTract | null>(null);
  // True only after a search resolves to a point outside every tract —
  // never set from a direct map click, and cleared as soon as a real
  // tract is selected by any means, so it can never linger and mislabel
  // an unrelated tract's panel.
  const [searchOutOfCoverage, setSearchOutOfCoverage] = useState(false);
  const [overlayEnabled, setOverlayEnabled] = useState<Record<string, boolean>>({});
  const [overlayStatus, setOverlayStatus] = useState<Record<string, ChicagoOverlayStatus>>({});
  const [investmentGradeEnabled, setInvestmentGradeEnabled] = useState(true);
  const [weights, setWeights] = useState<Record<InvestmentGradeMetricId, number>>(
    INVESTMENT_GRADE_DEFAULT_WEIGHTS
  );
  // Every tract's normalized per-metric scores, fetched once — small
  // enough (~1,900 tracts x 9 numbers) that a single fetch is fine (see
  // src/app/api/investment-grade-scores/route.ts). null until it resolves.
  const [bulkScores, setBulkScores] = useState<BulkScoreTract[] | null>(null);
  const { t } = useLanguage();

  useEffect(() => {
    let cancelled = false;
    fetch("/api/investment-grade-scores")
      .then((res) => res.json())
      .then((data: { tracts: BulkScoreTract[] }) => {
        if (!cancelled) setBulkScores(data.tracts);
      })
      .catch((err) => console.error("Failed to load Investment Grade scores:", err));
    return () => {
      cancelled = true;
    };
  }, []);

  // Restores the last-used weights (whether a preset or hand-tuned
  // sliders) after the initial default-weights render, avoiding a
  // server/client markup mismatch from reading localStorage during the
  // useState initializer. A genuine one-time read of an external system
  // on mount, not a derived-state anti-pattern — the usual fix for
  // react-hooks/set-state-in-effect (deriving state during render instead)
  // doesn't apply, since localStorage isn't available during render on
  // the server.
  useEffect(() => {
    const stored = parseStoredWeights(localStorage.getItem(WEIGHTS_STORAGE_KEY));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored) setWeights(stored);
  }, []);

  useEffect(() => {
    localStorage.setItem(WEIGHTS_STORAGE_KEY, JSON.stringify(weights));
  }, [weights]);

  // The SAME computeGrades() the server loader uses — recomputed live as
  // weights change. Cheap (simple arithmetic over ~1,900 tracts), so no
  // throttling needed here; only MapView's actual repaint is debounced.
  const gradeResults = useMemo(
    () =>
      bulkScores
        ? computeGrades(
            bulkScores.map((t) => ({ id: t.geoid, scores: t.scores })),
            { weights }
          )
        : [],
    [bulkScores, weights]
  );

  const gradeResultByGeoid = useMemo(() => new Map(gradeResults.map((r) => [r.id, r])), [gradeResults]);

  const gradeByGeoid = useMemo(() => {
    if (!bulkScores) return null;
    const map: Record<string, InvestmentGradeBand | null> = {};
    for (const result of gradeResults) map[result.id] = result.letterGrade;
    return map;
  }, [bulkScores, gradeResults]);

  const scoresByGeoid = useMemo(() => new Map(bulkScores?.map((t) => [t.geoid, t.scores]) ?? []), [bulkScores]);

  const handleSelectTract = useCallback((tract: SelectedTract | null) => {
    setSelectedTract(tract);
    setSearchOutOfCoverage(false);
  }, []);

  const handleOverlayStatusChange = useCallback((id: string, status: ChicagoOverlayStatus) => {
    setOverlayStatus((prev) => ({ ...prev, [id]: status }));
  }, []);

  const handleToggleOverlay = useCallback((id: string, enabled: boolean) => {
    setOverlayEnabled((prev) => ({ ...prev, [id]: enabled }));
  }, []);

  const handleResetWeights = useCallback(() => {
    setWeights(INVESTMENT_GRADE_DEFAULT_WEIGHTS);
  }, []);

  // Flies/drops the marker immediately (searchedLocation), then looks up
  // which tract (if any) contains that point via the PostGIS-backed
  // /api/tracts/locate route. Found -> locatedTract triggers MapView's
  // click-equivalent selection (updates selectedTract via the same
  // onSelectTract path a click uses). Not found -> a real "outside
  // coverage" state, never a blank or fabricated panel.
  const handleSelectLocation = useCallback((location: SearchedLocation) => {
    setSearchedLocation(location);
    setSearchOutOfCoverage(false);

    fetch(`/api/tracts/locate?lng=${location.longitude}&lat=${location.latitude}`)
      .then(async (res) => {
        if (res.status === 404) {
          setSelectedTract(null);
          setLocatedTract(null);
          setSearchOutOfCoverage(true);
          return;
        }
        if (!res.ok) throw new Error(`Locate failed: HTTP ${res.status}`);
        const data = (await res.json()) as { geoid: string };
        setLocatedTract({ id: location.id, geoid: data.geoid });
      })
      .catch((err) => console.error("Failed to locate tract for search result:", err));
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchedLocation(null);
    setSearchOutOfCoverage(false);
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
      <header className="flex items-center justify-between gap-4 border-b border-slate-800 bg-slate-900/95 px-5 py-3">
        <div className="shrink-0">
          <h1 className="text-lg font-semibold tracking-tight">{t("appTitle")}</h1>
          <p className="text-xs text-slate-400">{t("appSubtitle")}</p>
        </div>
        <div className="flex flex-1 items-center justify-end gap-4">
          <SearchBar onSelectLocation={handleSelectLocation} onClear={handleClearSearch} />
          <LanguageToggle />
          <div aria-label={t("auth.userMenuLabel")}>
            <UserButton appearance={{ elements: { userButtonAvatarBox: "h-8 w-8" } }} />
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <main className="relative flex-1">
          <MapView
            onSelectTract={handleSelectTract}
            overlayEnabled={overlayEnabled}
            onOverlayStatusChange={handleOverlayStatusChange}
            investmentGradeEnabled={investmentGradeEnabled}
            gradeByGeoid={gradeByGeoid}
            searchedLocation={searchedLocation}
            locatedTract={locatedTract}
          />
          <div className="absolute left-3 top-3 z-10 flex flex-col gap-3">
            <InvestmentGradeLegend enabled={investmentGradeEnabled} onToggle={setInvestmentGradeEnabled} />
            {investmentGradeEnabled && (
              <>
                <StrategyPanel weights={weights} onChange={setWeights} onReset={handleResetWeights} />
                <WeightsPanel weights={weights} onChange={setWeights} onReset={handleResetWeights} />
              </>
            )}
            <LayerTogglePanel layers={layerToggleItems} onToggle={handleToggleOverlay} />
          </div>
        </main>
        <div className="w-80 shrink-0">
          <TractPanel
            selectedTract={selectedTract}
            searchOutOfCoverage={searchOutOfCoverage}
            investmentGradeLoading={bulkScores === null}
            investmentGradeResult={selectedTract ? gradeResultByGeoid.get(selectedTract.geoid) ?? null : null}
            investmentGradeScores={selectedTract ? scoresByGeoid.get(selectedTract.geoid) ?? null : null}
            investmentGradeWeights={weights}
          />
        </div>
      </div>
    </div>
  );
}
