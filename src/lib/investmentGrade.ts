import { CRIME_INDEX_HIGHER_MEANS_MORE_CRIME } from "./crimeRisk";

/**
 * Shared config for the Investment Grade engine (Phase 4a/4b) — the single
 * source of truth for which metrics feed the grade, which direction each
 * one points, how they're weighted by default, and where the letter-grade
 * cutoffs fall. Named constants here, not magic numbers scattered across
 * the loader/API route/panel, so every one of them can be tuned in one
 * place — including, later, by a Phase 4b weight-adjustment UI.
 *
 * NORMALIZATION (Part 1): every metric is converted to a 0-100 PERCENTILE
 * RANK among tracts that have it, oriented so 100 is always the best tract
 * for that metric and 0 the worst — regardless of the metric's own raw
 * units or direction. `direction` says which way the RAW value points
 * (e.g. "higherIsWorse" for crime and vacancy, where a bigger raw number is
 * a bad thing) so the loader knows whether to rank ascending or descending
 * before scoring; once stored, every *_score column already means "higher
 * is better," so Part 2's composite average never needs to re-invert
 * anything.
 *
 * COMPOSITE (Part 2): a tract's grade score is the weighted average of
 * whichever *_score columns it actually has, with missing metrics' weights
 * dropped and the remainder rescaled to sum to 100 — see
 * INVESTMENT_GRADE_MIN_COMPLETENESS for the cutoff below which a tract is
 * "insufficient data" instead of a grade.
 */

export type InvestmentGradeMetricId =
  | "crime"
  | "appreciation"
  | "income"
  | "transit"
  | "ownerOccupancy"
  | "schools"
  | "populationGrowth"
  | "vacancy"
  | "rentYield";

export type InvestmentGradeMetricDirection = "higherIsBetter" | "higherIsWorse";

export interface InvestmentGradeMetric {
  id: InvestmentGradeMetricId;
  /** i18n key for this metric's label in the panel's grade breakdown. */
  labelKey: string;
  /** Which way the RAW value (before normalization) points — see file
   * header. "higherIsWorse" covers both true "bad" metrics (crime,
   * vacancy) and distance-like metrics (transit: a bigger raw distance is
   * worse, so closer stations correctly score higher). */
  direction: InvestmentGradeMetricDirection;
}

export const INVESTMENT_GRADE_METRICS: InvestmentGradeMetric[] = [
  {
    id: "crime",
    labelKey: "panel.investmentGradeMetrics.crime",
    // Imported from crimeRisk.ts, not re-declared here — see that file.
    direction: CRIME_INDEX_HIGHER_MEANS_MORE_CRIME ? "higherIsWorse" : "higherIsBetter",
  },
  { id: "appreciation", labelKey: "panel.investmentGradeMetrics.appreciation", direction: "higherIsBetter" },
  { id: "income", labelKey: "panel.investmentGradeMetrics.income", direction: "higherIsBetter" },
  { id: "transit", labelKey: "panel.investmentGradeMetrics.transit", direction: "higherIsWorse" },
  { id: "ownerOccupancy", labelKey: "panel.investmentGradeMetrics.ownerOccupancy", direction: "higherIsBetter" },
  { id: "schools", labelKey: "panel.investmentGradeMetrics.schools", direction: "higherIsBetter" },
  { id: "populationGrowth", labelKey: "panel.investmentGradeMetrics.populationGrowth", direction: "higherIsBetter" },
  { id: "vacancy", labelKey: "panel.investmentGradeMetrics.vacancy", direction: "higherIsWorse" },
  { id: "rentYield", labelKey: "panel.investmentGradeMetrics.rentYield", direction: "higherIsBetter" },
];

/** Default weights out of 100 — must sum to 100. Phase 4b is expected to
 * make these adjustable; until then, this object is the only place they're
 * defined. rentYield defaults to 0 (normalized and stored, but not counted
 * in the grade yet) since it's a gross proxy, not a true return. */
export const INVESTMENT_GRADE_DEFAULT_WEIGHTS: Record<InvestmentGradeMetricId, number> = {
  crime: 25,
  appreciation: 25,
  income: 10,
  transit: 10,
  ownerOccupancy: 10,
  schools: 10,
  populationGrowth: 5,
  vacancy: 5,
  rentYield: 0,
};

/** ISBE summative designation → numeric tier, best to worst (confirmed
 * against the same order already used for the school-rating A-F badges in
 * TractPanel.tsx). The schools metric's raw value is the average of
 * whichever of a tract's nearest elementary/middle/high tiers are
 * available, before percentile-ranking like every other metric. */
export const SCHOOL_TIER_SCORES: Record<string, number> = {
  Exemplary: 5,
  Commendable: 4,
  Targeted: 3,
  Comprehensive: 2,
  Intensive: 1,
};

/** A tract's grade score is a weighted average of only its AVAILABLE
 * metrics' scores (missing metrics' weights are dropped and the rest
 * rescaled to sum to 100) — completeness is the share of total intended
 * weight that was actually available. Below this threshold the tract shows
 * "insufficient data" instead of a grade, since averaging just one or two
 * of nine metrics would overstate how much is really known about it. */
export const INVESTMENT_GRADE_MIN_COMPLETENESS = 0.5;

export const INVESTMENT_GRADE_BANDS = ["A+", "A", "B", "C", "D"] as const;
export type InvestmentGradeBand = (typeof INVESTMENT_GRADE_BANDS)[number];

/** Quantile cutoffs over graded tracts' composite score percentile — each
 * value is the LOWER bound (inclusive) of that band, so grades spread
 * across the metro by construction: A+ top 10%, A next 20% (70th-90th
 * percentile), B middle 40% (30th-70th), C next 20% (10th-30th), D bottom
 * 10%. RELATIVE TO THE METRO, not an absolute score threshold — the same
 * composite score could fall in a different band if the metro's overall
 * distribution shifts (e.g. after a data reload). */
export const INVESTMENT_GRADE_BAND_CUTOFFS: Record<InvestmentGradeBand, number> = {
  "A+": 0.9,
  A: 0.7,
  B: 0.3,
  C: 0.1,
  D: 0,
};

/** Applies INVESTMENT_GRADE_BAND_CUTOFFS to a graded tract's own percentile
 * rank among graded tracts' composite scores (not the raw composite score
 * itself) — this is what guarantees each band holds its intended share of
 * tracts, the same reasoning documented in src/lib/crimeRisk.ts for why
 * bands are cut on a re-ranked percentile rather than the raw blended
 * value. */
export function bandForGradePercentile(percentile: number): InvestmentGradeBand {
  if (percentile >= INVESTMENT_GRADE_BAND_CUTOFFS["A+"]) return "A+";
  if (percentile >= INVESTMENT_GRADE_BAND_CUTOFFS.A) return "A";
  if (percentile >= INVESTMENT_GRADE_BAND_CUTOFFS.B) return "B";
  if (percentile >= INVESTMENT_GRADE_BAND_CUTOFFS.C) return "C";
  return "D";
}

/** Shared A+-through-D color scale — the single source of truth for both
 * the map's grade fill layer (MapView.tsx builds a Mapbox "match"
 * expression from this) and the panel's grade badge/legend, so the two
 * never drift apart. Deep green (best) through red (worst); gray for
 * tracts with no grade at all. */
export const INVESTMENT_GRADE_BAND_COLORS: Record<InvestmentGradeBand, string> = {
  "A+": "#065f46",
  A: "#22c55e",
  B: "#eab308",
  C: "#f97316",
  D: "#dc2626",
};

export const INVESTMENT_GRADE_INSUFFICIENT_COLOR = "#64748b";
