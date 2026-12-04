import "server-only";

import { and, asc, eq, gte, inArray, isNotNull, lt, lte, notInArray, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";

import { db } from "@/db";
import { bodyMetrics, exercises, externalWorkouts, meals, movements, users, workoutSets, workouts, type User } from "@/db/schema";
import { sha256Hex } from "@/lib/hash";
import { segmentTypeFor, setsToSegments, type ReadPayload, type Segment } from "@/lib/health-connect";

/**
 * Abgleich für die Android-App (#80): Sie holt hier ab, was sie nach Health
 * Connect schreibt, und liefert, was sie dort liest (Erholung, Trainings
 * anderer Apps). Eigener Schlüssel „gyms_…“ nur für /api/sync – weder der
 * MCP- noch der Import-Schlüssel gelten hier.
 *
 * Nach Health Connect gehen nur selbst erzeugte Daten (Google-Vorgabe):
 * Messungen der Waage über /wiegen, Mahlzeiten und Trainings – nicht, was
 * aus Apple Health oder Feelfit importiert wurde. Die Körperfett-Schätzung
 * bleibt bewusst draußen: Dort sähe sie wie ein Messwert aus.
 */

const PREFIX = "gyms_";
const nowSeconds = () => Math.floor(Date.now() / 1000);
export const SYNC_FORMAT = 1;
export const MAX_SYNC_DAYS = 90;

export async function createSyncToken(user: User): Promise<string> {
  const token = `${PREFIX}${randomBytes(32).toString("base64url")}`;
  await db.update(users).set({ syncTokenHash: sha256Hex(token) }).where(eq(users.id, user.id));
  return token;
}

export async function revokeSyncToken(user: User): Promise<void> {
  await db.update(users).set({ syncTokenHash: null }).where(eq(users.id, user.id));
}

/** Gleiche Regeln wie bei den anderen Schlüsseln: gesperrte Konten kommen nicht rein. */
export async function authenticateSyncToken(token: string): Promise<User | null> {
  if (!token.startsWith(PREFIX)) return null;
  const [user] = await db.select().from(users).where(eq(users.syncTokenHash, sha256Hex(token))).limit(1);
  if (!user || user.disabledAt !== null || user.isSetupAccount) return null;
  return user;
}

export type SyncPayload = {
  format: number;
  /**
   * Zeitraum, den diese Antwort vollständig abdeckt (Unix-Sekunden). Was die
   * App darin geschrieben hat und hier fehlt, wurde in GymTracker gelöscht.
   */
  window: { from: number; to: number };
  /** Messungen der Waage. `id` ist stabil und dient als clientRecordId. */
  weights: Array<{ id: string; time: number; kg: number; version: number }>;
  /** Mahlzeiten; `time` ist der Zeitpunkt des Essens. */
  meals: Array<{
    id: string;
    time: number;
    name: string;
    kcal: number;
    proteinG: number | null;
    carbsG: number | null;
    fatG: number | null;
    version: number;
  }>;
  /**
   * Abgeschlossene Trainings als Krafttraining; jeder Arbeitssatz ein
   * Abschnitt mit Wiederholungen. Gewicht je Satz kennt Health Connect 1.1.0
   * nicht. `version` ist der Abgleich-Zeitpunkt: Trainings lassen sich
   * nachträglich ändern, so überschreibt jeder Abgleich den alten Stand.
   */
  workouts: Array<{ id: string; time: number; end: number; title: string; version: number; segments: Segment[] }>;
};

export async function syncPayload(user: User, days: number): Promise<SyncPayload> {
  const to = nowSeconds();
  const from = to - Math.min(Math.max(1, Math.round(days)), MAX_SYNC_DAYS) * 86_400;
  const rows = await db
    .select({ measuredAt: bodyMetrics.measuredAt, value: bodyMetrics.value })
    .from(bodyMetrics)
    .where(
      and(
        eq(bodyMetrics.userId, user.id),
        eq(bodyMetrics.metric, "weight"),
        eq(bodyMetrics.source, "Waage"),
        gte(bodyMetrics.measuredAt, from),
      ),
    )
    .orderBy(asc(bodyMetrics.measuredAt));

  const mealRows = await db
    .select()
    .from(meals)
    .where(and(eq(meals.userId, user.id), gte(meals.eatenAt, from), lt(meals.eatenAt, to + 1)))
    .orderBy(asc(meals.eatenAt));

  const workoutRows = await db
    .select({ id: workouts.id, name: workouts.name, startedAt: workouts.startedAt, finishedAt: workouts.finishedAt })
    .from(workouts)
    .where(and(eq(workouts.userId, user.id), isNotNull(workouts.finishedAt), gte(workouts.startedAt, from)))
    .orderBy(asc(workouts.startedAt));
  const setRows = workoutRows.length
    ? await db
        .select({
          workoutId: workoutSets.workoutId,
          completedAt: workoutSets.completedAt,
          reps: workoutSets.reps,
          durationSeconds: workoutSets.durationSeconds,
          isWarmup: workoutSets.isWarmup,
          exerciseName: exercises.name,
          movementName: movements.name,
        })
        .from(workoutSets)
        .innerJoin(exercises, eq(exercises.id, workoutSets.exerciseId))
        .leftJoin(movements, eq(movements.id, exercises.movementId))
        .where(inArray(workoutSets.workoutId, workoutRows.map((w) => w.id)))
    : [];

  await db.update(users).set({ syncedAt: to }).where(eq(users.id, user.id));

  return {
    format: SYNC_FORMAT,
    window: { from, to },
    // Eine Messung und eine Mahlzeit ändern sich nicht (nur löschen) – Version 1 genügt.
    weights: rows.map((r) => ({ id: `gt-weight-${r.measuredAt}`, time: r.measuredAt, kg: r.value, version: 1 })),
    meals: mealRows.map((m) => ({
      id: `gt-meal-${m.id}`,
      time: m.eatenAt,
      name: m.description,
      kcal: m.kcal,
      proteinG: m.proteinG,
      carbsG: m.carbsG,
      fatG: m.fatG,
      version: 1,
    })),
    workouts: workoutRows.map((w) => {
      const end = Math.max(w.finishedAt ?? w.startedAt, w.startedAt + 60);
      const sets = setRows
        // Aufwärmsätze sind keine Arbeit im Sinne der Wiederholungen.
        .filter((set) => set.workoutId === w.id && !set.isWarmup)
        .map((set) => ({
          completedAt: set.completedAt,
          reps: set.reps,
          durationSeconds: set.durationSeconds,
          type: segmentTypeFor(set.movementName ?? set.exerciseName),
        }));
      return {
        id: `gt-workout-${w.id}`,
        time: w.startedAt,
        end,
        title: w.name,
        version: to,
        segments: setsToSegments(sets, w.startedAt, end),
      };
    }),
  };
}

/** Quelle der aus Health Connect gelesenen Körperwerte. */
export const HEALTH_CONNECT_SOURCE = "Health Connect";

/**
 * Übernimmt, was die App aus Health Connect gelesen hat (Gegenrichtung):
 * Körperwerte überschreiben denselben Zeitpunkt, Trainings anderer Apps
 * werden im Zeitraum ersetzt – dort Fehlendes wurde in Health Connect gelöscht.
 */
export async function importHealthConnect(user: User, payload: ReadPayload): Promise<{ metrics: number; workouts: number }> {
  const { window, metrics, workouts: sessions } = payload;
  db.transaction((tx) => {
    for (let i = 0; i < metrics.length; i += 200) {
      tx.insert(bodyMetrics)
        .values(
          metrics.slice(i, i + 200).map((m) => ({
            userId: user.id,
            metric: m.metric,
            measuredAt: m.time,
            value: Math.round(m.value * 100) / 100,
            source: HEALTH_CONNECT_SOURCE,
          })),
        )
        .onConflictDoUpdate({
          target: [bodyMetrics.userId, bodyMetrics.metric, bodyMetrics.measuredAt],
          set: { value: sql`excluded.value`, source: sql`excluded.source` },
        })
        .run();
    }
    const ids = sessions.map((w) => w.id);
    tx.delete(externalWorkouts)
      .where(
        and(
          eq(externalWorkouts.userId, user.id),
          gte(externalWorkouts.startedAt, window.from),
          lte(externalWorkouts.startedAt, window.to),
          ids.length ? notInArray(externalWorkouts.id, ids) : undefined,
        ),
      )
      .run();
    for (const w of sessions) {
      const row = { startedAt: w.start, endedAt: w.end, type: w.type, title: w.title ?? null, source: w.source ?? null };
      tx.insert(externalWorkouts)
        .values({ userId: user.id, id: w.id, ...row })
        .onConflictDoUpdate({ target: [externalWorkouts.userId, externalWorkouts.id], set: row })
        .run();
    }
    tx.update(users).set({ syncedAt: Math.floor(Date.now() / 1000) }).where(eq(users.id, user.id)).run();
  });
  return { metrics: metrics.length, workouts: sessions.length };
}

/** Trainings anderer Apps seit `since`, neueste zuerst. */
export async function listExternalWorkouts(userId: string, since: number) {
  return db
    .select()
    .from(externalWorkouts)
    .where(and(eq(externalWorkouts.userId, userId), gte(externalWorkouts.startedAt, since)))
    .orderBy(sql`${externalWorkouts.startedAt} desc`);
}
