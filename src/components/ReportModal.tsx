"use client";

import { useState } from "react";
import { useLanguage } from "@/i18n/LanguageProvider";
import { buildReportPdf, buildReportPdfFilename } from "@/lib/reportPdf";

interface ReportModalProps {
  reportText: string;
  areaLabel: string;
  geoid: string;
  generatedAt: Date;
  onClose: () => void;
}

/** Full-screen overlay showing the generated report (Phase 5) with
 * "Copy for Claude" and "Download PDF" buttons. The report itself is
 * plain text, built once by src/lib/report.ts and handed down unchanged
 * — this component only displays it and renders it into a PDF
 * (src/lib/reportPdf.ts) on demand. */
export default function ReportModal({ reportText, areaLabel, geoid, generatedAt, onClose }: ReportModalProps) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(reportText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy report:", err);
    }
  }

  function handleDownloadPdf() {
    const doc = buildReportPdf(reportText, areaLabel, generatedAt, t);
    doc.save(buildReportPdfFilename(geoid, generatedAt));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-slate-700 bg-slate-900 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-300">
            {t("report.modalTitle")}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("report.close")}
            className="text-xl leading-none text-slate-400 hover:text-slate-200"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-200">
            {reportText}
          </pre>
        </div>

        <div className="flex items-center gap-2 border-t border-slate-800 px-4 py-3">
          <button
            type="button"
            onClick={handleCopy}
            className="rounded-md bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            {copied ? t("report.copiedConfirmation") : t("report.copyButton")}
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="rounded-md border border-slate-600 px-3 py-1.5 text-sm font-semibold text-slate-200 hover:border-sky-500 hover:text-sky-300"
          >
            {t("report.downloadPdfButton")}
          </button>
        </div>
      </div>
    </div>
  );
}
