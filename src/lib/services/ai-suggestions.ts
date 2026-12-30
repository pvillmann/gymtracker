import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { users, workoutAiSuggestions, type TrackingMode, type User } from "@/db/schema";
import {
  AI_PROVIDERS,
  resolveAiModel,
  resolveAiProvider,
  type AiModelOption,
  type AiProvider,
  type AiProviderKey,
} from "@/lib/ai-templates";
import { clampAiSuggestion, type Suggestion } from "@/lib/progression";
import { getExerciseSessions } from "@/lib/queries";
import { open, seal } from "@/lib/secret-box";
import { ServiceError } from "@/lib/services/errors";

/**
 * Optionale KI-Vorschläge (Anthropic Claude oder Google Gemini). Jedes Konto
 * wählt Anbieter-Vorlage, eigenen API-Schlüssel und ein beim Anbieter geladenes
 * Modell; ohne Schlüssel oder bei einem Fehler gilt still die Regel aus
 * lib/progression.ts.
 *
 * Datenschutz: Eingeschaltet gehen Name der Übung, Zielbereich, die letzten
 * drei Trainings an der Maschine und das letzte Training der Übung an einer
 * anderen Maschine an die gewählte API – sonst nichts.
 */

const MODEL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;
const GEMINI_EXCLUDED_MODEL = /(embedding|imagen|veo|aqa|tts|audio|image|robotics|computer-use|deep-research|live)/i;

function anthropicClient(apiKey: string): Anthropic {
  // Kurze Wartezeit, wenig Wiederholungen: lieber die Regel als ein hängender Vorschlag.
  return new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
}

function geminiBaseUrl(): string {
  return (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
}

export function aiProviderKey(user: Pick<User, "aiProvider">): AiProviderKey {
  return resolveAiProvider(user.aiProvider);
}

export function aiProvider(user: Pick<User, "aiProvider">): AiProvider {
  return AI_PROVIDERS[aiProviderKey(user)];
}

export function aiModel(user: Pick<User, "aiProvider" | "aiModel">): string {
  return resolveAiModel(aiProviderKey(user), user.aiModel);
}

async function handleGeminiError(res: Response, fallback: string): Promise<never> {
  if (res.status === 401 || res.status === 403) {
    throw new ServiceError("Der Schlüssel wurde abgelehnt. Bitte prüfen.");
  }
  if (res.status === 400) {
    const body = await res.text().catch(() => "");
    if (body.includes("API_KEY_INVALID") || /api key not valid/i.test(body)) {
      throw new ServiceError("Der Schlüssel wurde abgelehnt. Bitte prüfen.");
    }
  }
  if (res.status === 404) {
    throw new ServiceError("Das gewählte Modell ist bei Google Gemini nicht verfügbar.");
  }
  throw new ServiceError(fallback);
}

/** Lädt die verfügbaren Text-Modelle direkt beim gewählten Anbieter. */
export async function listProviderModels(provider: AiProviderKey, apiKey: string): Promise<AiModelOption[]> {
  if (provider === "anthropic") {
    try {
      const page = await anthropicClient(apiKey).models.list({ limit: 100 });
      const models = page.data
        .filter((m) => Boolean(m.id))
        .map((m) => ({
          id: m.id,
          label: m.display_name && m.display_name !== m.id ? `${m.display_name} (${m.id})` : m.id,
        }));
      if (models.length === 0) {
        throw new ServiceError("Für diesen Schlüssel wurden keine Modelle gefunden.");
      }
      return models;
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        throw new ServiceError("Der Schlüssel wurde abgelehnt. Bitte prüfen.");
      }
      if (error instanceof Anthropic.APIConnectionError) {
        throw new ServiceError("Die Anthropic-API ist von diesem Server aus nicht erreichbar.");
      }
      throw new ServiceError("Die Modelle ließen sich nicht laden. Später noch einmal versuchen.");
    }
  }

  let res: Response;
  try {
    res = await fetch(`${geminiBaseUrl()}/v1beta/models?pageSize=200`, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ServiceError("Die Google-Gemini-API ist von diesem Server aus nicht erreichbar.");
  }
  if (!res.ok) {
    await handleGeminiError(res, "Die Modelle ließen sich nicht laden. Später noch einmal versuchen.");
  }

  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  const seen = new Set<string>();
  const models: AiModelOption[] = [];
  for (const item of data.models ?? []) {
    if (!item.name || !item.supportedGenerationMethods?.includes("generateContent")) continue;
    const id = item.name.replace(/^models\//, "");
    if (!id.startsWith("gemini-") || GEMINI_EXCLUDED_MODEL.test(id) || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      label: item.displayName && item.displayName !== id ? `${item.displayName} (${id})` : id,
    });
  }
  if (models.length === 0) {
    throw new ServiceError("Für diesen Schlüssel wurden keine passenden Text-Modelle gefunden.");
  }
  return models;
}

/**
 * Lädt Modelle für die Einstellungen – nutzt den neu eingegebenen Schlüssel
 * oder (bei gleichem Anbieter) den bereits hinterlegten.
 */
export async function listUserProviderModels(
  user: User,
  provider: AiProviderKey,
  rawKey: string,
): Promise<AiModelOption[]> {
  const apiKey = resolveApiKey(user, provider, rawKey);
  return listProviderModels(provider, apiKey);
}

function resolveApiKey(user: User, provider: AiProviderKey, rawKey: string): string {
  const entered = rawKey.trim();
  if (entered) return entered;
  const sameProvider = aiProviderKey(user) === provider;
  const existing = sameProvider && user.anthropicKeyEnc ? open(user.anthropicKeyEnc) : null;
  if (!existing) {
    throw new ServiceError("Bitte einen API-Schlüssel für diesen Anbieter angeben.");
  }
  return existing;
}

async function verifyModelAccess(provider: AiProviderKey, model: string, apiKey: string): Promise<void> {
  if (provider === "anthropic") {
    try {
      await anthropicClient(apiKey).models.retrieve(model);
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        throw new ServiceError("Der Schlüssel wurde abgelehnt. Bitte prüfen.");
      }
      if (error instanceof Anthropic.NotFoundError) {
        throw new ServiceError("Das gewählte Modell ist bei Anthropic nicht verfügbar.");
      }
      if (error instanceof Anthropic.APIConnectionError) {
        throw new ServiceError("Die Anthropic-API ist von diesem Server aus nicht erreichbar.");
      }
      throw new ServiceError("Der Schlüssel ließ sich nicht prüfen. Später noch einmal versuchen.");
    }
    return;
  }

  let res: Response;
  try {
    res = await fetch(`${geminiBaseUrl()}/v1beta/models/${encodeURIComponent(model)}`, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ServiceError("Die Google-Gemini-API ist von diesem Server aus nicht erreichbar.");
  }
  if (!res.ok) {
    await handleGeminiError(res, "Der Schlüssel ließ sich nicht prüfen. Später noch einmal versuchen.");
  }
}

/**
 * Speichert Anbieter, Modell und (verschlüsselten) Schlüssel nach Live-Prüfung.
 * Bleibt das Schlüsselfeld bei gleichem Anbieter leer, bleibt der hinterlegte
 * Schlüssel erhalten (z. B. beim Modellwechsel).
 */
export async function setAiConfig(
  user: User,
  provider: AiProviderKey,
  rawModel: string,
  rawKey: string,
): Promise<void> {
  const model = rawModel.trim();
  if (!MODEL_ID_PATTERN.test(model)) {
    throw new ServiceError("Bitte erst ein gültiges Modell auswählen.");
  }
  const entered = rawKey.trim();
  const apiKey = resolveApiKey(user, provider, entered);
  await verifyModelAccess(provider, model, apiKey);

  if (!entered) {
    await db.update(users).set({ aiProvider: provider, aiModel: model }).where(eq(users.id, user.id));
    return;
  }
  await db
    .update(users)
    .set({ aiProvider: provider, aiModel: model, anthropicKeyEnc: seal(entered), aiSuggestions: true })
    .where(eq(users.id, user.id));
}

export async function clearAiKey(user: User): Promise<void> {
  await db.update(users).set({ anthropicKeyEnc: null, aiSuggestions: false }).where(eq(users.id, user.id));
}

export async function setAiSuggestions(user: User, enabled: boolean): Promise<void> {
  if (enabled && !user.anthropicKeyEnc) throw new ServiceError("Erst einen API-Schlüssel hinterlegen.");
  await db.update(users).set({ aiSuggestions: enabled }).where(eq(users.id, user.id));
}

/** Die letzten vier Zeichen – zum Wiedererkennen, nie der ganze Schlüssel. */
export function keyHint(user: User): string | null {
  if (!user.anthropicKeyEnc) return null;
  const key = open(user.anthropicKeyEnc);
  return key ? `…${key.slice(-4)}` : "nicht lesbar – bitte neu eintragen";
}

export function aiEnabled(user: User): boolean {
  return user.aiSuggestions && Boolean(user.anthropicKeyEnc);
}

async function callGemini<T extends z.ZodType>(
  apiKey: string,
  model: string,
  params: { system: string; input: unknown; schema: T; label: string },
  withThinking: boolean,
): Promise<Response> {
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: 2048,
    responseMimeType: "application/json",
    responseJsonSchema: z.toJSONSchema(params.schema),
  };
  if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };

  return fetch(`${geminiBaseUrl()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.system }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(params.input) }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(20_000),
  });
}

/** Strukturierte KI-Antwort über Anbieter und Modell des Kontos – null bei Fehler. */
export async function askAiStructured<T extends z.ZodType>(
  user: User,
  params: { system: string; input: unknown; schema: T; label: string },
): Promise<z.infer<T> | null> {
  const apiKey = user.anthropicKeyEnc ? open(user.anthropicKeyEnc) : null;
  if (!apiKey) return null;
  const provider = aiProviderKey(user);
  const model = aiModel(user);

  if (provider === "anthropic") {
    const sdk = anthropicClient(apiKey);
    const send = (withEffort: boolean) =>
      sdk.messages.parse({
        model,
        // Adaptives Mitdenken zählt auf max_tokens.
        max_tokens: 2048,
        // Einfache, kurze Aufgabe – niedriger Aufwand hält Zeit und Kosten klein.
        output_config: withEffort
          ? { effort: "low", format: zodOutputFormat(params.schema) }
          : { format: zodOutputFormat(params.schema) },
        system: params.system,
        messages: [{ role: "user", content: JSON.stringify(params.input) }],
      });
    try {
      let response;
      try {
        response = await send(true);
      } catch (error) {
        // Ältere Claude-Modelle kennen `effort` nicht – einmal ohne wiederholen.
        if (error instanceof Anthropic.BadRequestError) {
          response = await send(false);
        } else {
          throw error;
        }
      }
      return response.stop_reason !== "refusal" ? (response.parsed_output as z.infer<T> | null) : null;
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        console.error(`[ai] ${params.label} fehlgeschlagen (${error.status ?? "Verbindung"}): ${error.message}`);
      } else {
        console.error(`[ai] ${params.label} fehlgeschlagen:`, error);
      }
      return null;
    }
  }

  try {
    let res = await callGemini(apiKey, model, params, true);
    // Ältere Gemini-Modelle (z. B. 2.5) lehnen `thinkingLevel` mit 400 ab – einmal ohne wiederholen.
    if (res.status === 400) {
      res = await callGemini(apiKey, model, params, false);
    }
    if (!res.ok) {
      console.error(`[ai] ${params.label} fehlgeschlagen (Gemini HTTP ${res.status})`);
      return null;
    }
    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const text = (body.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === "string")
      .map((part) => part.text)
      .join("");
    if (!text) return null;
    const parsed = params.schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.error(`[ai] ${params.label} fehlgeschlagen:`, error);
    return null;
  }
}

/** Gespeicherte Vorschläge eines Trainings, je Variante. */
export async function cachedAiSuggestions(
  workoutId: string,
): Promise<Map<string, { status: "ok" | "failed"; weight: number | null; reps: number[]; reason: string | null }>> {
  const rows = await db.select().from(workoutAiSuggestions).where(eq(workoutAiSuggestions.workoutId, workoutId));
  return new Map(
    rows.map((r) => [
      r.exerciseId,
      { status: r.status, weight: r.weight, reps: r.reps ? (JSON.parse(r.reps) as number[]) : [], reason: r.reason },
    ]),
  );
}

export type AiRequest = {
  exerciseId: string;
  name: string;
  mode: TrackingMode;
  unit: "kg" | "kg je Seite" | "Stufen";
  step: number;
  target: { sets: number; repsMin: number; repsMax: number } | null;
  notes: string | null;
  rule: Suggestion;
  previousWeight: number;
  /**
   * Das letzte Training der Übung an einer anderen Maschine, falls jünger
   * als das letzte hier – zeigt, dass keine Pause war (#68). Die Kilos sind
   * dort andere und taugen nicht als Vergleich.
   */
  elsewhere: { machine: string; performedAt: number; sets: Array<{ weightKg: number; reps: number }> } | null;
};

const AiAnswer = z.object({
  weight: z.number().describe("Gewicht für alle Arbeitssätze heute, in der Einheit der Maschine"),
  reps: z.array(z.number().int()).describe("Ziel-Wiederholungen je Arbeitssatz"),
  reason: z.string().describe("Ein kurzer deutscher Satz, warum – höchstens 140 Zeichen"),
});

const SYSTEM = [
  "Du bist ein nüchterner Krafttrainer und schlägst für EINE Übung das heutige Arbeitsgewicht vor.",
  "Grundlage ist doppelte Progression: erst Wiederholungen bis zum oberen Ende des Zielbereichs, dann ein Gewichtssprung.",
  "Der Regelvorschlag ist ein solider Ausgangspunkt. Weiche nur ab, wenn der Verlauf es nahelegt:",
  "Stillstand über mehrere Trainings (dann Deload um 1–2 Sprünge), lange Pause in der Übung,",
  "Einschätzung „am Limit“ oder eine Notiz (z. B. Schmerzen).",
  "Eine Pause zählt nur, wenn die Übung insgesamt lange nicht trainiert wurde: Steht unter",
  "„zuletzt_an_anderer_maschine“ ein jüngeres Training, war keine Pause – nur die Maschine war eine andere.",
  "Deren Kilos sind nicht vergleichbar; das Gewicht kommt allein aus dem Verlauf dieser Maschine.",
  "Gewichte nur in ganzen Sprüngen der angegebenen Größe. Bei Gegengewicht ist WENIGER Gewicht die Steigerung.",
  "Antworte ausschließlich im vorgegebenen Format.",
].join(" ");

/** Laufende Anfragen, damit derselbe Vorschlag nicht doppelt angefragt wird. */
const inflight = new Set<string>();

/**
 * Fragt fehlende Vorschläge im Hintergrund an und speichert sie. Wird nicht
 * abgewartet – die Seite zeigt solange den Regelvorschlag.
 */
export function requestAiSuggestions(user: User, workoutId: string, requests: AiRequest[]): void {
  if (!user.anthropicKeyEnc || !open(user.anthropicKeyEnc)) return;
  for (const request of requests) {
    const id = `${workoutId}:${request.exerciseId}`;
    if (inflight.has(id)) continue;
    inflight.add(id);
    void generate(user, workoutId, request).finally(() => inflight.delete(id));
  }
}

async function generate(user: User, workoutId: string, request: AiRequest): Promise<void> {
  const sessions = (await getExerciseSessions(user.id, request.exerciseId, 4))
    .filter((s) => s.workoutId !== workoutId)
    .slice(0, 3)
    .map((s) => ({
      datum: new Date(s.performedAt * 1000).toISOString().slice(0, 10),
      saetze: s.sets
        .filter((set) => !set.isWarmup)
        .map((set) => ({ gewicht: set.weightKg, wdh: set.reps, einschaetzung: set.effort })),
    }));

  const input = {
    heute: new Date().toISOString().slice(0, 10),
    uebung: request.name,
    messart: request.mode,
    einheit: request.unit,
    sprung: request.step,
    ziel: request.target,
    notiz: request.notes,
    letzte_trainings: sessions,
    zuletzt_an_anderer_maschine: request.elsewhere
      ? {
          maschine: request.elsewhere.machine,
          datum: new Date(request.elsewhere.performedAt * 1000).toISOString().slice(0, 10),
          saetze: request.elsewhere.sets.map((set) => ({ gewicht: set.weightKg, wdh: set.reps })),
          hinweis: "andere Maschine – Kilos nicht vergleichbar, zeigt nur, dass trainiert wurde",
        }
      : null,
    regelvorschlag: { gewicht: request.rule.weight, wdh: request.rule.reps, grund: request.rule.reason },
  };

  let row: typeof workoutAiSuggestions.$inferInsert = { workoutId, exerciseId: request.exerciseId, status: "failed" };
  const parsed = await askAiStructured(user, { system: SYSTEM, input, schema: AiAnswer, label: "Vorschlag" });
  if (parsed) {
    const clamped = clampAiSuggestion(parsed, request.rule, request.previousWeight, request.step, request.mode);
    row = {
      ...row,
      status: "ok",
      weight: clamped.weight,
      reps: JSON.stringify(clamped.reps),
      reason: clamped.reason,
    };
  }
  await db
    .insert(workoutAiSuggestions)
    .values(row)
    .onConflictDoNothing({ target: [workoutAiSuggestions.workoutId, workoutAiSuggestions.exerciseId] });
}
