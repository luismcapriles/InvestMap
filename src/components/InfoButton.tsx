"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "@/i18n/LanguageProvider";

interface InfoButtonProps {
  /** i18n key (e.g. "info.opportunityZone") whose value is shown in the popover. */
  textKey: string;
}

/** A small "i" icon that shows a short translated explanation on click/tap.
 * Reusable: attach to any metric by passing a different textKey.
 *
 * The popover is rendered via a portal straight to document.body, fixed-
 * positioned from the button's own screen coordinates — not nested inside
 * whatever panel the button lives in. Two floating panels that both use
 * backdrop-blur (e.g. the Investment Grade legend and Chicago Overlays
 * panel) each create their own CSS stacking context, so a popover
 * z-indexed only within its own panel can still be painted OVER by a
 * later sibling panel regardless of that z-index. Portaling to the
 * document root sidesteps this entirely. */
export default function InfoButton({ textKey }: InfoButtonProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;

    function updatePosition() {
      const rect = buttonRef.current!.getBoundingClientRect();
      setPosition({ top: rect.bottom + 6, left: rect.left + rect.width / 2 });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      const insideButton = buttonRef.current?.contains(target);
      const insidePopover = popoverRef.current?.contains(target);
      if (!insideButton && !insidePopover) setOpen(false);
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
    <span className="inline-flex items-center">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t("info.buttonLabel")}
        aria-expanded={open}
        className="ml-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-500 text-[10px] font-semibold leading-none text-slate-400 hover:border-sky-400 hover:text-sky-300"
      >
        i
      </button>
      {open &&
        position &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ position: "fixed", top: position.top, left: position.left, transform: "translateX(-50%)" }}
            className="z-50 w-48 rounded-md border border-slate-700 bg-slate-800 p-3 text-xs font-normal leading-snug text-slate-200 shadow-lg"
          >
            {t(textKey)}
          </div>,
          document.body
        )}
    </span>
  );
}
