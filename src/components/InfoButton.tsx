"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/i18n/LanguageProvider";

interface InfoButtonProps {
  /** i18n key (e.g. "info.opportunityZone") whose value is shown in the popover. */
  textKey: string;
}

/** A small "i" icon that shows a short translated explanation on click/tap.
 * Reusable: attach to any metric by passing a different textKey. */
export default function InfoButton({ textKey }: InfoButtonProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <span ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t("info.buttonLabel")}
        aria-expanded={open}
        className="ml-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-500 text-[10px] font-semibold leading-none text-slate-400 hover:border-sky-400 hover:text-sky-300"
      >
        i
      </button>
      {open && (
        <div className="absolute left-1/2 top-6 z-20 w-48 -translate-x-1/2 rounded-md border border-slate-700 bg-slate-800 p-3 text-xs font-normal leading-snug text-slate-200 shadow-lg">
          {t(textKey)}
        </div>
      )}
    </span>
  );
}
