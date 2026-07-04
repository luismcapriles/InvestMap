"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import { useTractLayer } from "@/hooks/useTractLayer";
import InfoButton from "./InfoButton";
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
  medianHomeValue: number | null;
  medianGrossRent: number | null;
  populationChange: number | null;
  pctPopulationChange: number | null;
  populationChangeVintage: string | null;
  acsVintage: string;
  source: string;
}

interface OpportunityZone {
  geoid: string;
  status: "yes" | "no" | "uncertain";
  matched2010TractGeoid: string | null;
  vintage: string | null;
  source: string;
  sourceKind: string | null;
  coverageDate: string | null;
}

interface RailStationSummary {
  id: string;
  name: string;
  agency: string;
}

interface RailAccess {
  geoid: string;
  nearestStationDistanceMiles: number | null;
  stationsWithin1Mile: number | null;
  nearestStationName: string | null;
  nearestStationAgency: string | null;
  stationsInTract: RailStationSummary[];
  source: string;
}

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

function formatPopulationChange(
  change: number | null,
  pctChange: number | null,
  notAvailable: string
): string {
  if (change === null || pctChange === null) return notAvailable;
  const sign = change >= 0 ? "+" : "";
  return `${sign}${change.toLocaleString("en-US")} (${sign}${pctChange.toFixed(1)}%)`;
}

function formatMiles(distanceMiles: number | null, notAvailable: string): string {
  if (distanceMiles === null) return notAvailable;
  return `${distanceMiles.toFixed(1)} mi`;
}

function formatStationName(name: string | null, agency: string | null): string {
  if (!name) return "";
  return agency ? `${name} (${agency})` : name;
}

export default function TractPanel({ selectedTract }: TractPanelProps) {
  const { t } = useLanguage();
  const geoid = selectedTract?.geoid ?? null;

  const demographics = useTractLayer<Demographics>(
    geoid ? `/api/tracts/${geoid}/demographics` : null
  );
  const opportunityZone = useTractLayer<OpportunityZone>(
    geoid ? `/api/tracts/${geoid}/opportunity-zone` : null
  );
  const railAccess = useTractLayer<RailAccess>(
    geoid ? `/api/tracts/${geoid}/rail-access` : null
  );

  const na = t("panel.notAvailable");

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
            <h3 className="mb-3 flex items-center text-sm font-semibold uppercase tracking-wide text-slate-400">
              {t("panel.opportunityZoneTitle")}
              <InfoButton textKey="info.opportunityZone" />
            </h3>

            {opportunityZone.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingOpportunityZone")}</p>
            )}
            {(opportunityZone.result?.status === "unavailable" ||
              opportunityZone.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.opportunityZoneUnavailable")}</p>
            )}
            {opportunityZone.result?.status === "loaded" && (
              <>
                <span
                  className={`inline-block rounded-md px-3 py-1 text-sm font-semibold ${
                    opportunityZone.result.data.status === "yes"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : opportunityZone.result.data.status === "no"
                        ? "bg-slate-700 text-slate-300"
                        : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {t(`panel.opportunityZone.${opportunityZone.result.data.status}`)}
                </span>
                {opportunityZone.result.data.coverageDate ? (
                  <p className="mt-2 text-xs text-slate-500">
                    {t("panel.opportunityZoneVintageText", {
                      coverageDate: opportunityZone.result.data.coverageDate,
                    })}
                  </p>
                ) : (
                  opportunityZone.result.data.vintage && (
                    <p className="mt-2 text-xs text-slate-500">{opportunityZone.result.data.vintage}</p>
                  )
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {t("panel.sourceLabel")}:{" "}
                  {opportunityZone.result.data.sourceKind
                    ? t(`panel.opportunityZoneSourceKind.${opportunityZone.result.data.sourceKind}`)
                    : opportunityZone.result.data.source}
                </p>
              </>
            )}
          </div>

          <div className="border-t border-slate-800 pt-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              {t("panel.railAccessTitle")}
            </h3>

            {railAccess.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingRailAccess")}</p>
            )}
            {(railAccess.result?.status === "unavailable" ||
              railAccess.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.railAccessUnavailable")}</p>
            )}
            {railAccess.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.stationsInTract")}</dt>
                    {railAccess.result.data.stationsInTract.length > 0 ? (
                      <dd className="text-lg text-slate-100">
                        <ul className="flex flex-col gap-0.5">
                          {railAccess.result.data.stationsInTract.map((station) => (
                            <li key={station.id}>{formatStationName(station.name, station.agency)}</li>
                          ))}
                        </ul>
                      </dd>
                    ) : (
                      <dd className="text-sm text-slate-100">
                        <p className="text-slate-400">{t("panel.noStationsInTract")}</p>
                        <p className="text-lg">
                          {formatStationName(
                            railAccess.result.data.nearestStationName,
                            railAccess.result.data.nearestStationAgency
                          ) || na}
                        </p>
                      </dd>
                    )}
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.nearestStationDistance")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatMiles(railAccess.result.data.nearestStationDistanceMiles, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.stationsWithin1Mile")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(railAccess.result.data.stationsWithin1Mile, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {railAccess.result.data.source}
                </p>
              </>
            )}
          </div>

          <div className="border-t border-slate-800 pt-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">
              {t("panel.demographicsTitle")}
            </h3>

            {demographics.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingDemographics")}</p>
            )}
            {(demographics.result?.status === "unavailable" ||
              demographics.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.demographicsUnavailable")}</p>
            )}
            {demographics.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">
                      {t("panel.medianHouseholdIncome")}
                    </dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(demographics.result.data.medianHouseholdIncome, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctOwnerOccupied")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(demographics.result.data.pctOwnerOccupied, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctVacant")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(demographics.result.data.pctVacant, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.totalPopulation")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(demographics.result.data.totalPopulation, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.pctHispanicLatino")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(demographics.result.data.pctHispanicLatino, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.medianHomeValue")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(demographics.result.data.medianHomeValue, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.medianGrossRent")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(demographics.result.data.medianGrossRent, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.populationChange")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPopulationChange(
                        demographics.result.data.populationChange,
                        demographics.result.data.pctPopulationChange,
                        na
                      )}
                      {demographics.result.data.populationChangeVintage && (
                        <span className="block text-xs text-slate-500">
                          {t("panel.populationChangeVsLabel")}{" "}
                          {demographics.result.data.populationChangeVintage}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {demographics.result.data.source} (
                  {demographics.result.data.acsVintage})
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
