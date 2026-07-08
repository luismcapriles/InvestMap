/**
 * Shared config for the combined Crime Risk score — imported by both
 * loaders/crime-rates.ts (which computes and stores it) and, eventually,
 * Phase 4's Investment Grade calculation (crime is one of its inputs).
 * Named constants here, not magic numbers scattered across call sites, so
 * either can be tuned in one place.
 *
 * SCORE: each tract's violent rate and property rate are each converted to
 * a PERCENTILE RANK among every tract that has both rates (0 = lowest rate
 * in the metro, 1 = highest), then blended by CRIME_RISK_WEIGHTS — a
 * relative ranking within this metro, not an absolute rate threshold.
 *
 * BANDS: CRIME_RISK_BAND_CUTOFFS (0.25/0.50/0.75) are applied directly to
 * that blended index to produce four risk levels. A tract missing either
 * rate is never banded — crime_index/crime_risk_band stay NULL rather than
 * guessing on a partial pair.
 */

export const CRIME_RISK_WEIGHTS = {
  violent: 0.6,
  property: 0.4,
} as const;

export const CRIME_RISK_BAND_CUTOFFS = {
  low: 0.25,
  moderate: 0.5,
  high: 0.75,
} as const;

export const CRIME_RISK_BANDS = ["low", "moderate", "high", "very_high"] as const;
export type CrimeRiskBand = (typeof CRIME_RISK_BANDS)[number];

/** Applies CRIME_RISK_BAND_CUTOFFS to a tract's blended 0-1 crime index. */
export function bandForCrimeIndex(crimeIndex: number): CrimeRiskBand {
  if (crimeIndex < CRIME_RISK_BAND_CUTOFFS.low) return "low";
  if (crimeIndex < CRIME_RISK_BAND_CUTOFFS.moderate) return "moderate";
  if (crimeIndex < CRIME_RISK_BAND_CUTOFFS.high) return "high";
  return "very_high";
}

/** crime_index (stored in crime_rates.crime_index, computed by
 * loaders/crime-rates.ts using the weights above) is a blended percentile
 * where HIGHER always means MORE crime. src/lib/investmentGrade.ts imports
 * this flag rather than re-declaring crime_index's meaning independently,
 * so there's exactly one place that says which way it points. */
export const CRIME_INDEX_HIGHER_MEANS_MORE_CRIME = true;
