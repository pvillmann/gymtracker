import assert from "node:assert/strict";
import { test } from "node:test";

import { dayLabel, dayParam, parseDay, shiftDay } from "@/lib/days";

const now = new Date(2026, 10, 29, 15, 30); // So, 29.11.2026, 15:30
const start = (y: number, m: number, d: number) => Math.floor(new Date(y, m - 1, d).getTime() / 1000);

test("Tag aus der Adresse: gültig, sonst heute (#78)", () => {
  assert.equal(parseDay(undefined, now), start(2026, 11, 29));
  assert.equal(parseDay("2026-11-27", now), start(2026, 11, 27));
  // Zukunft, Unsinn, kein echter Tag, älter als ein Jahr → heute.
  for (const bad of ["2026-11-30", "gestern", "2026-02-31", "2025-11-28", "27.11.2026"]) {
    assert.equal(parseDay(bad, now), start(2026, 11, 29), bad);
  }
  assert.equal(parseDay("2025-11-29", now), start(2025, 11, 29));
});

test("Tage verschieben, Adresse und Beschriftung", () => {
  const today = start(2026, 11, 29);
  assert.equal(shiftDay(today, -1), start(2026, 11, 28));
  // Über die Zeitumstellung (25.10.2026) hinweg bleibt es Mitternacht.
  assert.equal(shiftDay(start(2026, 10, 26), -1), start(2026, 10, 25));
  assert.equal(dayParam(start(2026, 3, 5)), "2026-03-05");
  assert.equal(dayLabel(today, now), "Heute");
  assert.equal(dayLabel(shiftDay(today, -1), now), "Gestern");
  assert.match(dayLabel(start(2026, 11, 27), now), /27\.11\./);
});
