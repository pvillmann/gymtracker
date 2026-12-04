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
