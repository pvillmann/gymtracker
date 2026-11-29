/**
 * Kalendertage für die Essensseite (#78): als `2026-11-27` in der Adresse,
 * intern als Unix-Sekunden des Tagesbeginns (Zeitzone des Servers, wie
 * überall in der App).
 */

function startOf(date: Date): number {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return Math.floor(day.getTime() / 1000);
}

/** Tag aus der Adresse; ungültig, in der Zukunft oder älter als ein Jahr → heute. */
export function parseDay(value: string | undefined, now = new Date()): number {
  const today = startOf(now);
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return today;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // 2026-02-31 wird von Date stillschweigend verschoben – dann ist es kein echter Tag.
  if (date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return today;
  const start = startOf(date);
  const yearAgo = new Date(now);
  yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  if (start > today || start < startOf(yearAgo)) return today;
  return start;
}

/** Tagesbeginn ± n Tage (über Datum, nicht Sekunden – Zeitumstellung). */
export function shiftDay(start: number, days: number): number {
  const date = new Date(start * 1000);
  date.setDate(date.getDate() + days);
  return startOf(date);
}

/** `2026-11-27` für die Adresse. */
export function dayParam(start: number): string {
  const d = new Date(start * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** „Heute“, „Gestern“ oder „Fr, 27.11.“. */
export function dayLabel(start: number, now = new Date()): string {
  const today = startOf(now);
  if (start === today) return "Heute";
  if (start === shiftDay(today, -1)) return "Gestern";
  return new Date(start * 1000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
}
