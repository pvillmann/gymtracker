import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";

import { makeUser, setupDb } from "./helpers/db";

// Lokaler Ersatz für Anthropic- und Google-Gemini-API.
const seenAnthropic: Array<{ method: string; path: string; key: string; body: Record<string, unknown> | null }> = [];
let anthropicAnswer: Record<string, unknown> = { weight: 107.3, reps: [8, 8, 8], reason: "Gute Serie – weiter so." };
const anthropicServer = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    // SDK 1.x schickt den Schlüssel als Bearer-Token.
    const key = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    const raw = Buffer.concat(chunks).toString();
    const parsedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    seenAnthropic.push({ method: req.method ?? "", path: req.url ?? "", key, body: parsedBody });
    res.setHeader("content-type", "application/json");
    if (key !== "sk-ant-gut") {
      res.writeHead(401).end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
      return;
    }
    if (req.url === "/v1/models" || req.url?.startsWith("/v1/models?")) {
      res.writeHead(200).end(
        JSON.stringify({
          data: [
            { type: "model", id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", created_at: "2026-01-01T00:00:00Z" },
            { type: "model", id: "claude-legacy-3", display_name: "Claude Legacy", created_at: "2025-01-01T00:00:00Z" },
          ],
          has_more: false,
          first_id: "claude-haiku-5-5",
          last_id: "claude-legacy-3",
        }),
      );
      return;
    }
    if (req.url?.startsWith("/v1/models/")) {
      const id = req.url.replace("/v1/models/", "");
      res.writeHead(200).end(JSON.stringify({ type: "model", id, display_name: id, created_at: "2026-01-01T00:00:00Z" }));
      return;
    }
    // Älteres Modell lehnt `output_config.effort` mit 400 ab (testet Fallback).
    const outCfg = parsedBody?.output_config as Record<string, unknown> | undefined;
    if (parsedBody?.model === "claude-legacy-3" && outCfg && "effort" in outCfg) {
      res.writeHead(400).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "effort unsupported" } }));
      return;
    }
    res.writeHead(200).end(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: String(parsedBody?.model ?? "claude-haiku-5-5"),
        content: [{ type: "text", text: JSON.stringify(anthropicAnswer) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
      }),
    );
  });
});

const seenGemini: Array<{ method: string; path: string; key: string; body: Record<string, unknown> | null }> = [];
let geminiAnswer: Record<string, unknown> = { weight: 107.3, reps: [8, 8, 8], reason: "Stark – Gewicht halten." };
const geminiServer = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const key = String(req.headers["x-goog-api-key"] ?? "");
    const raw = Buffer.concat(chunks).toString();
    const parsedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    seenGemini.push({ method: req.method ?? "", path: req.url ?? "", key, body: parsedBody });
    res.setHeader("content-type", "application/json");
    if (key !== "AIza-gut") {
      res.writeHead(400).end(
        JSON.stringify({
          error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] },
        }),
      );
      return;
    }
    if (req.method === "GET" && (req.url === "/v1beta/models" || req.url?.startsWith("/v1beta/models?"))) {
      res.writeHead(200).end(
        JSON.stringify({
          models: [
            { name: "models/gemini-helium", displayName: "Gemini Helium", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-2.5-flash-tts", displayName: "TTS", supportedGenerationMethods: ["generateContent"] },
            { name: "models/text-embedding-004", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
            { name: "models/imagen-4", displayName: "Imagen", supportedGenerationMethods: ["generateContent"] },
          ],
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/v1beta/models/")) {
      res.writeHead(200).end(JSON.stringify({ name: req.url.replace("/v1beta/", "") }));
      return;
    }
    // Älteres Gemini-Modell lehnt `thinkingConfig.thinkingLevel` mit 400 ab (testet Fallback).
    const genCfg = parsedBody?.generationConfig as Record<string, unknown> | undefined;
    if (req.url?.includes("gemini-2.5-flash") && genCfg && "thinkingConfig" in genCfg) {
      res.writeHead(400).end(JSON.stringify({ error: { code: 400, message: "thinkingLevel not supported" } }));
      return;
    }
    res.writeHead(200).end(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: "model",
              parts: [
                { text: "Kurzer Gedanke vorab.", thought: true },
                { text: JSON.stringify(geminiAnswer) },
              ],
            },
          },
        ],
      }),
    );
  });
});

await Promise.all([
  new Promise<void>((r) => anthropicServer.listen(0, "127.0.0.1", r)),
  new Promise<void>((r) => geminiServer.listen(0, "127.0.0.1", r)),
]);
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(anthropicServer.address() as { port: number }).port}`;
process.env.GEMINI_BASE_URL = `http://127.0.0.1:${(geminiServer.address() as { port: number }).port}`;
after(() => {
  anthropicServer.close();
  geminiServer.close();
});

const { db, schema } = await setupDb();
const { eq } = await import("drizzle-orm");
const ai = await import("@/lib/services/ai-suggestions");
const { createExercise } = await import("@/lib/services/exercises");
const { startWorkout } = await import("@/lib/services/workouts");

async function reload(id: string) {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  return user;
}

async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Zeitüberschreitung");
}

test("Modelle laden: Anthropic und Google Gemini (gefiltert)", async () => {
  const anthropicModels = await ai.listProviderModels("anthropic", "sk-ant-gut");
  assert.deepEqual(
    anthropicModels.map((m) => m.id),
    ["claude-haiku-5-5", "claude-legacy-3"],
  );
  await assert.rejects(ai.listProviderModels("anthropic", "sk-ant-falsch"), /abgelehnt/);

  const geminiModels = await ai.listProviderModels("gemini", "AIza-gut");
  assert.deepEqual(
    geminiModels.map((m) => m.id),
    ["gemini-helium", "gemini-2.5-flash"],
    "TTS, Embedding und Imagen werden ausgefiltert",
  );
  await assert.rejects(ai.listProviderModels("gemini", "AIza-falsch"), /abgelehnt/);
});

test("Schlüssel (Anthropic): abgelehnter wird nicht gespeichert, guter nur verschlüsselt", async () => {
  const user = await makeUser("Kai");
  await assert.rejects(ai.setAiConfig(user, "anthropic", "claude-haiku-5-5", "sk-ant-falsch"), /abgelehnt/);
  assert.equal((await reload(user.id)).anthropicKeyEnc, null);

  await ai.setAiConfig(user, "anthropic", "claude-haiku-5-5", "  sk-ant-gut ");
  const stored = await reload(user.id);
  assert.ok(stored.anthropicKeyEnc);
  assert.ok(!stored.anthropicKeyEnc.includes("sk-ant-gut"));
  assert.equal(stored.aiProvider, "anthropic");
  assert.equal(stored.aiModel, "claude-haiku-5-5");
  assert.equal(stored.aiSuggestions, true);
  assert.equal(ai.keyHint(stored), "…-gut");
  assert.equal(ai.aiEnabled(stored), true);

  await ai.setAiSuggestions(stored, false);
  assert.equal(ai.aiEnabled(await reload(user.id)), false);

  await ai.clearAiKey(stored);
  const cleared = await reload(user.id);
  assert.equal(cleared.anthropicKeyEnc, null);
  await assert.rejects(ai.setAiSuggestions(cleared, true), /Erst einen API-Schlüssel/);
});

test("Schlüssel (Gemini): speichern, Modelle nachladen und ohne neuen Schlüssel wechseln", async () => {
  const user = await makeUser("Nora");
  await assert.rejects(ai.setAiConfig(user, "gemini", "gemini-helium", "AIza-falsch"), /abgelehnt/);
  assert.equal((await reload(user.id)).anthropicKeyEnc, null);
  await assert.rejects(ai.setAiConfig(user, "gemini", "../kaputt", "AIza-gut"), /gültiges Modell/);

  await ai.setAiConfig(user, "gemini", "gemini-helium", " AIza-gut ");
  const stored = await reload(user.id);
  assert.equal(stored.aiProvider, "gemini");
  assert.equal(stored.aiModel, "gemini-helium");
  assert.equal(ai.aiProvider(stored).shortLabel, "Gemini");
  assert.equal(ai.keyHint(stored), "…-gut");

  // Gleicher Anbieter: Modelle laden und Modell wechseln geht mit leerem Schlüsselfeld.
  const models = await ai.listUserProviderModels(stored, "gemini", "");
  assert.equal(models[0]?.id, "gemini-helium");

  const before = seenGemini.length;
  await ai.setAiConfig(stored, "gemini", "gemini-2.5-flash", "");
  const switched = await reload(user.id);
  assert.equal(switched.aiModel, "gemini-2.5-flash");
  assert.equal(seenGemini.slice(before).at(-1)?.path, "/v1beta/models/gemini-2.5-flash");

  // Wechsel zu anderem Anbieter verlangt einen neuen Schlüssel.
  await assert.rejects(ai.setAiConfig(switched, "anthropic", "claude-haiku-5-5", ""), /API-Schlüssel/);
});

test("Vorschlag (Anthropic): einmal angefragt, geklammert und Fallback ohne effort", async () => {
  const user = await makeUser("Lea");
  await ai.setAiConfig(user, "anthropic", "claude-haiku-5-5", "sk-ant-gut");
  const keyed = await reload(user.id);
  const exerciseId = await createExercise(keyed, { name: "Kniebeuge KI", trackingMode: "weight_reps" } as never);
  const { workoutId } = await startWorkout(keyed, null);

  const request = {
    exerciseId,
    name: "Kniebeuge KI",
    mode: "weight_reps" as const,
    unit: "kg" as const,
    step: 2.5,
    target: { sets: 3, repsMin: 8, repsMax: 10 },
    notes: null,
    rule: { kind: "increase" as const, weight: 102.5, reps: [8, 8, 8], reason: "Regel" },
    previousWeight: 100,
    elsewhere: { machine: "Beinpresse 2", performedAt: Math.floor(Date.now() / 1000) - 7 * 86_400, sets: [{ weightKg: 140, reps: 10 }] },
  };
  const before = seenAnthropic.length;
  ai.requestAiSuggestions(keyed, workoutId, [request]);
  ai.requestAiSuggestions(keyed, workoutId, [request]);
  const cached = await waitFor(async () => (await ai.cachedAiSuggestions(workoutId)).get(exerciseId));

  const calls = seenAnthropic.slice(before).filter((s) => s.path === "/v1/messages");
  assert.equal(calls.length, 1, "doppelte Anfrage wird zusammengefasst");
  assert.equal(calls[0].body?.model, "claude-haiku-5-5");
  // 107,3 liegt über Regel + 1 Sprung: auf 105 begrenzt.
  assert.equal(cached.status, "ok");
  assert.equal(cached.weight, 105);
  assert.deepEqual(cached.reps, [8, 8, 8]);
  // Training an anderer Maschine geht mit (#68) – als Beleg gegen „lange Pause“, nicht als Vergleich.
  const input = JSON.parse((calls[0].body?.messages as Array<{ content: string }>)[0].content);
  assert.equal(input.zuletzt_an_anderer_maschine.maschine, "Beinpresse 2");
  assert.deepEqual(input.zuletzt_an_anderer_maschine.saetze, [{ gewicht: 140, wdh: 10 }]);
  assert.match(input.zuletzt_an_anderer_maschine.hinweis, /nicht vergleichbar/);
  assert.match(JSON.stringify(calls[0].body?.system), /keine Pause/);
  // Keine persönlichen Daten in der Anfrage.
  const sent = JSON.stringify(calls[0].body);
  assert.ok(!sent.includes(keyed.email));
  assert.ok(!sent.includes("Lea"));
});

test("Vorschlag (Gemini): Helium + Fallback ohne thinkingLevel bei älteren Modellen", async () => {
  const user = await makeUser("Tom");
  await ai.setAiConfig(user, "gemini", "gemini-helium", "AIza-gut");
  const keyed = await reload(user.id);
  const exerciseId = await createExercise(keyed, { name: "Bankdrücken KI", trackingMode: "weight_reps" } as never);
  const { workoutId } = await startWorkout(keyed, null);

  geminiAnswer = { weight: 107.3, reps: [8, 8, 8], reason: "Stark – Gewicht halten." };
  const before = seenGemini.length;
  ai.requestAiSuggestions(keyed, workoutId, [
    {
      exerciseId,
      name: "Bankdrücken KI",
      mode: "weight_reps",
      unit: "kg",
      step: 2.5,
      target: { sets: 3, repsMin: 8, repsMax: 10 },
      notes: null,
      rule: { kind: "increase", weight: 102.5, reps: [8, 8, 8], reason: "Regel" },
      previousWeight: 100,
      elsewhere: null,
    },
  ]);
  const cached = await waitFor(async () => (await ai.cachedAiSuggestions(workoutId)).get(exerciseId));

  const calls = seenGemini.slice(before).filter((s) => s.method === "POST");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/v1beta/models/gemini-helium:generateContent");
  assert.equal(calls[0].key, "AIza-gut");
  const genCfg = calls[0].body?.generationConfig as Record<string, unknown>;
  assert.equal(genCfg.responseMimeType, "application/json");
  assert.ok(genCfg.responseJsonSchema);
  assert.equal(cached.status, "ok");
  assert.equal(cached.weight, 105);
  assert.deepEqual(cached.reps, [8, 8, 8]);
  assert.equal(cached.reason, "Stark – Gewicht halten.");

  const sent = JSON.stringify(calls[0].body);
  assert.ok(!sent.includes(keyed.email));
  assert.ok(!sent.includes("Tom"));

  // Älteres Gemini-Modell: erster Versuch mit thinkingLevel bekommt 400, zweiter ohne klappt.
  const legacyBase = await makeUser("Udo");
  await ai.setAiConfig(legacyBase, "gemini", "gemini-2.5-flash", "AIza-gut");
  const legacyUser = await reload(legacyBase.id);
  const legacyExId = await createExercise(legacyUser, { name: "Schulterdrücken KI", trackingMode: "weight_reps" } as never);
  const { workoutId: w2 } = await startWorkout(legacyUser, null);
  const beforeLegacy = seenGemini.length;
  ai.requestAiSuggestions(legacyUser, w2, [
    {
      exerciseId: legacyExId,
      name: "Schulterdrücken KI",
      mode: "weight_reps",
      unit: "kg",
      step: 2.5,
      target: null,
      notes: null,
      rule: { kind: "increase", weight: 102.5, reps: [8, 8, 8], reason: "Regel" },
      previousWeight: 100,
      elsewhere: null,
    },
  ]);
  const legacyCached = await waitFor(async () => (await ai.cachedAiSuggestions(w2)).get(legacyExId));
  assert.equal(legacyCached.status, "ok");
  const legacyCalls = seenGemini.slice(beforeLegacy).filter((s) => s.method === "POST");
  assert.equal(legacyCalls.length, 2, "einmal mit thinkingLevel, dann Fallback ohne");
});

test("Vorschlag: kaputte Antwort wird als fehlgeschlagen vermerkt", async () => {
  const user = await makeUser("Mo");
  await ai.setAiConfig(user, "anthropic", "claude-haiku-5-5", "sk-ant-gut");
  const keyed = await reload(user.id);
  const exerciseId = await createExercise(keyed, { name: "Rudern KI", trackingMode: "weight_reps" } as never);
  const { workoutId } = await startWorkout(keyed, null);
  anthropicAnswer = { gewicht: "viel" };
  ai.requestAiSuggestions(keyed, workoutId, [
    {
      exerciseId,
      name: "Rudern KI",
      mode: "weight_reps",
      unit: "kg",
      step: 5,
      target: null,
      notes: null,
      rule: { kind: "reps", weight: 50, reps: [10], reason: "Regel" },
      previousWeight: 50,
      elsewhere: null,
    },
  ]);
  const cached = await waitFor(async () => (await ai.cachedAiSuggestions(workoutId)).get(exerciseId));
  assert.equal(cached.status, "failed");

  // Gleiches für Gemini.
  const gemUser = await makeUser("Mia");
  await ai.setAiConfig(gemUser, "gemini", "gemini-helium", "AIza-gut");
  const gemKeyed = await reload(gemUser.id);
  const gemExId = await createExercise(gemKeyed, { name: "Latzug KI", trackingMode: "weight_reps" } as never);
  const { workoutId: gemWorkoutId } = await startWorkout(gemKeyed, null);
  geminiAnswer = { gewicht: "kaputt" };
  ai.requestAiSuggestions(gemKeyed, gemWorkoutId, [
    {
      exerciseId: gemExId,
      name: "Latzug KI",
      mode: "weight_reps",
      unit: "kg",
      step: 5,
      target: null,
      notes: null,
      rule: { kind: "reps", weight: 50, reps: [10], reason: "Regel" },
      previousWeight: 50,
      elsewhere: null,
    },
  ]);
  const gemCached = await waitFor(async () => (await ai.cachedAiSuggestions(gemWorkoutId)).get(gemExId));
  assert.equal(gemCached.status, "failed");
});
