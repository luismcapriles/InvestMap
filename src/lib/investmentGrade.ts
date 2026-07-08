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

/** Default weights — the starting point shown when the Phase 4b weights
 * panel first loads (or after "Reset to default"). These sum to 100, but
 * weights are treated as RELATIVE everywhere they're used (see
 * computeGrades below), so a custom set doesn't need to. rentYield
 * defaults to 0 (normalized and stored, but not counted in the grade)
 * since it's a gross proxy, not a true return. */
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

export type InvestmentGradeStrategyId = "buyAndHold" | "brrrr" | "fixAndFlip" | "houseHack";

export interface InvestmentGradeStrategyPreset {
  id: InvestmentGradeStrategyId;
  /** Shown as-is in both languages — these are investing-strategy terms
   * of art (and in BRRRR's case, an acronym), not descriptive prose, so
   * they're not translated. */
  name: string;
  /** i18n key for a short, translated one-line description shown under
   * the name in the preset selector. */
  descriptionKey: string;
  weights: Record<InvestmentGradeMetricId, number>;
}

/** Named weight sets for common investing strategies — starting points a
 * non-expert can pick without having to reason about all nine sliders
 * themselves. Each sums to 100 (like INVESTMENT_GRADE_DEFAULT_WEIGHTS)
 * for readability here, but as with any weights passed to computeGrades,
 * that's not a requirement — only their ratios to each other matter. */
export const INVESTMENT_GRADE_STRATEGY_PRESETS: InvestmentGradeStrategyPreset[] = [
  {
    id: "buyAndHold",
    name: "Buy & Hold",
    descriptionKey: "layers.strategyBuyAndHoldDescription",
    weights: {
      crime: 20,
      appreciation: 20,
      rentYield: 15,
      income: 10,
      ownerOccupancy: 10,
      schools: 10,
      vacancy: 5,
      transit: 5,
      populationGrowth: 5,
    },
  },
  {
    id: "brrrr",
    name: "BRRRR",
    descriptionKey: "layers.strategyBrrrrDescription",
    weights: {
      rentYield: 25,
      appreciation: 20,
      crime: 15,
      income: 10,
      transit: 10,
      vacancy: 10,
      ownerOccupancy: 5,
      populationGrowth: 5,
      schools: 0,
    },
  },
  {
    id: "fixAndFlip",
    name: "Fix & Flip",
    descriptionKey: "layers.strategyFixAndFlipDescription",
    weights: {
      appreciation: 30,
      income: 15,
      schools: 15,
      crime: 15,
      transit: 10,
      ownerOccupancy: 5,
      populationGrowth: 5,
      vacancy: 5,
      rentYield: 0,
    },
  },
  {
    id: "houseHack",
    name: "House Hack",
    descriptionKey: "layers.strategyHouseHackDescription",
    weights: {
      transit: 15,
      rentYield: 15,
      crime: 15,
      schools: 15,
      ownerOccupancy: 10,
      appreciation: 10,
      income: 10,
      vacancy: 5,
      populationGrowth: 5,
    },
  },
];

/** True if two weight sets assign the exact same value to every metric —
 * used to detect which strategy preset (if any, including
 * INVESTMENT_GRADE_DEFAULT_WEIGHTS) the current sliders match, so the UI
 * can show "Custom" the moment a slider diverges from one. */
export function weightsEqual(
  a: Record<InvestmentGradeMetricId, number>,
  b: Record<InvestmentGradeMetricId, number>
): boolean {
  return INVESTMENT_GRADE_METRICS.every((m) => a[m.id] === b[m.id]);
}

/** investment_grade's *_score columns, keyed by metric id — the one place
 * that maps a metric to its stored column name, used by both
 * loaders/investment-grade.ts (writing the columns) and
 * src/app/api/investment-grade-scores/route.ts (reading them for the
 * browser's live recompute). */
export const INVESTMENT_GRADE_METRIC_COLUMNS: Record<InvestmentGradeMetricId, string> = {
  crime: "crime_score",
  appreciation: "appreciation_score",
  income: "income_score",
  transit: "transit_score",
  ownerOccupancy: "owner_occupancy_score",
  schools: "schools_score",
  populationGrowth: "population_growth_score",
  vacancy: "vacancy_score",
  rentYield: "rent_yield_score",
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

/** Applies band cutoffs (INVESTMENT_GRADE_BAND_CUTOFFS by default) to a
 * graded tract's own percentile rank among graded tracts' composite scores
 * (not the raw composite score itself) — this is what guarantees each band
 * holds its intended share of tracts, the same reasoning documented in
 * src/lib/crimeRisk.ts for why bands are cut on a re-ranked percentile
 * rather than the raw blended value. Accepts custom cutoffs so
 * computeGrades below can be reused unchanged if Phase 4b ever exposes the
 * cutoffs themselves as adjustable. */
export function bandForGradePercentile(
  percentile: number,
  cutoffs: Record<InvestmentGradeBand, number> = INVESTMENT_GRADE_BAND_CUTOFFS
): InvestmentGradeBand {
  if (percentile >= cutoffs["A+"]) return "A+";
  if (percentile >= cutoffs.A) return "A";
  if (percentile >= cutoffs.B) return "B";
  if (percentile >= cutoffs.C) return "C";
  return "D";
}

/** Percentile rank of each value in `values`, ASCENDING (0 = lowest, 1 =
 * highest), replicating Postgres's percent_rank() OVER (ORDER BY value
 * ASC) exactly — including tie handling: every value in a tie group gets
 * the same percentile, equal to (count of values strictly below the
 * group) / (n - 1). Kept private to this module; computeGrades is the
 * only caller, so both the server loader and the browser rank identically. */
function computePercentileRanksAscending(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  if (n === 1) return [0];

  const sortedIndices = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const percentiles = new Array<number>(n);

  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[sortedIndices[j + 1]] === values[sortedIndices[i]]) j++;
    const percentile = i / (n - 1);
    for (let k = i; k <= j; k++) percentiles[sortedIndices[k]] = percentile;
    i = j + 1;
  }
  return percentiles;
}

export interface InvestmentGradeInput {
  /** Any stable identifier — a GEOID in this app, but kept generic so
   * computeGrades has no dependency on tracts specifically. */
  id: string;
  /** This tract's normalized 0-100 score per metric (from the
   * investment_grade table's *_score columns) — null/undefined for a
   * metric the tract lacks. */
  scores: Partial<Record<InvestmentGradeMetricId, number | null | undefined>>;
}

export interface InvestmentGradeResult {
  id: string;
  gradeScore: number | null;
  letterGrade: InvestmentGradeBand | null;
  completenessPct: number;
}

export interface InvestmentGradeComputeOptions {
  /** Relative weights — do NOT need to sum to 100; computeGrades always
   * divides by the sum of weights actually available for each tract, so a
   * weight set of e.g. {crime: 3, appreciation: 1} behaves identically to
   * {crime: 75, appreciation: 25}. */
  weights: Record<InvestmentGradeMetricId, number>;
  minCompleteness?: number;
  bandCutoffs?: Record<InvestmentGradeBand, number>;
}

/**
 * THE single source of truth for turning per-metric 0-100 scores into a
 * composite grade — called by both loaders/investment-grade.ts (server,
 * default weights) and the browser (Phase 4b, live-adjustable weights), so
 * the two never compute a grade differently. Pure: no I/O, just math.
 *
 * For each input: weighted-averages whichever metrics it has (weight of
 * 0 or a missing/null score excludes that metric from both the numerator
 * and the weight total — dividing by only the available weight total IS
 * the "rescale the rest to sum to 100" step, no separate rescaling
 * needed). completenessPct is that available weight as a share of the
 * TOTAL weight across all nine metrics (so it's meaningful even when the
 * caller's weights don't sum to 100). Below minCompleteness (default
 * INVESTMENT_GRADE_MIN_COMPLETENESS), gradeScore/letterGrade are null —
 * "insufficient data," never a guessed grade.
 *
 * Then every input with a non-null gradeScore is percentile-ranked against
 * every OTHER input with a non-null gradeScore, and banded via
 * bandForGradePercentile — so, as in Phase 4a, A+ always means "top decile
 * under this weighting," not an absolute score threshold, and changing the
 * weights naturally re-derives the band cutoffs from the new distribution.
 */
export function computeGrades(
  inputs: InvestmentGradeInput[],
  options: InvestmentGradeComputeOptions
): InvestmentGradeResult[] {
  const { weights, minCompleteness = INVESTMENT_GRADE_MIN_COMPLETENESS, bandCutoffs } = options;
  const totalWeight = INVESTMENT_GRADE_METRICS.reduce((sum, m) => sum + (weights[m.id] ?? 0), 0);

  const partial = inputs.map((input) => {
    let weightedSum = 0;
    let availableWeight = 0;
    for (const metric of INVESTMENT_GRADE_METRICS) {
      const score = input.scores[metric.id];
      const weight = weights[metric.id] ?? 0;
      if (score !== null && score !== undefined && weight > 0) {
        weightedSum += score * weight;
        availableWeight += weight;
      }
    }
    const completeness = totalWeight > 0 ? availableWeight / totalWeight : 0;
    const gradeScore =
      availableWeight > 0 && completeness >= minCompleteness ? weightedSum / availableWeight : null;
    return { id: input.id, gradeScore, completenessPct: completeness * 100 };
  });

  const gradedIndices: number[] = [];
  const gradedScores: number[] = [];
  partial.forEach((p, i) => {
    if (p.gradeScore !== null) {
      gradedIndices.push(i);
      gradedScores.push(p.gradeScore);
    }
  });
  const percentiles = computePercentileRanksAscending(gradedScores);

  const bandByIndex = new Map<number, InvestmentGradeBand>();
  gradedIndices.forEach((idx, k) => {
    bandByIndex.set(idx, bandForGradePercentile(percentiles[k], bandCutoffs));
  });

  return partial.map((p, i) => ({
    id: p.id,
    gradeScore: p.gradeScore,
    completenessPct: p.completenessPct,
    letterGrade: bandByIndex.get(i) ?? null,
  }));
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

/** Delay (ms) between the last weight-slider change and MapView actually
 * repainting all ~1,900 tract fill colors — recomputing the grade itself
 * (computeGrades) is cheap and stays instant on every change, but the
 * per-feature map repaint is the expensive part, so only THAT is
 * throttled. Short enough that the map still feels live once a drag
 * pauses or ends. */
export const INVESTMENT_GRADE_RECOLOR_DEBOUNCE_MS = 60;

export const INVESTMENT_GRADE_INSUFFICIENT_COLOR = "#64748b";
