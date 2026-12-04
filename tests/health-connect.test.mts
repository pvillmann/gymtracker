import assert from "node:assert/strict";
import { test } from "node:test";

import { segmentTypeFor, setsToSegments } from "@/lib/health-connect";

test("Übung → Segment-Typ: deutsche und englische Namen, Rest allgemein (#80)", () => {
  const cases: Array<[string, string]> = [
    ["Bankdrücken", "BENCH_PRESS"],
    ["Brustpresse", "BENCH_PRESS"],
    ["Kniebeuge E2E", "SQUAT"],
    ["Beinpresse 45°", "LEG_PRESS"],
    ["Beinbeuger liegend", "LEG_CURL"],
    ["Beinstrecker", "LEG_EXTENSION"],
    ["Latzug eng", "LAT_PULL_DOWN"],
    ["Kreuzheben", "DEADLIFT"],
    ["Schulterdrücken Maschine", "SHOULDER_PRESS"],
    ["Seitheben Kabel", "LATERAL_RAISE"],
    ["Kurzhantel Seitheben", "DUMBBELL_LATERAL_RAISE"],
    ["Bizeps Curl", "ARM_CURL"],
    ["Rudern sitzend", "WEIGHTLIFTING"],
    ["Stepper", "WEIGHTLIFTING"],
  ];
  for (const [name, type] of cases) assert.equal(segmentTypeFor(name), type, name);
});

test("Sätze → Abschnitte: im Training, ohne Überlappung, geschätzte Dauer", () => {
  const start = 1_000;
  const end = 4_000;
  const segments = setsToSegments(
    [
      { completedAt: 1_300, reps: 10, durationSeconds: null, type: "SQUAT" },
      // 5 s nach dem vorigen: Dauer wird gekürzt, nicht überlappt.
      { completedAt: 1_305, reps: 10, durationSeconds: null, type: "SQUAT" },
      { completedAt: 2_000, reps: 0, durationSeconds: 60, type: "WEIGHTLIFTING" },
      // Nach dem Ende gespeichert: wird ans Ende geklemmt.
      { completedAt: 9_000, reps: 8, durationSeconds: null, type: "BENCH_PRESS" },
      // Vor dem Start und kein Platz mehr: fällt weg.
      { completedAt: 500, reps: 8, durationSeconds: null, type: "BENCH_PRESS" },
    ],
    start,
    end,
  );
  assert.deepEqual(segments, [
    { start: 1_260, end: 1_300, type: "SQUAT", reps: 10 },
    { start: 1_300, end: 1_305, type: "SQUAT", reps: 10 },
    { start: 1_940, end: 2_000, type: "WEIGHTLIFTING", reps: 0 },
    { start: 3_968, end: 4_000, type: "BENCH_PRESS", reps: 8 },
  ]);
  for (const [i, s] of segments.entries()) {
    assert.ok(s.start >= start && s.end <= end && s.start < s.end);
    if (i > 0) assert.ok(s.start >= segments[i - 1].end);
  }
});
