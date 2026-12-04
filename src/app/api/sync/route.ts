import { parseReadPayload } from "@/lib/health-connect";
import { readBodyLimited } from "@/lib/http-body";
import { authenticateSyncToken, importHealthConnect, MAX_SYNC_DAYS, syncPayload } from "@/lib/services/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

async function authenticate(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = /^bearer\s+(.+)$/i.exec(header)?.[1]?.trim() ?? "";
  return token ? authenticateSyncToken(token) : null;
}

const unauthorized = () =>
  json(401, { error: "Ungültiger oder fehlender Schlüssel." }, { "www-authenticate": 'Bearer realm="GymTracker"' });

/**
 * Abgleich für die Android-App (#80): `GET /api/sync?days=30` mit
 * `Authorization: Bearer gyms_…`. Liefert, was die App nach Health Connect
 * schreibt – siehe lib/services/sync.ts.
 */
export async function GET(request: Request): Promise<Response> {
  const user = await authenticate(request);
  if (!user) return unauthorized();
  const daysParam = new URL(request.url).searchParams.get("days");
  const days = daysParam === null ? 30 : Number(daysParam);
  if (!Number.isFinite(days) || days < 1 || days > MAX_SYNC_DAYS) {
    return json(400, { error: `days muss zwischen 1 und ${MAX_SYNC_DAYS} liegen.` });
  }
  return json(200, await syncPayload(user, days));
}

/** 30 Tage Schlaf, Puls, Schritte und Trainings sind klein; großzügig, aber begrenzt. */
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Gegenrichtung: `POST /api/sync` mit dem, was die App aus Health Connect
 * gelesen hat (Schlaf, Ruhepuls, HRV, Schritte, aktive Energie, Trainings
 * anderer Apps) – siehe lib/health-connect.ts.
 */
export async function POST(request: Request): Promise<Response> {
  const user = await authenticate(request);
  if (!user) return unauthorized();
  const bytes = await readBodyLimited(request, MAX_BYTES);
  if (!bytes) return json(413, { error: "Zu viele Daten auf einmal." });
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(400, { error: "Kein gültiges JSON." });
  }
  const result = parseReadPayload(input);
  if ("error" in result) return json(400, { error: result.error });
  const saved = await importHealthConnect(user, result.payload);
  return json(200, { ...saved, dropped: result.dropped });
}
