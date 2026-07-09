/**
 * Display formatters shared between TractPanel.tsx and the Phase 5 report
 * builder (src/lib/report.ts) — extracted here (rather than left local to
 * TractPanel) so the report's numbers are formatted IDENTICALLY to what's
 * on screen, not a second hand-maintained copy that could drift.
 */

export function formatCurrency(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatPercent(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return `${value.toFixed(1)}%`;
}

export function formatSignedPercent(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

export function formatNumber(value: number | null, notAvailable: string): string {
  if (value === null) return notAvailable;
  return value.toLocaleString("en-US");
}

export function formatPopulationChange(
  change: number | null,
  pctChange: number | null,
  notAvailable: string
): string {
  if (change === null || pctChange === null) return notAvailable;
  const sign = change >= 0 ? "+" : "";
  return `${sign}${change.toLocaleString("en-US")} (${sign}${pctChange.toFixed(1)}%)`;
}

export function formatMiles(distanceMiles: number | null, notAvailable: string): string {
  if (distanceMiles === null) return notAvailable;
  return `${distanceMiles.toFixed(1)} mi`;
}

export function formatStationName(name: string | null, agency: string | null): string {
  if (!name) return "";
  return agency ? `${name} (${agency})` : name;
}

export function formatDate(isoString: string): string {
  return isoString.slice(0, 10);
}

export function formatRate(value: number | null, suffix: string, notAvailable: string): string {
  if (value === null) return notAvailable;
  return `${value.toFixed(1)} ${suffix}`;
}
