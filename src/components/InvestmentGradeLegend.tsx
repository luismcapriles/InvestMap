"use client";

import { useLanguage } from "@/i18n/LanguageProvider";
import InfoButton from "./InfoButton";
import {
  INVESTMENT_GRADE_BAND_COLORS,
  INVESTMENT_GRADE_BANDS,
  INVESTMENT_GRADE_INSUFFICIENT_COLOR,
} from "@/lib/investmentGrade";

interface InvestmentGradeLegendProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

/** Floating control for the headline Investment Grade map layer — an
 * on/off switch (on by default) plus a color-swatch legend for the A+-D
 * bands and "insufficient data" gray, so the fill colors on the map are
 * never a mystery. */
export default function InvestmentGradeLegend({ enabled, onToggle }: InvestmentGradeLegendProps) {
  const { t } = useLanguage();

  return (
    <div className="w-64 rounded-lg border border-slate-700 bg-slate-900/95 p-3 shadow-lg backdrop-blur">
      <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onToggle(event.target.checked)}
          className="h-3.5 w-3.5 shrink-0 accent-sky-500"
        />
        <span className="flex-1 text-xs font-semibold uppercase tracking-wide text-slate-300">
          {t("layers.investmentGrade")}
        </span>
        <InfoButton textKey="info.investmentGrade" />
      </label>
      {enabled && (
        <div className="mt-2.5 flex items-end gap-2">
          {INVESTMENT_GRADE_BANDS.map((band) => (
            <div key={band} className="flex flex-col items-center gap-1">
              <span
                className="h-3 w-6 rounded-sm"
                style={{ backgroundColor: INVESTMENT_GRADE_BAND_COLORS[band] }}
                aria-hidden="true"
              />
              <span className="text-[10px] text-slate-400">{band}</span>
            </div>
          ))}
          <div className="flex flex-col items-center gap-1">
            <span
              className="h-3 w-6 rounded-sm"
              style={{ backgroundColor: INVESTMENT_GRADE_INSUFFICIENT_COLOR }}
              aria-hidden="true"
            />
            <span className="text-[10px] text-slate-400">{t("panel.notAvailable")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
