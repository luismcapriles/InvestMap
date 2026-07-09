import { jsPDF } from "jspdf";
import { formatDate } from "./formatters";
import type { Translate } from "./report";

/**
 * Renders the same plain-text report string shown in the "Copy for Claude"
 * modal into a paginated PDF, client-side (jsPDF has no server dependency).
 * Kept as a pure function taking the already-built report string rather
 * than re-deriving content, so the PDF can never drift from what's shown
 * on screen or copied to the clipboard.
 */

const PAGE_WIDTH = 612; // US Letter, points
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const BOTTOM = PAGE_HEIGHT - MARGIN;

// jsPDF's standard fonts have no emoji glyphs; the on-screen crime-risk
// band emoji (🟢🟡🟠🔴) would render as blank boxes, so strip them here —
// the translated risk-level word next to them already carries the meaning.
function stripEmoji(text: string): string {
  return text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").replace(/ {2,}/g, " ").trimEnd();
}

export function buildReportPdfFilename(geoid: string, generatedAt: Date): string {
  return `investmap-report-${geoid}-${formatDate(generatedAt.toISOString())}.pdf`;
}

export function buildReportPdf(reportText: string, areaLabel: string, generatedAt: Date, t: Translate): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  let y = MARGIN;

  const ensureSpace = (needed: number) => {
    if (y + needed > BOTTOM) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const wrapAndDraw = (text: string, x: number, width: number, lineHeight: number) => {
    for (const wrapped of doc.splitTextToSize(text, width) as string[]) {
      ensureSpace(lineHeight);
      doc.text(wrapped, x, y);
      y += lineHeight;
    }
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("InvestMap CAP", MARGIN, y);
  y += 20;

  doc.setFontSize(12);
  doc.text(areaLabel, MARGIN, y);
  y += 16;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(`${t("report.generatedOn")}: ${formatDate(generatedAt.toISOString())}`, MARGIN, y);
  doc.setTextColor(0);
  y += 14;

  doc.setDrawColor(200);
  doc.line(MARGIN, y, PAGE_WIDTH - MARGIN, y);
  y += 16;

  for (const rawLine of reportText.split("\n")) {
    const lineText = stripEmoji(rawLine);

    if (lineText.trim() === "") {
      y += 8;
      continue;
    }

    if (lineText.startsWith("# ")) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      ensureSpace(16);
      wrapAndDraw(lineText.slice(2), MARGIN, CONTENT_WIDTH, 16);
      y += 4;
    } else if (lineText.startsWith("## ")) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      ensureSpace(14);
      wrapAndDraw(lineText.slice(3), MARGIN, CONTENT_WIDTH, 14);
      y += 3;
    } else if (lineText.startsWith("---")) {
      ensureSpace(12);
      doc.setDrawColor(210);
      doc.line(MARGIN, y, PAGE_WIDTH - MARGIN, y);
      y += 12;
      const rest = lineText.replace(/^-+\s*/, "").replace(/-+\s*$/, "").trim();
      if (rest) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(130);
        wrapAndDraw(rest, MARGIN, CONTENT_WIDTH, 11);
        doc.setTextColor(0);
      }
    } else if (lineText.startsWith("- ")) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      wrapAndDraw(lineText, MARGIN + 8, CONTENT_WIDTH - 8, 13);
    } else {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      wrapAndDraw(lineText, MARGIN, CONTENT_WIDTH, 13);
    }
  }

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text(`${i} / ${pageCount}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 24, { align: "right" });
  }

  return doc;
}
