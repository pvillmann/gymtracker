import { z } from "zod";

import type { BodyMetric } from "@/db/schema";
import { RANGE } from "@/lib/health-import";

/**
 * Umsetzung für Health Connect (#80) – reine Funktionen, getestet in
 * tests/health-connect.test.mts. Die Android-App bildet die Schlüssel auf
 * die Konstanten `ExerciseSegment.EXERCISE_SEGMENT_TYPE_*` ab.
 */

/**
 * Segment-Typen, die Health Connect 1.1.0 für Krafttraining kennt und die
 * hier vorkommen. Alles andere wird „WEIGHTLIFTING“ (allgemein).
 */
export type SegmentType =
  | "ARM_CURL"
  | "BACK_EXTENSION"
  | "BARBELL_SHOULDER_PRESS"
  | "BENCH_PRESS"
  | "BENCH_SIT_UP"
  | "DEADLIFT"
  | "DUMBBELL_LATERAL_RAISE"
  | "DUMBBELL_ROW"
  | "LAT_PULL_DOWN"
  | "LATERAL_RAISE"
  | "LEG_CURL"
  | "LEG_EXTENSION"
  | "LEG_PRESS"
  | "LEG_RAISE"
  | "SHOULDER_PRESS"
  | "SQUAT"
  | "WEIGHTLIFTING";

/** Reihenfolge zählt: spezifische Muster vor allgemeinen. */
const RULES: Array<[RegExp, SegmentType]> = [
  [/beinpresse|leg ?press/, "LEG_PRESS"],
  [/beinbeuger|leg ?curl|hamstring/, "LEG_CURL"],
  [/beinstrecker|leg ?extension/, "LEG_EXTENSION"],
  [/beinheben|leg ?raise|knieheben/, "LEG_RAISE"],
  [/kniebeuge|squat|hackenschmidt|hack ?squat/, "SQUAT"],
  [/kreuzheben|deadlift/, "DEADLIFT"],
  [/latzug|lat ?pull|klimmzug|pull ?down/, "LAT_PULL_DOWN"],
  [/bankdr[üu]ck|bench ?press|brustpresse|chest ?press/, "BENCH_PRESS"],
  [/langhantel.*schulter|military|overhead ?press/, "BARBELL_SHOULDER_PRESS"],
  [/schulterdr[üu]ck|shoulder ?press/, "SHOULDER_PRESS"],
  [/kurzhantel.*seitheben|dumbbell.*lateral/, "DUMBBELL_LATERAL_RAISE"],
  [/seitheben|lateral ?raise/, "LATERAL_RAISE"],
  [/kurzhantel.*rudern|dumbbell ?row|einarmig.*rudern/, "DUMBBELL_ROW"],
  [/bizeps|curl/, "ARM_CURL"],
  [/r[üu]ckenstrecker|hyperextension|back ?extension/, "BACK_EXTENSION"],
  [/sit-?up|crunch/, "BENCH_SIT_UP"],
];

export function segmentTypeFor(exerciseName: string): SegmentType {
  const name = exerciseName.toLowerCase();
  return RULES.find(([pattern]) => pattern.test(name))?.[1] ?? "WEIGHTLIFTING";
}

export type SetForSegments = {
  completedAt: number;
  reps: number;
  durationSeconds: number | null;
  type: SegmentType;
};

export type Segment = { start: number; end: number; type: SegmentType; reps: number };

/**
 * Sätze → Zeitabschnitte. Gespeichert ist nur, wann ein Satz fertig war;
 * die Dauer wird geschätzt (Zeit-Sätze: ihre Dauer, sonst ~4 s je
 * Wiederholung, 20–120 s). Health Connect verlangt Abschnitte innerhalb des
 * Trainings und ohne Überlappung – passt ein Satz nicht hinein, fällt er weg.
 */
export function setsToSegments(sets: SetForSegments[], sessionStart: number, sessionEnd: number): Segment[] {
  const sorted = [...sets].sort((a, b) => a.completedAt - b.completedAt);
  const segments: Segment[] = [];
  let previousEnd = sessionStart;
  for (const set of sorted) {
    const end = Math.min(Math.max(set.completedAt, sessionStart), sessionEnd);
    const duration = set.durationSeconds ?? Math.min(120, Math.max(20, set.reps * 4));
    const start = Math.max(previousEnd, end - duration);
    if (end - start < 1) continue;
    segments.push({ start, end, type: set.type, reps: set.durationSeconds ? 0 : Math.max(0, set.reps) });
    previousEnd = end;
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Gegenrichtung: Was die App aus Health Connect liest (#80).

/** Werte, die die App aus Health Connect schickt – Schlaf in Stunden, HRV als RMSSD. */
export const READ_METRICS = ["sleep", "resting_hr", "hrv_rmssd", "steps", "active_energy"] as const satisfies readonly BodyMetric[];

const time = z.number().int().min(946_684_800).max(4_102_444_800);

const readPayload = z.object({
  /** Zeitraum, den die Trainings-Liste vollständig abdeckt – darin Fehlendes wurde gelöscht. */
  window: z.object({ from: time, to: time }),
  metrics: z.array(z.object({ metric: z.enum(READ_METRICS), time, value: z.number().finite() })).max(10_000),
  workouts: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        start: time,
        end: time,
        type: z.string().min(1).max(60),
        title: z.string().max(200).nullable().optional(),
        source: z.string().max(200).nullable().optional(),
      }),
    )
    .max(2_000),
});

export type ReadPayload = z.infer<typeof readPayload>;

/**
 * Prüft, was die App schickt. Unplausible Werte (Messfehler, falsche Einheit)
 * und Trainings ohne Dauer fallen still weg – sie zählen in `dropped`.
 */
export function parseReadPayload(input: unknown): { payload: ReadPayload; dropped: number } | { error: string } {
  const parsed = readPayload.safeParse(input);
  if (!parsed.success) return { error: `Ungültige Daten: ${parsed.error.issues[0]?.path.join(".") || "Format"}` };
  const { window, metrics, workouts } = parsed.data;
  if (window.from > window.to) return { error: "Ungültiger Zeitraum." };
  const keptMetrics = metrics.filter((m) => m.value >= RANGE[m.metric][0] && m.value <= RANGE[m.metric][1]);
  const keptWorkouts = workouts.filter((w) => w.end > w.start && w.end - w.start <= 24 * 3600);
  return {
    payload: { window, metrics: keptMetrics, workouts: keptWorkouts },
    dropped: metrics.length - keptMetrics.length + workouts.length - keptWorkouts.length,
  };
}

/** Health-Connect-Arten (EXERCISE_TYPE_INT_TO_STRING_MAP) auf Deutsch; Unbekanntes bleibt lesbar. */
const WORKOUT_LABELS: Record<string, string> = {
  running: "Laufen",
  running_treadmill: "Laufband",
  walking: "Gehen",
  hiking: "Wandern",
  biking: "Radfahren",
  biking_stationary: "Ergometer",
  swimming_pool: "Schwimmen",
  swimming_open_water: "Schwimmen",
  rowing_machine: "Rudergerät",
  elliptical: "Crosstrainer",
  stair_climbing: "Treppen",
  stair_climbing_machine: "Stepper",
  high_intensity_interval_training: "HIIT",
  yoga: "Yoga",
  pilates: "Pilates",
  strength_training: "Krafttraining",
  weightlifting: "Gewichtheben",
  calisthenics: "Calisthenics",
  football_american: "Football",
  soccer: "Fußball",
  tennis: "Tennis",
  badminton: "Badminton",
  other_workout: "Training",
};

export function workoutLabel(type: string): string {
  return WORKOUT_LABELS[type] ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}
