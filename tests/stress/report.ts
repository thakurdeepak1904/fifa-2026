/** Small helper: print one JSON line per stress result so runs are easy to compare. */
export function report(name: string, data: Record<string, unknown>): void {
  // eslint-disable-next-line no-console
  console.log(`STRESS ${name} ${JSON.stringify(data)}`);
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

export function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}
