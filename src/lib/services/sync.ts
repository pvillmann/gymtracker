import "server-only";

import { and, asc, eq, gte } from "drizzle-orm";
import { randomBytes } from "node:crypto";

import { db } from "@/db";
import { bodyMetrics, users, type User } from "@/db/schema";
import { sha256Hex } from "@/lib/hash";

/**
 * Abgleich für die Android-App (#80): Sie holt hier ab, was sie nach Health
 * Connect schreibt. Eigener Schlüssel „gyms_…“, der nur diesen Endpunkt
 * lesen darf – weder der MCP- noch der Import-Schlüssel gelten hier.
 *
 * Nach Health Connect gehen nur selbst erzeugte Daten (Google-Vorgabe):
 * Messungen der Waage über /wiegen, nicht was aus Apple Health oder
 * Feelfit importiert wurde.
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

  await db.update(users).set({ syncedAt: to }).where(eq(users.id, user.id));

  return {
    format: SYNC_FORMAT,
    window: { from, to },
    // Eine Messung ändert sich nicht – Version 1 genügt. Später (Essen,
    // Trainings) wird die Version aus dem Änderungszeitpunkt gebildet.
    weights: rows.map((r) => ({ id: `gt-weight-${r.measuredAt}`, time: r.measuredAt, kg: r.value, version: 1 })),
  };
}
