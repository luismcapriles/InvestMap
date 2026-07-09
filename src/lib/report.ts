import {
  INVESTMENT_GRADE_METRICS,
  type InvestmentGradeMetricId,
  type InvestmentGradeResult,
} from "./investmentGrade";
import {
  formatCurrency,
  formatDate,
  formatMiles,
  formatNumber,
  formatPercent,
  formatPopulationChange,
  formatRate,
  formatSignedPercent,
  formatStationName,
} from "./formatters";
import { CRIME_RISK_BAND_STYLE, schoolGrade, type TractReportBundle } from "./tractData";

/** Translate function shape matching useLanguage()'s t() — passed in
 * rather than imported, since this module has no React/DOM dependency
 * (keeps it a plain, testable string builder, callable from a component
 * or, later, a PDF renderer without needing a LanguageProvider). */
export type Translate = (key: string, params?: Record<string, string>) => string;

export interface ReportGradeInfo {
  result: InvestmentGradeResult | null;
  scores: Partial<Record<InvestmentGradeMetricId, number | null>> | null;
  weights: Record<InvestmentGradeMetricId, number>;
  /** Already-translated: a strategy preset's name, or t("layers.defaultWeights")/t("layers.customWeights"). */
  weightingLabel: string;
}

/** Builds the "AREA" label used both as a report section header and
 * filled into the {AREA} prompt placeholder — kept a separate exported
 * function since the UI needs the same string for both. Names the tract's
 * actual submarket (dominant municipality, Phase 3g crosswalk) rather than
 * just its ID, so a pasted-into-Claude analysis researches the right local
 * market instead of generic Chicago-metro conditions. municipalityName is
 * null for tracts that fell back to their county (no dominant incorporated
 * place — an unincorporated area). */
export function buildAreaLabel(t: Translate, geoid: string, countyName: string, municipalityName: string | null): string {
  return municipalityName
    ? t("report.areaLabelWithMunicipality", { municipality: municipalityName, county: countyName, geoid })
    : t("report.areaLabelUnincorporated", { county: countyName, geoid });
}

function line(label: string, value: string): string {
  return `- ${label}: ${value}`;
}

/**
 * Builds the full report text (embedded Claude prompt + all tract data) in
 * the CURRENT locale — every label comes from `t`, so switching the app's
 * language before generating a report changes the report's language too.
 * Pure function: no fetching, no DOM, no clipboard — the caller (Phase 5
 * UI) supplies an already-fetched TractReportBundle and Investment Grade
 * info and gets a single string back, safe to copy or hand to a PDF
 * renderer unchanged.
 */
export function buildReportText(
  t: Translate,
  bundle: TractReportBundle,
  grade: ReportGradeInfo,
  strategyName: string,
  generatedAt: Date
): string {
  const na = t("panel.notAvailable");
  const area = buildAreaLabel(t, bundle.geoid, bundle.countyName, bundle.municipalityName);
  const gradeLabel = grade.result?.letterGrade ?? t("panel.investmentGradeInsufficient");

  const prompt = t("report.analysisPrompt", { AREA: area, STRATEGY: strategyName, GRADE: gradeLabel });

  const sections: string[] = [];

  sections.push(`${t("report.promptHeader")}\n\n${prompt}`);
  sections.push(`--- ${t("report.promptFooter")} ---`);

  sections.push(
    [
      `# ${t("report.modalTitle")}: ${area}`,
      line(t("report.generatedOn"), formatDate(generatedAt.toISOString())),
      line(t("report.strategyFocusLabel"), strategyName),
      line(t("report.weightingLabel"), grade.weightingLabel),
    ].join("\n")
  );

  // Investment Grade + breakdown
  {
    const totalWeight = INVESTMENT_GRADE_METRICS.reduce((sum, m) => sum + grade.weights[m.id], 0);
    const lines = [`## ${t("panel.investmentGradeTitle")}: ${gradeLabel}`];
    if (grade.result) {
      lines.push(
        `- ${t("panel.investmentGradeCompletenessText", {
          pct: Math.round(grade.result.completenessPct).toString(),
        })}`
      );
    }
    if (grade.scores) {
      for (const metric of INVESTMENT_GRADE_METRICS) {
        const score = grade.scores[metric.id] ?? null;
        const share = totalWeight > 0 ? (grade.weights[metric.id] / totalWeight) * 100 : 0;
        lines.push(
          line(
            t(metric.labelKey),
            `${score === null ? na : Math.round(score)}/100 (${share.toFixed(0)}% ${t("report.weightColumnLabel")})`
          )
        );
      }
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Demographics
  {
    const d = bundle.demographics;
    const lines = [`## ${t("panel.demographicsTitle")}`];
    if (d) {
      lines.push(line(t("panel.medianHouseholdIncome"), formatCurrency(d.medianHouseholdIncome, na)));
      lines.push(line(t("panel.pctOwnerOccupied"), formatPercent(d.pctOwnerOccupied, na)));
      lines.push(line(t("panel.pctVacant"), formatPercent(d.pctVacant, na)));
      lines.push(line(t("panel.totalPopulation"), formatNumber(d.totalPopulation, na)));
      lines.push(line(t("panel.pctHispanicLatino"), formatPercent(d.pctHispanicLatino, na)));
      lines.push(line(t("panel.medianHomeValue"), formatCurrency(d.medianHomeValue, na)));
      lines.push(line(t("panel.medianGrossRent"), formatCurrency(d.medianGrossRent, na)));
      const popChange = formatPopulationChange(d.populationChange, d.pctPopulationChange, na);
      lines.push(
        line(
          t("panel.populationChange"),
          d.populationChangeVintage ? `${popChange} (${t("panel.populationChangeVsLabel")} ${d.populationChangeVintage})` : popChange
        )
      );
      lines.push(`${t("panel.sourceLabel")}: ${d.source} (${d.acsVintage})`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Home value & rent
  {
    const m = bundle.marketMetrics;
    const lines = [`## ${t("panel.marketMetricsTitle")}`];
    if (m) {
      lines.push(line(t("panel.homeValueLabel"), formatCurrency(m.homeValue, na)));
      lines.push(line(t("panel.appreciation1yrLabel"), formatSignedPercent(m.pctAppreciation1yr, na)));
      lines.push(line(t("panel.appreciation5yrLabel"), formatSignedPercent(m.pctAppreciation5yr, na)));
      lines.push(line(t("panel.rentLabel"), formatCurrency(m.rent, na)));
      lines.push(line(t("panel.rentYieldLabel"), formatPercent(m.rentYieldPct, na)));
      const zipDate = [
        m.zip ? `${t("panel.marketMetricsZipLabel")}: ${m.zip}` : null,
        m.dataMonth ? `${t("panel.dataMonthLabel")}: ${formatDate(m.dataMonth)}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      lines.push(`${t("panel.sourceLabel")}: ${m.source}${zipDate ? ` (${zipDate})` : ""}`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Opportunity Zone
  {
    const oz = bundle.opportunityZone;
    const lines = [`## ${t("panel.opportunityZoneTitle")}`];
    if (oz) {
      lines.push(line(t("panel.opportunityZoneTitle"), t(`panel.opportunityZone.${oz.status}`)));
      const sourceText = oz.sourceKind ? t(`panel.opportunityZoneSourceKind.${oz.sourceKind}`) : oz.source;
      lines.push(`${t("panel.sourceLabel")}: ${sourceText}`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Transit access
  {
    const r = bundle.railAccess;
    const lines = [`## ${t("panel.railAccessTitle")}`];
    if (r) {
      if (r.stationsInTract.length > 0) {
        lines.push(
          line(
            t("panel.stationsInTract"),
            r.stationsInTract.map((s) => formatStationName(s.name, s.agency)).join("; ")
          )
        );
      } else {
        lines.push(
          line(
            t("panel.noStationsInTract"),
            formatStationName(r.nearestStationName, r.nearestStationAgency) || na
          )
        );
      }
      lines.push(line(t("panel.nearestStationDistance"), formatMiles(r.nearestStationDistanceMiles, na)));
      lines.push(line(t("panel.stationsWithin1Mile"), formatNumber(r.stationsWithin1Mile, na)));
      lines.push(`${t("panel.sourceLabel")}: ${r.source}`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Crime
  {
    const c = bundle.crimeRates;
    const lines = [`## ${t("panel.crimeTitle")}`];
    if (c) {
      const bandText = c.crimeRiskBand
        ? `${CRIME_RISK_BAND_STYLE[c.crimeRiskBand].emoji} ${t(`panel.crimeRiskBand.${CRIME_RISK_BAND_STYLE[c.crimeRiskBand].labelKey}`)}`
        : t("panel.crimeRiskNotAvailable");
      lines.push(line(t("panel.crimeTitle"), bandText));
      lines.push(line(t("panel.violentRateLabel"), formatRate(c.violentRatePer1000, t("panel.ratePer1000Suffix"), na)));
      lines.push(line(t("panel.propertyRateLabel"), formatRate(c.propertyRatePer1000, t("panel.ratePer1000Suffix"), na)));
      const agency = c.agencyName
        ? `${c.agencyName}${c.isSheriffFallback ? ` ${t("panel.crimeApproximateSuffix")}` : ""}`
        : na;
      lines.push(line(t("panel.crimeAgencyLabel"), agency));
      if (c.year) lines.push(line(t("panel.crimeYearLabel"), String(c.year)));
      lines.push(`${t("panel.sourceLabel")}: ${c.source}`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Flood risk
  {
    const f = bundle.floodRisk;
    const lines = [`## ${t("panel.floodRiskTitle")}`];
    if (f) {
      const text =
        f.isHighRisk === "not_determined"
          ? t("panel.floodRiskNotDetermined")
          : t("panel.floodRiskPercentText", { pct: (f.pctAreaSfha ?? 0).toFixed(1) });
      lines.push(line(t("panel.floodRiskTitle"), text));
      lines.push(`${t("panel.sourceLabel")}: ${f.source}`);
      lines.push(t("panel.floodRiskRetrievedText", { date: formatDate(f.retrievedAt) }));
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // School ratings
  {
    const s = bundle.schoolAccess;
    const lines = [`## ${t("panel.schoolRatingsTitle")}`];
    if (s) {
      for (const [labelKey, school] of [
        ["elementarySchool", s.elementary],
        ["middleSchool", s.middle],
        ["highSchool", s.high],
      ] as const) {
        const grade = schoolGrade(school.designation);
        const gradeText = grade ? `${grade.letter} – ${t(`panel.${grade.labelKey}`)}` : t("panel.schoolNotRated");
        lines.push(
          line(
            t(`panel.${labelKey}`),
            `${school.name ?? na} — ${gradeText}, ${t("panel.schoolDistanceLabel")}: ${formatMiles(school.distanceMiles, na)}`
          )
        );
      }
      lines.push(`${t("panel.sourceLabel")}: ${s.source}`);
      if (s.schoolYear) lines.push(`${t("panel.schoolYearLabel")}: ${s.schoolYear}`);
    } else {
      lines.push(na);
    }
    sections.push(lines.join("\n"));
  }

  // Grocery / Hospital / Park access
  {
    const g = bundle.groceryAccess;
    const h = bundle.hospitalAccess;
    const p = bundle.parkAccess;
    const lines = [`## ${t("panel.groceryAccessTitle")} / ${t("panel.hospitalAccessTitle")} / ${t("panel.parkAccessTitle")}`];
    if (g) {
      lines.push(line(t("panel.nearestGroceryDistance"), formatMiles(g.nearestStoreDistanceMiles, na)));
      lines.push(line(t("panel.groceryStoresWithin1Mile"), formatNumber(g.storesWithin1Mile, na)));
      lines.push(`${t("panel.sourceLabel")}: ${g.source}`);
    } else {
      lines.push(line(t("panel.groceryAccessTitle"), na));
    }
    if (h) {
      lines.push(line(t("panel.nearestHospitalDistance"), formatMiles(h.nearestHospitalDistanceMiles, na)));
      lines.push(line(t("panel.hospitalsWithin5Miles"), formatNumber(h.hospitalsWithin5Miles, na)));
      lines.push(`${t("panel.sourceLabel")}: ${h.source}`);
    } else {
      lines.push(line(t("panel.hospitalAccessTitle"), na));
    }
    if (p) {
      lines.push(line(t("panel.nearestParkDistance"), formatMiles(p.nearestParkDistanceMiles, na)));
      lines.push(line(t("panel.parksWithin1Mile"), formatNumber(p.parksWithin1Mile, na)));
      lines.push(`${t("panel.sourceLabel")}: ${p.source}`);
    } else {
      lines.push(line(t("panel.parkAccessTitle"), na));
    }
    sections.push(lines.join("\n"));
  }

  sections.push(`---\n${t("report.footerNote")}`);

  return sections.join("\n\n");
}
