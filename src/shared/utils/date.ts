/**
 * Parses a date-only string (e.g. "2026-12-06") as a local date instead of
 * UTC. `new Date("YYYY-MM-DD")` parses as UTC midnight, which then displays
 * as the previous day in any timezone behind UTC (e.g. UTC-5) once it goes
 * through `toLocaleDateString`/`toLocaleString`. Falls back to the native
 * parser for anything that isn't a plain date string (e.g. full ISO
 * timestamps, which don't have this problem).
 */
export function parseLocalDateString(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (match) {
    const [, y, m, d] = match;
    return new Date(Number(y), Number(m) - 1, Number(d));
  }
  return new Date(dateStr);
}

/** Formats a Date as "YYYY-MM-DD" using local date parts (not UTC). */
export function formatLocalDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
