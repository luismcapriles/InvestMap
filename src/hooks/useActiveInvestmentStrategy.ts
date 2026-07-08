"use client";

import { useMemo } from "react";
import {
  INVESTMENT_GRADE_DEFAULT_WEIGHTS,
  INVESTMENT_GRADE_STRATEGY_PRESETS,
  weightsEqual,
  type InvestmentGradeMetricId,
} from "@/lib/investmentGrade";

/** Derives which strategy preset (if any) the current weights match, so
 * the Strategy panel and the Weights panel — two separate components
 * showing the same "Strategy: ..." indicator — can never disagree. Not
 * tracked as its own state: deriving it fresh from `weights` on every
 * render is what makes moving a single slider after picking a preset
 * naturally fall through to "Custom" with no extra bookkeeping. */
export function useActiveInvestmentStrategy(weights: Record<InvestmentGradeMetricId, number>) {
  return useMemo(() => {
    const activePreset = INVESTMENT_GRADE_STRATEGY_PRESETS.find((p) => weightsEqual(p.weights, weights));
    const isDefault = !activePreset && weightsEqual(weights, INVESTMENT_GRADE_DEFAULT_WEIGHTS);
    return { activePreset, isDefault };
  }, [weights]);
}
