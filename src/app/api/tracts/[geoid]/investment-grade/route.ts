import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { INVESTMENT_GRADE_DEFAULT_WEIGHTS, INVESTMENT_GRADE_METRICS } from "@/lib/investmentGrade";

export const dynamic = "force-dynamic";

interface InvestmentGradeRow {
  geoid: string;
  crime_score: string | null;
  appreciation_score: string | null;
  income_score: string | null;
  transit_score: string | null;
  owner_occupancy_score: string | null;
  schools_score: string | null;
  population_growth_score: string | null;
  vacancy_score: string | null;
  rent_yield_score: string | null;
  grade_score: string | null;
  letter_grade: string | null;
  completeness_pct: string | null;
}

// investment_grade's *_score columns, keyed by metric id — same mapping
// loaders/investment-grade.ts uses, so the panel breakdown always lines up
// with whatever METRICS/weights src/lib/investmentGrade.ts currently has.
const METRIC_COLUMN: Record<string, keyof InvestmentGradeRow> = {
  crime: "crime_score",
  appreciation: "appreciation_score",
  income: "income_score",
  transit: "transit_score",
  ownerOccupancy: "owner_occupancy_score",
  schools: "schools_score",
  populationGrowth: "population_growth_score",
  vacancy: "vacancy_score",
  rentYield: "rent_yield_score",
};

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/tracts/[geoid]/investment-grade">
) {
  const { geoid } = await ctx.params;

  const rows = await query<InvestmentGradeRow>(
    `SELECT geoid, crime_score, appreciation_score, income_score, transit_score,
            owner_occupancy_score, schools_score, population_growth_score,
            vacancy_score, rent_yield_score, grade_score, letter_grade, completeness_pct
     FROM investment_grade
     WHERE geoid = $1`,
    [geoid]
  );

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No Investment Grade data loaded for this tract yet." },
      { status: 404 }
    );
  }

  const row = rows[0];
  const toNumber = (value: string | null) => (value === null ? null : Number(value));

  const metrics = INVESTMENT_GRADE_METRICS.map((metric) => ({
    id: metric.id,
    score: toNumber(row[METRIC_COLUMN[metric.id]]),
    weight: INVESTMENT_GRADE_DEFAULT_WEIGHTS[metric.id],
  }));

  return NextResponse.json({
    geoid: row.geoid,
    gradeScore: toNumber(row.grade_score),
    letterGrade: row.letter_grade,
    completenessPct: toNumber(row.completeness_pct),
    metrics,
  });
}
