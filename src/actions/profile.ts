"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import {
  createSession,
  destroySession,
  hashPassword,
  requireUser,
  verifyPassword,
} from "@/lib/auth";
import { isAiProvider, type AiModelOption } from "@/lib/ai-templates";
import { isAccent, isGlassLevel } from "@/lib/appearance";
import { isGoal } from "@/lib/goals";
import { text } from "@/lib/formdata";
import { fail, type FormState } from "@/lib/result";
import { clearAiKey, listUserProviderModels, setAiConfig, setAiSuggestions } from "@/lib/services/ai-suggestions";
import { createHealthToken, recordManualWeight, revokeHealthToken } from "@/lib/services/body-metrics";
import { handOverCatalog } from "@/lib/services/catalog";
import { createSyncToken, revokeSyncToken } from "@/lib/services/sync";
import { isServiceError } from "@/lib/services/errors";

const profileInput = z.object({
  name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(60),
  bodyweightKg: z.preprocess(
    (value) =>
      typeof value === "string" ? Number(value.trim().replace(",", ".")) : value,
    z
      .number()
      .min(20, "Das Körpergewicht wirkt zu niedrig.")
      .max(400, "Das Körpergewicht wirkt zu hoch."),
  ),
  // Optional, nur für die Körperfett-Schätzung der Waage.
  heightCm: z.preprocess(
    (value) => (typeof value === "string" && value.trim() ? Number(value.trim().replace(",", ".")) : null),
    z.number().min(120, "Die Größe wirkt zu klein.").max(230, "Die Größe wirkt zu groß.").nullable(),
  ),
  birthYear: z.preprocess(
    (value) => (typeof value === "string" && value.trim() ? Number(value.trim()) : null),
    z
      .number()
      .int("Bitte nur das Jahr, z. B. 1990.")
      .min(1920, "Das Geburtsjahr wirkt zu früh.")
      .max(new Date().getFullYear() - 10, "Das Geburtsjahr wirkt zu spät.")
      .nullable(),
  ),
  sex: z.preprocess((value) => (value === "m" || value === "f" ? value : null), z.enum(["m", "f"]).nullable()),
  goal: z.preprocess((value) => (isGoal(value) ? value : null), z.string().nullable()),
});

export async function updateProfileAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const parsed = profileInput.safeParse({
    name: text(formData, "name"),
    bodyweightKg: text(formData, "bodyweightKg"),
    heightCm: text(formData, "heightCm"),
    birthYear: text(formData, "birthYear"),
    sex: text(formData, "sex"),
    goal: text(formData, "goal"),
  });
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? "Eingaben unvollständig.");
  }

  await db.update(users).set(parsed.data).where(eq(users.id, user.id));
  // Ein geändertes Gewicht landet im Verlauf.
  if (parsed.data.bodyweightKg !== user.bodyweightKg) {
    await recordManualWeight(user.id, parsed.data.bodyweightKg);
  }

  revalidatePath("/settings");
  revalidatePath("/stats");
  revalidatePath("/wiegen");
  revalidatePath("/koerper");
  revalidatePath("/ernaehrung");
  revalidatePath("/");
  return { ok: true };
}

/** Akzentfarbe und Glasstärke – gilt sofort für alle Seiten des Kontos. */
export async function updateAppearanceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const accentColor = text(formData, "accentColor");
  const glass = text(formData, "glass");
  if (!isAccent(accentColor) || !isGlassLevel(glass)) {
    return fail("Diese Auswahl gibt es nicht.");
  }

  await db.update(users).set({ accentColor, glass }).where(eq(users.id, user.id));

  // Das Layout trägt Farbe und Glas – also alles neu rendern.
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Ändert das Passwort und meldet dabei alle anderen Geräte ab. Für dieses
 * Gerät wird direkt eine frische Session gesetzt, damit man nicht mitten im
 * Training aus der App fliegt.
 */
export async function changePasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  const current = text(formData, "currentPassword");
  const next = text(formData, "newPassword");

  if (!(await verifyPassword(current, user.passwordHash))) {
    return fail("Das aktuelle Passwort stimmt nicht.");
  }
  if (next.length < 8) {
    return fail("Das neue Passwort braucht mindestens 8 Zeichen.");
  }
  if (next === current) {
    return fail("Das neue Passwort ist dasselbe wie das alte.");
  }

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next) })
    .where(eq(users.id, user.id));

  await db.delete(sessions).where(eq(sessions.userId, user.id));
  await createSession(user.id);

  return { ok: true };
}

/**
 * Löscht das Konto restlos. exercises/plans/workouts/sessions/Tokens hängen
 * alle per ON DELETE CASCADE an users.id – ein einziges DELETE reicht, um
 * wirklich alles zu entfernen (Pläne, Übungen, Trainings, Sätze).
 */
export async function deleteAccountAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  const password = text(formData, "password");
  if (!(await verifyPassword(password, user.passwordHash))) {
    return fail("Das Passwort stimmt nicht.");
  }

  // Bewegungen, Geräte und Studios gehören allen – sie bleiben, nur ihr
  // "angelegt von" wechselt.
  await handOverCatalog(user.id);
  await db.delete(users).where(eq(users.id, user.id));
  await destroySession();

  redirect("/login?deleted=1");
}

/** Lädt verfügbare Modelle beim gewählten Anbieter, prüft dabei den Schlüssel. */
export async function loadAiModelsAction(
  provider: string,
  rawKey: string,
): Promise<{ models?: AiModelOption[]; error?: string }> {
  const user = await requireUser();
  if (!isAiProvider(provider)) return { error: "Diese Vorlage gibt es nicht." };
  if (rawKey.length > 300) return { error: "Das sieht nicht nach einem API-Schlüssel aus." };
  try {
    const models = await listUserProviderModels(user, provider, rawKey);
    return { models };
  } catch (error) {
    if (isServiceError(error)) return { error: error.message };
    throw error;
  }
}

/**
 * Anbieter-Vorlage, Modell und eigener API-Schlüssel für KI-Vorschläge.
 * Der Schlüssel wird vor dem Speichern beim Anbieter geprüft und nur
 * verschlüsselt abgelegt.
 */
export async function saveAiConfigAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const provider = text(formData, "provider");
  if (!isAiProvider(provider)) return fail("Diese Vorlage gibt es nicht.");
  const model = text(formData, "model");
  const key = text(formData, "apiKey");
  if (key.length > 300) return fail("Das sieht nicht nach einem API-Schlüssel aus.");
  try {
    await setAiConfig(user, provider, model, key);
  } catch (error) {
    if (isServiceError(error)) return fail(error.message);
    throw error;
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteAiKeyAction(): Promise<void> {
  const user = await requireUser();
  await clearAiKey(user);
  revalidatePath("/settings");
}

export async function toggleAiSuggestionsAction(enabled: boolean): Promise<void> {
  const user = await requireUser();
  try {
    await setAiSuggestions(user, enabled);
  } catch (error) {
    if (!isServiceError(error)) throw error;
  }
  revalidatePath("/settings");
}

/** Neuer Schlüssel für den Apple-Health-Import – wird genau einmal angezeigt. */
export async function createHealthTokenAction(): Promise<{ token: string }> {
  const user = await requireUser();
  const token = await createHealthToken(user);
  revalidatePath("/settings");
  return { token };
}

export async function revokeHealthTokenAction(): Promise<void> {
  const user = await requireUser();
  await revokeHealthToken(user);
  revalidatePath("/settings");
}

/** Schlüssel für die Android-App (#80) – liest nur /api/sync. */
export async function createSyncTokenAction(): Promise<{ token: string }> {
  const user = await requireUser();
  const token = await createSyncToken(user);
  revalidatePath("/settings");
  return { token };
}

export async function revokeSyncTokenAction(): Promise<void> {
  const user = await requireUser();
  await revokeSyncToken(user);
  revalidatePath("/settings");
}
