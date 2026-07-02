"use client";

import { useLanguage, type Locale } from "@/i18n/LanguageProvider";

const OPTIONS: { locale: Locale; labelKey: "language.english" | "language.spanish" }[] = [
  { locale: "en", labelKey: "language.english" },
  { locale: "es", labelKey: "language.spanish" },
];

export default function LanguageToggle() {
  const { locale, setLocale, t } = useLanguage();

  return (
    <div className="flex items-center gap-2" aria-label={t("language.label")}>
      {OPTIONS.map((option) => (
        <button
          key={option.locale}
          type="button"
          onClick={() => setLocale(option.locale)}
          aria-pressed={locale === option.locale}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            locale === option.locale
              ? "bg-sky-500 text-slate-950"
              : "bg-slate-800 text-slate-300 hover:bg-slate-700"
          }`}
        >
          {t(option.labelKey)}
        </button>
      ))}
    </div>
  );
}
