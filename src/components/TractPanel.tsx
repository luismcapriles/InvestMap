"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/i18n/LanguageProvider";
import type { SelectedTract } from "./MapView";

interface TractPanelProps {
  selectedTract: SelectedTract | null;
}

interface Demographics {
  geoid: string;
  medianHouseholdIncome: number | null;
  pctOwnerOccupied: number | null;
  pctVacant: number | null;
  totalPopulation: number | null;
  pctHispanicLatino: number | null;
  acsVintage: string;
  source: string;
}

type FetchResult =
  | { geoid: string; status: "loaded"; data: Demographics }
  | { geoid: string; status: "unavailable" }
  | { geoid: string; status: "error" };

function formatCurrency(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatPercent(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return `${value.toFixed(1)}%`;
}

function formatNumber(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return value.toLocaleString("en-US");
}

export default function TractPanel({ selectedTract }: TractPanelProps) {
  const { t } = useLanguage();
  const [result, setResult] = useState<FetchResult | null>(null);

  useEffect(() => {
    if (!selectedTract) return;

    let cancelled = false;
    const geoid = selectedTract.geoid;

    fetch(`/api/tracts/${geoid}/demographics`)
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) {
          setResult({ geoid, status: "unavailable" });
          return;
        }
        if (!res.ok) {
          setResult({ geoid, status: "error" });
          return;
        }
        const data = (await res.json()) as Demographics;
        setResult({ geoid, status: "loaded", data });
      })
      .catch(() => {
        if (!cancelled) setResult({ geoid, status: "error" });
      });

    return () => {
      cancelled = true;
    };
  }, [selectedTract]);

  const na = t("panel.notAvailable");
  const currentResult =
    selectedTract && result?.geoid === selectedTract.geoid ? result : null;
  const isLoading = selectedTract !== null && currentResult === null;

  return (
    <aside className="flex h-full w-full flex-col gap-4 overflow-y-auto border-l border-slate-800 bg-slate-900/95 p-5 text-slate-100">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
        {t("panel.title")}
      </h2>

      {selectedTract ? (
        <>
          <dl className="flex flex-col gap-3">
            <div>
              <dt className="text-xs text-slate-400">{t("panel.tractId")}</dt>
              <dd className="font-mono text-lg text-sky-300">{selectedTract.geoid}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">{t("panel.county")}</dt>
              <dd className="text-lg text-slate-100">{selectedTract.countyName}</dd>
            </div>
          </dl>

          <div className="border-t border-slate-800 pt-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              {t("panel.demographicsTitle")}
            </h3>

            {isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingDemographics")}</p>
            )}
            {currentResult?.status === "unavailable" || currentResult?.status === "error" ? (
              <p className="text-sm text-slate-400">{t("panel.demographicsUnavailable")}</p>
            ) : null}
            {currentResult?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">
                      {t("panel.medianHouseholdIncome")}
                    </dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(currentResult.data.medianHouseholdIncome, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctOwnerOccupied")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(currentResult.data.pctOwnerOccupied, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctVacant")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(currentResult.data.pctVacant, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.totalPopulation")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(currentResult.data.totalPopulation, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctHispanicLatino")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(currentResult.data.pctHispanicLatino, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {currentResult.data.source} (
                  {currentResult.data.acsVintage})
                </p>
              </>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-slate-400">{t("clickPrompt")}</p>
      )}
    </aside>
  );
}
