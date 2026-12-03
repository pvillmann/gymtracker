import assert from "node:assert/strict";
import { test } from "node:test";

import { makeUser, setupDb } from "./helpers/db";

const { db, schema } = await setupDb();
const { eq } = await import("drizzle-orm");
const sync = await import("@/lib/services/sync");
const health = await import("@/lib/services/body-metrics");
const { GET } = await import("@/app/api/sync/route");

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
