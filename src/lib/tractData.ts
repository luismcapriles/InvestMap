/**
 * Shape of each per-tract data layer, shared between TractPanel.tsx (which
 * fetches these individually) and the Phase 5 report bundle
 * (src/app/api/tracts/[geoid]/report/route.ts, which fetches them all at
 * once) — one set of interfaces so the two can never describe the same
 * data differently. Field names match each layer's own API route exactly.
 */

export interface MunicipalityInfo {
  geoid: string;
  /** Dominant municipality name (Phase 3g crosswalk), or null when the
   * tract fell back to its county — an unincorporated area. */
  municipalityName: string | null;
}

export interface Demographics {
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

export interface OpportunityZone {
  geoid: string;
  status: "yes" | "no" | "uncertain";
  matched2010TractGeoid: string | null;
  vintage: string | null;
  source: string;
  sourceKind: string | null;
  coverageDate: string | null;
}

export interface RailStationSummary {
  id: string;
  name: string;
  agency: string;
}

export interface RailAccess {
  geoid: string;
  nearestStationDistanceMiles: number | null;
  stationsWithin1Mile: number | null;
  nearestStationName: string | null;
  nearestStationAgency: string | null;
  stationsInTract: RailStationSummary[];
  source: string;
}

export interface GroceryAccess {
  geoid: string;
  nearestStoreDistanceMiles: number | null;
  storesWithin1Mile: number | null;
  source: string;
}

export interface HospitalAccess {
  geoid: string;
  nearestHospitalDistanceMiles: number | null;
  hospitalsWithin5Miles: number | null;
  source: string;
}

export interface ParkAccess {
  geoid: string;
  nearestParkDistanceMiles: number | null;
  parksWithin1Mile: number | null;
  source: string;
}

export interface FloodRisk {
  geoid: string;
  pctAreaSfha: number | null;
  isHighRisk: "yes" | "no" | "not_determined";
  source: string;
  retrievedAt: string;
}

export interface NearestSchool {
  name: string | null;
  designation: string | null;
  distanceMiles: number | null;
}

export interface SchoolAccess {
  geoid: string;
  elementary: NearestSchool;
  middle: NearestSchool;
  high: NearestSchool;
  source: string;
  schoolYear: string | null;
}

export interface MarketMetrics {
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

export type CrimeRiskBand = "low" | "moderate" | "high" | "very_high";

export interface CrimeRates {
  geoid: string;
  agencyName: string | null;
  isSheriffFallback: boolean;
  violentRatePer1000: number | null;
  propertyRatePer1000: number | null;
  crimeIndex: number | null;
  crimeRiskBand: CrimeRiskBand | null;
  year: number | null;
  source: string;
}

/** ISBE summative designation -> plain-language grade, best to worst.
 * badgeClass is only used by TractPanel's colored pill; the report builder
 * (plain text) just uses letter/labelKey. */
export const SCHOOL_DESIGNATION_GRADE: Record<
  string,
  { letter: string; labelKey: string; badgeClass: string }
> = {
  Exemplary: { letter: "A", labelKey: "gradeExcellent", badgeClass: "bg-emerald-500/20 text-emerald-300" },
  Commendable: { letter: "B", labelKey: "gradeAboveAverage", badgeClass: "bg-teal-500/20 text-teal-300" },
  Targeted: { letter: "C", labelKey: "gradeAverage", badgeClass: "bg-amber-500/20 text-amber-300" },
  Comprehensive: { letter: "D", labelKey: "gradeBelowAverage", badgeClass: "bg-orange-500/20 text-orange-300" },
  Intensive: { letter: "F", labelKey: "gradeNeedsImprovement", badgeClass: "bg-rose-500/20 text-rose-300" },
};

export function schoolGrade(
  designation: string | null
): { letter: string; labelKey: string; badgeClass: string } | null {
  return designation ? (SCHOOL_DESIGNATION_GRADE[designation] ?? null) : null;
}

export const CRIME_RISK_BAND_STYLE: Record<
  CrimeRiskBand,
  { emoji: string; labelKey: string; badgeClass: string }
> = {
  low: { emoji: "🟢", labelKey: "low", badgeClass: "bg-emerald-500/20 text-emerald-300" },
  moderate: { emoji: "🟡", labelKey: "moderate", badgeClass: "bg-amber-500/20 text-amber-300" },
  high: { emoji: "🟠", labelKey: "high", badgeClass: "bg-orange-500/20 text-orange-300" },
  very_high: { emoji: "🔴", labelKey: "very_high", badgeClass: "bg-rose-500/20 text-rose-300" },
};

/** Everything except the Investment Grade (which is weight-dependent and
 * computed client-side, see src/lib/investmentGrade.ts) for one tract, in
 * a single fetch — src/app/api/tracts/[geoid]/report/route.ts. Each field
 * is null if that layer has no data for this tract, same "absence means
 * not loaded" convention as every individual layer route. */
export interface TractReportBundle {
  geoid: string;
  tractCode: string;
  countyName: string;
  /** The tract's dominant incorporated municipality (Phase 3g crosswalk),
   * or null when the tract fell back to its county (unincorporated area) —
   * used to describe the tract's actual submarket in the report, not just
   * its ID. See src/lib/report.ts's buildAreaLabel. */
  municipalityName: string | null;
  demographics: Demographics | null;
  opportunityZone: OpportunityZone | null;
  railAccess: RailAccess | null;
  groceryAccess: GroceryAccess | null;
  hospitalAccess: HospitalAccess | null;
  parkAccess: ParkAccess | null;
  floodRisk: FloodRisk | null;
  schoolAccess: SchoolAccess | null;
  marketMetrics: MarketMetrics | null;
  crimeRates: CrimeRates | null;
}
