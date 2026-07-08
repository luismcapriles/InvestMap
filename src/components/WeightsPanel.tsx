"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import CollapsibleSection from "./CollapsibleSection";
import {
  INVESTMENT_GRADE_DEFAULT_WEIGHTS,
  INVESTMENT_GRADE_METRICS,
  INVESTMENT_GRADE_STRATEGY_PRESETS,
  weightsEqual,
  type InvestmentGradeMetricId,
} from "@/lib/investmentGrade";

interface WeightsPanelProps {
  weights: Record<InvestmentGradeMetricId, number>;
  onChange: (weights: Record<InvestmentGradeMetricId, number>) => void;
  onReset: () => void;
}

/** Weight sliders for the Investment Grade's nine metrics, plus a strategy
 * preset selector above them. Weights are RELATIVE — they don't need to
 * sum to 100, so each slider shows both its raw value and its EFFECTIVE
 * SHARE (its value as a percentage of the total across all sliders),
 * which is what actually determines the grade (see computeGrades in
 * src/lib/investmentGrade.ts). Collapsed by default so nine sliders don't
 * dominate the map corner.
 *
 * The active preset is DERIVED by comparing the current weights against
 * each preset (and the default) rather than tracked as separate state —
 * so moving even one slider after picking a preset naturally falls
 * through to "Custom" with no extra bookkeeping to keep in sync. */
export default function WeightsPanel({ weights, onChange, onReset }: WeightsPanelProps) {
  const { t } = useLanguage();
  const totalWeight = INVESTMENT_GRADE_METRICS.reduce((sum, m) => sum + weights[m.id], 0);
  const activePreset = INVESTMENT_GRADE_STRATEGY_PRESETS.find((p) => weightsEqual(p.weights, weights));
  const isDefault = !activePreset && weightsEqual(weights, INVESTMENT_GRADE_DEFAULT_WEIGHTS);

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

        <ul className="mb-4 flex flex-col gap-1.5">
          {INVESTMENT_GRADE_STRATEGY_PRESETS.map((preset) => (
            <li key={preset.id}>
              <button
                type="button"
                onClick={() => onChange(preset.weights)}
                className={`w-full rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                  activePreset?.id === preset.id
                    ? "border-sky-500 bg-sky-500/10"
                    : "border-slate-700 hover:border-slate-500"
                }`}
              >
                <span className="block text-sm font-semibold text-slate-100">{preset.name}</span>
                <span className="block text-xs text-slate-400">{t(preset.descriptionKey)}</span>
              </button>
            </li>
          ))}
        </ul>

        <ul className="flex flex-col gap-3">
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
