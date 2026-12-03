import { authenticateSyncToken, MAX_SYNC_DAYS, syncPayload } from "@/lib/services/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

/**
 * Abgleich für die Android-App (#80): `GET /api/sync?days=30` mit
 * `Authorization: Bearer gyms_…`. Liefert, was die App nach Health Connect
 * schreibt – siehe lib/services/sync.ts.
 */
export async function GET(request: Request): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^bearer\s+(.+)$/i.exec(header)?.[1]?.trim() ?? "";
  const user = token ? await authenticateSyncToken(token) : null;
  if (!user) {
    return json(401, { error: "Ungültiger oder fehlender Schlüssel." }, { "www-authenticate": 'Bearer realm="GymTracker"' });
  }
  const daysParam = new URL(request.url).searchParams.get("days");
  const days = daysParam === null ? 30 : Number(daysParam);
  if (!Number.isFinite(days) || days < 1 || days > MAX_SYNC_DAYS) {
    return json(400, { error: `days muss zwischen 1 und ${MAX_SYNC_DAYS} liegen.` });
  }
  return json(200, await syncPayload(user, days));
}
