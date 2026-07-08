"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import CollapsibleSection from "./CollapsibleSection";
import { INVESTMENT_GRADE_METRICS, type InvestmentGradeMetricId } from "@/lib/investmentGrade";
import { useActiveInvestmentStrategy } from "@/hooks/useActiveInvestmentStrategy";

interface WeightsPanelProps {
  weights: Record<InvestmentGradeMetricId, number>;
  onChange: (weights: Record<InvestmentGradeMetricId, number>) => void;
  onReset: () => void;
}

/** Weight sliders for the Investment Grade's nine metrics — a separate
 * collapsible panel from StrategyPanel's preset buttons, right below it.
 * Weights are RELATIVE — they don't need to sum to 100, so each slider
 * shows both its raw value and its EFFECTIVE SHARE (its value as a
 * percentage of the total across all sliders), which is what actually
 * determines the grade (see computeGrades in src/lib/investmentGrade.ts).
 *
 * Picking a strategy in StrategyPanel moves every slider here too — both
 * panels read/write the same `weights` state from page.tsx, so there's
 * nothing extra to wire up for them to stay in sync; the "Strategy: ..."
 * indicator here is derived the identical way StrategyPanel's is (see
 * useActiveInvestmentStrategy), so the two never disagree.
 *
 * The slider list scrolls internally past a handful of rows (max-h-72)
 * rather than growing the whole panel, so nine sliders never push the
 * Chicago Overlays panel below it off-screen. */
export default function WeightsPanel({ weights, onChange, onReset }: WeightsPanelProps) {
  const { t } = useLanguage();
  const totalWeight = INVESTMENT_GRADE_METRICS.reduce((sum, m) => sum + weights[m.id], 0);
  const { activePreset, isDefault } = useActiveInvestmentStrategy(weights);

  return (
    <div className="w-64 rounded-lg border border-slate-700 bg-slate-900/95 p-3 shadow-lg backdrop-blur">
      <CollapsibleSection title={t("layers.weightsPanelTitle")} defaultOpen={false}>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            {t("layers.activeStrategyLabel")}:{" "}
            <span className="text-slate-300">
              {activePreset ? activePreset.name : isDefault ? t("layers.defaultWeights") : t("layers.customWeights")}
            </span>
          </span>
          <button
            type="button"
            onClick={onReset}
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            {t("layers.resetWeights")}
          </button>
        </div>

        <ul className="flex max-h-72 flex-col gap-3 overflow-y-auto pr-1">
          {INVESTMENT_GRADE_METRICS.map((metric) => {
            const share = totalWeight > 0 ? (weights[metric.id] / totalWeight) * 100 : 0;
            return (
              <li key={metric.id}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">{t(metric.labelKey)}</span>
                  <span className="font-mono text-slate-400">{share.toFixed(0)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={weights[metric.id]}
                  onChange={(event) =>
                    onChange({ ...weights, [metric.id]: Number(event.target.value) })
                  }
                  className="w-full accent-sky-500"
                  aria-label={t(metric.labelKey)}
                />
              </li>
            );
          })}
        </ul>
      </CollapsibleSection>
    </div>
  );
}
