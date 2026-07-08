"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import { useTractLayer } from "@/hooks/useTractLayer";
import CollapsibleSection from "./CollapsibleSection";
import type { SelectedTract } from "./MapView";
import {
  INVESTMENT_GRADE_BAND_COLORS,
  INVESTMENT_GRADE_INSUFFICIENT_COLOR,
  INVESTMENT_GRADE_METRICS,
  type InvestmentGradeMetricId,
  type InvestmentGradeResult,
} from "@/lib/investmentGrade";

interface TractPanelProps {
  selectedTract: SelectedTract | null;
  /** True when a search-bar result resolved to a point outside every
   * tract (Phase 4c Part 2) — shows a clear "outside coverage" message
   * instead of the normal empty-state prompt. page.tsx clears this the
   * instant any real tract is selected, by click or by a later search, so
   * it can never linger alongside (or instead of) real tract data. */
  searchOutOfCoverage: boolean;
  /** Whether the bulk per-metric scores fetch (page.tsx) has resolved yet
   * — the Investment Grade section shows a loading state until it has. */
  investmentGradeLoading: boolean;
  /** The selected tract's live-computed grade (Phase 4b: reflects
   * whatever weights are currently set), looked up by page.tsx from the
   * same computeGrades() result driving the map, or null if not (yet)
   * available. */
  investmentGradeResult: InvestmentGradeResult | null;
  /** The selected tract's normalized 0-100 score per metric — weight-
   * independent, so this doesn't change as sliders move, only the
   * composite result above does. */
  investmentGradeScores: Partial<Record<InvestmentGradeMetricId, number | null>> | null;
  /** Current weights, used only to show each metric's effective share (%)
   * in the breakdown — the actual grading happens in page.tsx. */
  investmentGradeWeights: Record<InvestmentGradeMetricId, number>;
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

interface GroceryAccess {
  geoid: string;
  nearestStoreDistanceMiles: number | null;
  storesWithin1Mile: number | null;
  source: string;
}

interface HospitalAccess {
  geoid: string;
  nearestHospitalDistanceMiles: number | null;
  hospitalsWithin5Miles: number | null;
  source: string;
}

interface ParkAccess {
  geoid: string;
  nearestParkDistanceMiles: number | null;
  parksWithin1Mile: number | null;
  source: string;
}

interface FloodRisk {
  geoid: string;
  pctAreaSfha: number | null;
  isHighRisk: "yes" | "no" | "not_determined";
  source: string;
  retrievedAt: string;
}

interface NearestSchool {
  name: string | null;
  designation: string | null;
  distanceMiles: number | null;
}

interface SchoolAccess {
  geoid: string;
  elementary: NearestSchool;
  middle: NearestSchool;
  high: NearestSchool;
  source: string;
  schoolYear: string | null;
}

interface MarketMetrics {
  geoid: string;
  zip: string | null;
  homeValue: number | null;
  pctAppreciation1yr: number | null;
  pctAppreciation5yr: number | null;
  rent: number | null;
  rentYieldPct: number | null;
  dataMonth: string | null;
  source: string;
}

interface CrimeRates {
  geoid: string;
  agencyName: string | null;
  isSheriffFallback: boolean;
  violentRatePer1000: number | null;
  propertyRatePer1000: number | null;
  crimeIndex: number | null;
  crimeRiskBand: "low" | "moderate" | "high" | "very_high" | null;
  year: number | null;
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

function formatSignedPercent(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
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

function formatDate(isoString: string): string {
  return isoString.slice(0, 10);
}

function formatRate(value: number | null, suffix: string, notAvailable: string): string {
  if (value === null) return notAvailable;
  return `${value.toFixed(1)} ${suffix}`;
}

// ISBE's own rating terms (Exemplary...Intensive) aren't self-explanatory to
// someone unfamiliar with Illinois school accountability — mapped here to a
// plain-language A-F grade (same 5 tiers, best to worst) with a traffic-
// light color, which is what's shown as the primary rating. The original
// ISBE term is still shown in small print underneath for transparency.
const DESIGNATION_TO_GRADE: Record<string, { letter: string; labelKey: string; badgeClass: string }> = {
  Exemplary: { letter: "A", labelKey: "gradeExcellent", badgeClass: "bg-emerald-500/20 text-emerald-300" },
  Commendable: { letter: "B", labelKey: "gradeAboveAverage", badgeClass: "bg-teal-500/20 text-teal-300" },
  Targeted: { letter: "C", labelKey: "gradeAverage", badgeClass: "bg-amber-500/20 text-amber-300" },
  Comprehensive: { letter: "D", labelKey: "gradeBelowAverage", badgeClass: "bg-orange-500/20 text-orange-300" },
  Intensive: { letter: "F", labelKey: "gradeNeedsImprovement", badgeClass: "bg-rose-500/20 text-rose-300" },
};

function schoolGrade(designation: string | null): { letter: string; labelKey: string; badgeClass: string } | null {
  return designation ? (DESIGNATION_TO_GRADE[designation] ?? null) : null;
}

// The emoji themselves double as the "colored dot" — Low/Moderate/High/Very
// High map to the same green-to-red progression used elsewhere in the panel.
const CRIME_RISK_BAND_STYLE: Record<
  "low" | "moderate" | "high" | "very_high",
  { emoji: string; labelKey: string; badgeClass: string }
> = {
  low: { emoji: "🟢", labelKey: "low", badgeClass: "bg-emerald-500/20 text-emerald-300" },
  moderate: { emoji: "🟡", labelKey: "moderate", badgeClass: "bg-amber-500/20 text-amber-300" },
  high: { emoji: "🟠", labelKey: "high", badgeClass: "bg-orange-500/20 text-orange-300" },
  very_high: { emoji: "🔴", labelKey: "very_high", badgeClass: "bg-rose-500/20 text-rose-300" },
};

export default function TractPanel({
  selectedTract,
  searchOutOfCoverage,
  investmentGradeLoading,
  investmentGradeResult,
  investmentGradeScores,
  investmentGradeWeights,
}: TractPanelProps) {
  const { t } = useLanguage();
  const geoid = selectedTract?.geoid ?? null;

  const investmentGradeTotalWeight = INVESTMENT_GRADE_METRICS.reduce(
    (sum, m) => sum + investmentGradeWeights[m.id],
    0
  );

  const demographics = useTractLayer<Demographics>(
    geoid ? `/api/tracts/${geoid}/demographics` : null
  );
  const opportunityZone = useTractLayer<OpportunityZone>(
    geoid ? `/api/tracts/${geoid}/opportunity-zone` : null
  );
  const railAccess = useTractLayer<RailAccess>(
    geoid ? `/api/tracts/${geoid}/rail-access` : null
  );
  const groceryAccess = useTractLayer<GroceryAccess>(
    geoid ? `/api/tracts/${geoid}/grocery-access` : null
  );
  const hospitalAccess = useTractLayer<HospitalAccess>(
    geoid ? `/api/tracts/${geoid}/hospital-access` : null
  );
  const parkAccess = useTractLayer<ParkAccess>(
    geoid ? `/api/tracts/${geoid}/park-access` : null
  );
  const floodRisk = useTractLayer<FloodRisk>(
    geoid ? `/api/tracts/${geoid}/flood-risk` : null
  );
  const schoolAccess = useTractLayer<SchoolAccess>(
    geoid ? `/api/tracts/${geoid}/school-access` : null
  );
  const marketMetrics = useTractLayer<MarketMetrics>(
    geoid ? `/api/tracts/${geoid}/market-metrics` : null
  );
  const crimeRates = useTractLayer<CrimeRates>(
    geoid ? `/api/tracts/${geoid}/crime-rates` : null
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

          <CollapsibleSection
            title={t("panel.investmentGradeTitle")}
            infoTextKey="info.investmentGrade"
            headline={
              !investmentGradeLoading ? (
                investmentGradeResult?.letterGrade ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-sm font-bold normal-case text-white"
                    style={{ backgroundColor: INVESTMENT_GRADE_BAND_COLORS[investmentGradeResult.letterGrade] }}
                  >
                    {investmentGradeResult.letterGrade}
                  </span>
                ) : (
                  <span
                    className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold normal-case text-white"
                    style={{ backgroundColor: INVESTMENT_GRADE_INSUFFICIENT_COLOR }}
                  >
                    {t("panel.investmentGradeInsufficient")}
                  </span>
                )
              ) : null
            }
          >
            {investmentGradeLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingInvestmentGrade")}</p>
            )}
            {!investmentGradeLoading && (!investmentGradeResult || !investmentGradeScores) && (
              <p className="text-sm text-slate-400">{t("panel.investmentGradeUnavailable")}</p>
            )}
            {!investmentGradeLoading && investmentGradeResult && investmentGradeScores && (
              <>
                <p className="mb-3 text-xs text-slate-500">
                  {t("panel.investmentGradeCompletenessText", {
                    pct: Math.round(investmentGradeResult.completenessPct).toString(),
                  })}
                </p>
                <dl className="flex flex-col gap-2.5">
                  {INVESTMENT_GRADE_METRICS.map((metric) => {
                    const score = investmentGradeScores[metric.id] ?? null;
                    const share =
                      investmentGradeTotalWeight > 0
                        ? (investmentGradeWeights[metric.id] / investmentGradeTotalWeight) * 100
                        : 0;
                    return (
                      <div key={metric.id} className="flex items-center justify-between gap-2">
                        <dt className="text-sm text-slate-300">{t(metric.labelKey)}</dt>
                        <dd className="flex shrink-0 items-center gap-2 text-sm">
                          <span className="text-slate-100">
                            {score === null ? na : Math.round(score)}
                          </span>
                          <span className="w-14 text-right text-xs text-slate-500">
                            {t("panel.investmentGradeWeightText", { pct: share.toFixed(0) })}
                          </span>
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.opportunityZoneTitle")} infoTextKey="info.opportunityZone">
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
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.railAccessTitle")}>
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
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.groceryAccessTitle")} infoTextKey="info.grocery">
            {groceryAccess.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingGroceryAccess")}</p>
            )}
            {(groceryAccess.result?.status === "unavailable" ||
              groceryAccess.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.groceryAccessUnavailable")}</p>
            )}
            {groceryAccess.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.nearestGroceryDistance")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatMiles(groceryAccess.result.data.nearestStoreDistanceMiles, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.groceryStoresWithin1Mile")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(groceryAccess.result.data.storesWithin1Mile, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {groceryAccess.result.data.source}
                </p>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.hospitalAccessTitle")} infoTextKey="info.hospital">
            {hospitalAccess.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingHospitalAccess")}</p>
            )}
            {(hospitalAccess.result?.status === "unavailable" ||
              hospitalAccess.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.hospitalAccessUnavailable")}</p>
            )}
            {hospitalAccess.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.nearestHospitalDistance")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatMiles(hospitalAccess.result.data.nearestHospitalDistanceMiles, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.hospitalsWithin5Miles")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(hospitalAccess.result.data.hospitalsWithin5Miles, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {hospitalAccess.result.data.source}
                </p>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.parkAccessTitle")} infoTextKey="info.park">
            {parkAccess.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingParkAccess")}</p>
            )}
            {(parkAccess.result?.status === "unavailable" ||
              parkAccess.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.parkAccessUnavailable")}</p>
            )}
            {parkAccess.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.nearestParkDistance")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatMiles(parkAccess.result.data.nearestParkDistanceMiles, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.parksWithin1Mile")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatNumber(parkAccess.result.data.parksWithin1Mile, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {parkAccess.result.data.source}
                </p>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.floodRiskTitle")} infoTextKey="info.flood">
            {floodRisk.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingFloodRisk")}</p>
            )}
            {(floodRisk.result?.status === "unavailable" || floodRisk.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.floodRiskUnavailable")}</p>
            )}
            {floodRisk.result?.status === "loaded" && (
              <>
                {floodRisk.result.data.isHighRisk === "not_determined" ? (
                  <span className="inline-block rounded-md bg-amber-500/20 px-3 py-1 text-sm font-semibold text-amber-300">
                    {t("panel.floodRiskNotDetermined")}
                  </span>
                ) : (
                  <span
                    className={`inline-block rounded-md px-3 py-1 text-sm font-semibold ${
                      floodRisk.result.data.isHighRisk === "yes"
                        ? "bg-rose-500/20 text-rose-300"
                        : "bg-slate-700 text-slate-300"
                    }`}
                  >
                    {t("panel.floodRiskPercentText", {
                      pct: (floodRisk.result.data.pctAreaSfha ?? 0).toFixed(1),
                    })}
                  </span>
                )}
                <p className="mt-2 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {floodRisk.result.data.source}
                </p>
                <p className="text-xs text-slate-500">
                  {t("panel.floodRiskRetrievedText", {
                    date: formatDate(floodRisk.result.data.retrievedAt),
                  })}
                </p>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.schoolRatingsTitle")} infoTextKey="info.school">
            {schoolAccess.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingSchoolAccess")}</p>
            )}
            {(schoolAccess.result?.status === "unavailable" || schoolAccess.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.schoolAccessUnavailable")}</p>
            )}
            {schoolAccess.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  {(
                    [
                      ["elementarySchool", schoolAccess.result.data.elementary],
                      ["middleSchool", schoolAccess.result.data.middle],
                      ["highSchool", schoolAccess.result.data.high],
                    ] as const
                  ).map(([labelKey, school]) => {
                    const grade = schoolGrade(school.designation);
                    return (
                      <div key={labelKey}>
                        <dt className="text-xs text-slate-400">{t(`panel.${labelKey}`)}</dt>
                        <dd className="text-lg text-slate-100">{school.name ?? na}</dd>
                        <dd className="mt-1 flex items-center gap-2">
                          <span
                            className={`inline-block rounded-md px-3 py-1 text-sm font-semibold ${
                              grade ? grade.badgeClass : "bg-slate-700 text-slate-300"
                            }`}
                          >
                            {grade ? `${grade.letter} – ${t(`panel.${grade.labelKey}`)}` : t("panel.schoolNotRated")}
                          </span>
                          <span className="text-sm text-slate-400">
                            {t("panel.schoolDistanceLabel")}: {formatMiles(school.distanceMiles, na)}
                          </span>
                        </dd>
                        {school.designation && (
                          <dd className="mt-0.5 text-xs text-slate-500">
                            {t("panel.schoolIsbeTermLabel")}: {school.designation}
                          </dd>
                        )}
                      </div>
                    );
                  })}
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {schoolAccess.result.data.source}
                </p>
                {schoolAccess.result.data.schoolYear && (
                  <p className="text-xs text-slate-500">
                    {t("panel.schoolYearLabel")}: {schoolAccess.result.data.schoolYear}
                  </p>
                )}
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.marketMetricsTitle")} infoTextKey="info.marketMetrics">
            {marketMetrics.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingMarketMetrics")}</p>
            )}
            {(marketMetrics.result?.status === "unavailable" || marketMetrics.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.marketMetricsUnavailable")}</p>
            )}
            {marketMetrics.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.homeValueLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(marketMetrics.result.data.homeValue, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.appreciation1yrLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatSignedPercent(marketMetrics.result.data.pctAppreciation1yr, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.appreciation5yrLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatSignedPercent(marketMetrics.result.data.pctAppreciation5yr, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.rentLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatCurrency(marketMetrics.result.data.rent, na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.rentYieldLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatPercent(marketMetrics.result.data.rentYieldPct, na)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {marketMetrics.result.data.source}
                </p>
                <p className="text-xs text-slate-500">
                  {marketMetrics.result.data.zip && (
                    <>
                      {t("panel.marketMetricsZipLabel")}: {marketMetrics.result.data.zip}
                      {" · "}
                    </>
                  )}
                  {marketMetrics.result.data.dataMonth && (
                    <>
                      {t("panel.dataMonthLabel")}: {formatDate(marketMetrics.result.data.dataMonth)}
                    </>
                  )}
                </p>
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection
            title={t("panel.crimeTitle")}
            infoTextKey="info.crime"
            headline={
              crimeRates.result?.status === "loaded" && crimeRates.result.data.crimeRiskBand ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold normal-case ${CRIME_RISK_BAND_STYLE[crimeRates.result.data.crimeRiskBand].badgeClass}`}
                >
                  <span aria-hidden="true">{CRIME_RISK_BAND_STYLE[crimeRates.result.data.crimeRiskBand].emoji}</span>
                  {t(`panel.crimeRiskBand.${CRIME_RISK_BAND_STYLE[crimeRates.result.data.crimeRiskBand].labelKey}`)}
                </span>
              ) : crimeRates.result?.status === "loaded" ||
                crimeRates.result?.status === "unavailable" ||
                crimeRates.result?.status === "error" ? (
                <span className="inline-flex items-center rounded-md bg-slate-700 px-2 py-0.5 text-xs font-semibold normal-case text-slate-300">
                  {t("panel.crimeRiskNotAvailable")}
                </span>
              ) : null
            }
          >
            {crimeRates.isLoading && (
              <p className="text-sm text-slate-400">{t("panel.loadingCrime")}</p>
            )}
            {(crimeRates.result?.status === "unavailable" || crimeRates.result?.status === "error") && (
              <p className="text-sm text-slate-400">{t("panel.crimeUnavailable")}</p>
            )}
            {crimeRates.result?.status === "loaded" && (
              <>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.violentRateLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatRate(crimeRates.result.data.violentRatePer1000, t("panel.ratePer1000Suffix"), na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.propertyRateLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {formatRate(crimeRates.result.data.propertyRatePer1000, t("panel.ratePer1000Suffix"), na)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">{t("panel.crimeAgencyLabel")}</dt>
                    <dd className="text-lg text-slate-100">
                      {crimeRates.result.data.agencyName ?? na}
                      {crimeRates.result.data.isSheriffFallback && (
                        <span className="ml-1 text-sm text-slate-400">{t("panel.crimeApproximateSuffix")}</span>
                      )}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 text-xs text-slate-500">
                  {t("panel.sourceLabel")}: {crimeRates.result.data.source}
                </p>
                {crimeRates.result.data.year && (
                  <p className="text-xs text-slate-500">
                    {t("panel.crimeYearLabel")}: {crimeRates.result.data.year}
                  </p>
                )}
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title={t("panel.demographicsTitle")}>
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
          </CollapsibleSection>
        </>
      ) : searchOutOfCoverage ? (
        <p className="text-sm text-slate-400">{t("panel.searchOutOfCoverage")}</p>
      ) : (
        <p className="text-sm text-slate-400">{t("clickPrompt")}</p>
      )}
    </aside>
  );
}
