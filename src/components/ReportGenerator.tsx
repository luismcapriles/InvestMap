"use client";

import { useCallback, useState } from "react";
import { useLanguage } from "@/i18n/LanguageProvider";
import type { SelectedTract } from "./MapView";
import {
  INVESTMENT_GRADE_STRATEGY_PRESETS,
  type InvestmentGradeMetricId,
  type InvestmentGradeResult,
} from "@/lib/investmentGrade";
import { useActiveInvestmentStrategy } from "@/hooks/useActiveInvestmentStrategy";
import { buildAreaLabel, buildReportText } from "@/lib/report";
import type { TractReportBundle } from "@/lib/tractData";
import ReportModal from "./ReportModal";

interface ReportGeneratorProps {
  selectedTract: SelectedTract;
  investmentGradeResult: InvestmentGradeResult | null;
  investmentGradeScores: Partial<Record<InvestmentGradeMetricId, number | null>> | null;
  investmentGradeWeights: Record<InvestmentGradeMetricId, number>;
}

type Status = "idle" | "pickingStrategy" | "loading" | "ready" | "error";

/**
 * "Generate report" button + strategy picker (Phase 5) for the currently
 * selected tract. The STRATEGY chosen here only frames the analysis
 * prompt's {STRATEGY} placeholder — it's independent of whatever weighting
 * is currently active on the map (Strategy/Weights panels); the report's
 * Investment Grade section always reflects THAT live weighting, and just
 * NOTES which one it is (a preset name, "Default", or "Custom") via
 * useActiveInvestmentStrategy, the same hook the Strategy/Weights panels
 * use so all three can never disagree about what's currently active.
 */
export default function ReportGenerator({
  selectedTract,
  investmentGradeResult,
  investmentGradeScores,
  investmentGradeWeights,
}: ReportGeneratorProps) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<Status>("idle");
  const [reportText, setReportText] = useState<string | null>(null);
  const [areaLabel, setAreaLabel] = useState<string | null>(null);
  const [generatedAt, setGeneratedAt] = useState<Date | null>(null);

  const { activePreset, isDefault } = useActiveInvestmentStrategy(investmentGradeWeights);
  const weightingLabel = activePreset ? activePreset.name : isDefault ? t("layers.defaultWeights") : t("layers.customWeights");

  const generate = useCallback(
    async (strategyName: string) => {
      setStatus("loading");
      try {
        const res = await fetch(`/api/tracts/${selectedTract.geoid}/report`);
        if (!res.ok) throw new Error(`Report fetch failed: HTTP ${res.status}`);
        const bundle = (await res.json()) as TractReportBundle;
        const now = new Date();
        const text = buildReportText(
          t,
          bundle,
          {
            result: investmentGradeResult,
            scores: investmentGradeScores,
            weights: investmentGradeWeights,
            weightingLabel,
          },
          strategyName,
          now
        );
        setReportText(text);
        setAreaLabel(buildAreaLabel(t, bundle.geoid, bundle.countyName, bundle.municipalityName));
        setGeneratedAt(now);
        setStatus("ready");
      } catch (err) {
        console.error("Failed to generate report:", err);
        setStatus("error");
      }
    },
    [selectedTract.geoid, t, investmentGradeResult, investmentGradeScores, investmentGradeWeights, weightingLabel]
  );

  const close = useCallback(() => {
    setStatus("idle");
    setReportText(null);
    setAreaLabel(null);
    setGeneratedAt(null);
  }, []);

  return (
    <div className="border-t border-slate-800 pt-4">
      {status === "idle" && (
        <button
          type="button"
          onClick={() => setStatus("pickingStrategy")}
          className="w-full rounded-md bg-sky-500 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
        >
          {t("report.generateButton")}
        </button>
      )}

      {status === "pickingStrategy" && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t("report.chooseStrategyTitle")}
          </p>
          <ul className="flex flex-col gap-1.5">
            {INVESTMENT_GRADE_STRATEGY_PRESETS.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  onClick={() => void generate(preset.name)}
                  className="w-full rounded-md border border-slate-700 px-2.5 py-1.5 text-left hover:border-sky-500"
                >
                  <span className="block text-sm font-semibold text-slate-100">{preset.name}</span>
                  <span className="block text-xs text-slate-400">{t(preset.descriptionKey)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={close}
            className="mt-2 text-xs font-medium text-slate-400 hover:text-slate-200"
          >
            {t("report.close")}
          </button>
        </div>
      )}

      {status === "loading" && <p className="text-sm text-slate-400">{t("report.generateButton")}…</p>}

      {status === "error" && (
        <div>
          <p className="mb-2 text-sm text-rose-400">{t("panel.investmentGradeUnavailable")}</p>
          <button
            type="button"
            onClick={close}
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            {t("report.close")}
          </button>
        </div>
      )}

      {status === "ready" && reportText && areaLabel && generatedAt && (
        <ReportModal
          reportText={reportText}
          areaLabel={areaLabel}
          geoid={selectedTract.geoid}
          generatedAt={generatedAt}
          onClose={close}
        />
      )}
    </div>
  );
}
