"use client";

import { useState, type ReactNode } from "react";
import InfoButton from "./InfoButton";

interface CollapsibleSectionProps {
  title: string;
  /** i18n key for an optional info button next to the title. */
  infoTextKey?: string;
  /** Optional summary content shown next to the title, visible whether the
   * section is expanded or collapsed — e.g. a colored risk-level badge that
   * should read at a glance without opening the section. Reusable by any
   * future metric needing an at-a-glance headline (not just crime risk). */
  headline?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** A panel section with a heading that toggles its contents open/closed —
 * arrow points down when collapsed (click to expand), up when expanded
 * (click to collapse). Reusable across every tract-detail section. */
export default function CollapsibleSection({
  title,
  infoTextKey,
  headline,
  defaultOpen = true,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="border-t border-slate-800 pt-4">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
        className="flex cursor-pointer items-center justify-between text-sm font-semibold uppercase tracking-wide text-slate-400"
      >
        <span className="flex items-center gap-2">
          {title}
          {headline}
          {infoTextKey && (
            <span onClick={(event) => event.stopPropagation()}>
              <InfoButton textKey={infoTextKey} />
            </span>
          )}
        </span>
        <svg
          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>
      {open && <div className="mt-3">{children}</div>}
    </div>
  );
}
