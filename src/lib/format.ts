export function pct(n: number | null | undefined, dp = 2): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  return `${Number(n).toFixed(dp)}%`;
}

export function num(n: number | null | undefined, dp = 0): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  return Number(n).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export function truncate(s: string, max = 28): string {
  return s.length > max ? `${s.slice(0, max - 1)}...` : s;
}
