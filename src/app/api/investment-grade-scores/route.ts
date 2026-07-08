import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { INVESTMENT_GRADE_METRIC_COLUMNS, INVESTMENT_GRADE_METRICS } from "@/lib/investmentGrade";

export const dynamic = "force-dynamic";

/**
 * Returns every tract's normalized 0-100 per-metric scores in one payload
 * — NOT the composite grade itself, which the browser computes live via
 * computeGrades() (src/lib/investmentGrade.ts) so the weights panel
 * (Phase 4b) can recompute grades for the whole metro without a
 * round-trip per slider change. ~1,900 tracts x 9 numbers is small enough
 * for a single fetch, no pagination or viewport-gating needed (unlike the
 * Chicago-only overlays, which are genuinely large datasets).
 */
export async function GET() {
  const columns = INVESTMENT_GRADE_METRICS.map((m) => INVESTMENT_GRADE_METRIC_COLUMNS[m.id]);
  const rows = await query<Record<string, string | null> & { geoid: string }>(
    `SELECT geoid, ${columns.join(", ")} FROM investment_grade`
  );

  const tracts = rows.map((row) => ({
    geoid: row.geoid,
    scores: Object.fromEntries(
      INVESTMENT_GRADE_METRICS.map((m) => {
        const raw = row[INVESTMENT_GRADE_METRIC_COLUMNS[m.id]];
        return [m.id, raw === null ? null : Number(raw)];
      })
    ),
  }));

  return NextResponse.json({ tracts });
}
