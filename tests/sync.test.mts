import assert from "node:assert/strict";
import { test } from "node:test";

import { makeUser, setupDb } from "./helpers/db";

const { db, schema } = await setupDb();
const { eq } = await import("drizzle-orm");
const sync = await import("@/lib/services/sync");
const health = await import("@/lib/services/body-metrics");
const { GET, POST } = await import("@/app/api/sync/route");

const now = Math.floor(Date.now() / 1000);
const DAY = 86_400;
const call = (token: string | null, query = "") =>
  GET(new Request(`http://test/api/sync${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));

test("Sync-Schlüssel: nur dieser gilt, widerrufbar, gesperrte Konten draußen (#80)", async () => {
  const user = await makeUser("Sina");
  const token = await sync.createSyncToken(user);
  assert.match(token, /^gyms_/);
  assert.equal((await sync.authenticateSyncToken(token))?.id, user.id);

  // Andere Schlüssel öffnen den Sync nicht – und der Sync-Schlüssel nicht den Import.
  const importToken = await health.createHealthToken(user);
  assert.equal(await sync.authenticateSyncToken(importToken), null);
  assert.equal(await health.authenticateHealthToken(token), null);

  assert.equal((await call(null)).status, 401);
  assert.equal((await call("gyms_falsch")).status, 401);
  assert.equal((await call(token, "?days=0")).status, 400);
  assert.equal((await call(token, "?days=abc")).status, 400);
  assert.equal((await call(token, "?days=30")).status, 200);

  await db.update(schema.users).set({ disabledAt: now }).where(eq(schema.users.id, user.id));
  assert.equal((await call(token)).status, 401);
  await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, user.id));

  await sync.revokeSyncToken(user);
  assert.equal((await call(token)).status, 401);
});

test("Sync-Inhalt: nur Waagen-Gewichte im Zeitraum, stabile IDs (#80)", async () => {
  const user = await makeUser("Timo");
  const token = await sync.createSyncToken(user);
  await db.insert(schema.bodyMetrics).values([
    { userId: user.id, metric: "weight", measuredAt: now - 2 * DAY, value: 104.8, source: "Waage" },
    { userId: user.id, metric: "impedance", measuredAt: now - 2 * DAY, value: 505, source: "Waage" },
    { userId: user.id, metric: "weight", measuredAt: now - DAY, value: 104.5, source: "Feelfit CS20M" },
    { userId: user.id, metric: "weight", measuredAt: now - DAY + 60, value: 104.6, source: "manuell" },
    { userId: user.id, metric: "weight", measuredAt: now - 40 * DAY, value: 106, source: "Waage" },
  ]);

  const response = await call(token, "?days=30");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = (await response.json()) as Awaited<ReturnType<typeof sync.syncPayload>>;
  assert.equal(payload.format, 1);
  assert.ok(payload.window.to - payload.window.from === 30 * DAY);
  // Nur die eigene Messung: kein Import (Feelfit), kein Profilwert, nichts außerhalb des Fensters.
  assert.deepEqual(payload.weights, [{ id: `gt-weight-${now - 2 * DAY}`, time: now - 2 * DAY, kg: 104.8, version: 1 }]);

  const wide = (await (await call(token, "?days=90")).json()) as typeof payload;
  assert.equal(wide.weights.length, 2);

  const [stored] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
  assert.ok(stored.syncedAt && stored.syncedAt >= now);
});

test("Sync-Inhalt: Mahlzeiten und abgeschlossene Trainings mit Abschnitten (#80)", async () => {
  const user = await makeUser("Uwe");
  const token = await sync.createSyncToken(user);
  const { logMeal } = await import("@/lib/services/nutrition");
  await logMeal(user, { description: "Skyr", kcal: 300, proteinG: 30, eatenAt: now - DAY });

  // Ein abgeschlossenes und ein laufendes Training: nur das erste geht raus.
  const movementId = "m-uwe";
  await db.insert(schema.movements).values({ id: movementId, userId: user.id, name: "Bankdrücken", muscleGroup: "Brust", trackingMode: "weight_reps" });
  await db.insert(schema.exercises).values({ id: "e-uwe", userId: user.id, name: "Bankdrücken Variante", movementId, trackingMode: "weight_reps" });
  await db.insert(schema.workouts).values([
    { id: "w-fertig", userId: user.id, name: "Brust", startedAt: now - 2 * DAY, finishedAt: now - 2 * DAY + 3600 },
    { id: "w-laeuft", userId: user.id, name: "Rücken", startedAt: now - 600, finishedAt: null },
  ]);
  await db.insert(schema.workoutSets).values([
    { id: "s1", workoutId: "w-fertig", exerciseId: "e-uwe", setNumber: 1, weightKg: 40, reps: 12, isWarmup: true, completedAt: now - 2 * DAY + 300 },
    { id: "s2", workoutId: "w-fertig", exerciseId: "e-uwe", setNumber: 1, weightKg: 80, reps: 8, completedAt: now - 2 * DAY + 600 },
  ]);

  const payload = (await (await call(token, "?days=30")).json()) as Awaited<ReturnType<typeof sync.syncPayload>>;
  assert.equal(payload.meals.length, 1);
  assert.equal(payload.meals[0].name, "Skyr");
  assert.equal(payload.meals[0].proteinG, 30);
  assert.match(payload.meals[0].id, /^gt-meal-/);
  assert.equal(payload.workouts.length, 1);
  const [workout] = payload.workouts;
  assert.equal(workout.id, "gt-workout-w-fertig");
  assert.equal(workout.title, "Brust");
  // Aufwärmsatz fehlt, der Arbeitssatz kommt mit dem Typ der Übung (nicht der Variante).
  assert.deepEqual(workout.segments, [{ start: now - 2 * DAY + 568, end: now - 2 * DAY + 600, type: "BENCH_PRESS", reps: 8 }]);
  assert.ok(workout.version >= now);
});

const post = (token: string | null, body: unknown) =>
  POST(
    new Request("http://test/api/sync", {
      method: "POST",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

test("Gegenrichtung: Erholung speichern, fremde Trainings im Zeitraum ersetzen (#80)", async () => {
  const user = await makeUser("Vera");
  const token = await sync.createSyncToken(user);
  const window = { from: now - 30 * DAY, to: now };

  assert.equal((await post(null, { window, metrics: [], workouts: [] })).status, 401);
  assert.equal((await post(token, "kein json")).status, 400);
  assert.equal((await post(token, { window, metrics: [{ metric: "weight", time: now, value: 80 }], workouts: [] })).status, 400);

  const first = await post(token, {
    window,
    metrics: [
      { metric: "sleep", time: now - DAY, value: 6.25 },
      { metric: "resting_hr", time: now - DAY, value: 58 },
      { metric: "steps", time: now - DAY, value: 9_000 },
    ],
    workouts: [
      { id: "hc-1", start: now - 2 * DAY, end: now - 2 * DAY + 1800, type: "running", title: "Morgenlauf", source: "com.example.watch" },
      { id: "hc-2", start: now - 3 * DAY, end: now - 3 * DAY + 3600, type: "biking" },
    ],
  });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { metrics: 3, workouts: 2, dropped: 0 });

  const metrics = await db.select().from(schema.bodyMetrics).where(eq(schema.bodyMetrics.userId, user.id));
  assert.deepEqual(metrics.map((m) => [m.metric, m.value, m.source]).sort(), [
    ["resting_hr", 58, "Health Connect"],
    ["sleep", 6.25, "Health Connect"],
    ["steps", 9000, "Health Connect"],
  ]);

  // Zweiter Abgleich: Schlaf korrigiert, Rad-Training in Health Connect gelöscht.
  await post(token, {
    window,
    metrics: [{ metric: "sleep", time: now - DAY, value: 6.5 }],
    workouts: [{ id: "hc-1", start: now - 2 * DAY, end: now - 2 * DAY + 1800, type: "running", title: "Morgenlauf" }],
  });
  const sleep = await db.select().from(schema.bodyMetrics).where(eq(schema.bodyMetrics.userId, user.id));
  assert.equal(sleep.find((m) => m.metric === "sleep")?.value, 6.5);
  const others = await sync.listExternalWorkouts(user.id, 0);
  assert.deepEqual(others.map((w) => w.id), ["hc-1"]);
});
