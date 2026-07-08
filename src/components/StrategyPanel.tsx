"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import CollapsibleSection from "./CollapsibleSection";
import { INVESTMENT_GRADE_STRATEGY_PRESETS, type InvestmentGradeMetricId } from "@/lib/investmentGrade";
import { useActiveInvestmentStrategy } from "@/hooks/useActiveInvestmentStrategy";

interface StrategyPanelProps {
  weights: Record<InvestmentGradeMetricId, number>;
  onChange: (weights: Record<InvestmentGradeMetricId, number>) => void;
  onReset: () => void;
}

/** Strategy preset picker for the Investment Grade — separate from
 * WeightsPanel's sliders (which live in their own collapsible panel right
 * below this one) so picking a strategy and fine-tuning weights are two
 * distinct, independently collapsible steps. Selecting a preset here sets
 * every slider in WeightsPanel at once, since both panels share the same
 * `weights` state one level up in page.tsx — there's no separate wiring
 * needed for them to stay in sync. */
export default function StrategyPanel({ weights, onChange, onReset }: StrategyPanelProps) {
  const { t } = useLanguage();
  const { activePreset, isDefault } = useActiveInvestmentStrategy(weights);

  return (
    <div className="w-64 rounded-lg border border-slate-700 bg-slate-900/95 p-3 shadow-lg backdrop-blur">
      <CollapsibleSection title={t("layers.strategyPanelTitle")} defaultOpen={false}>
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

        <ul className="flex flex-col gap-1.5">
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
      </CollapsibleSection>
    </div>
  );
}
