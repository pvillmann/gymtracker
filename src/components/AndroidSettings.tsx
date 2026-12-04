"use client";

import { useState, useTransition } from "react";

import { createSyncTokenAction, revokeSyncTokenAction } from "@/actions/profile";
import { NewTokenNotice } from "@/components/ApiTokenManager";
import { Button } from "@/components/ui";

/** Schlüssel für die Android-App, die nach Health Connect abgleicht (#80). */
export function AndroidSettings({
  server,
  configured,
  syncedAt,
}: {
  server: string;
  configured: boolean;
  /** Auf dem Server formatiert – im Browser gälte sonst eine andere Zeitzone. */
  syncedAt: string | null;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted">
        Die Android-App „GymTracker“ gleicht mit Health Connect ab: Sie schreibt Waagen-Messungen, Mahlzeiten
        und Trainings dorthin und holt Schlaf, Ruhepuls, HRV, Schritte und Trainings anderer Apps (z. B. von der
        Uhr) für den Wochenrückblick hierher.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-muted">
        <li>
          In der App als Adresse <code className="break-all text-fg">{server}</code> eintragen.
        </li>
        <li>Hier einen Schlüssel erzeugen und in der App einfügen.</li>
        <li>In der App die Health-Connect-Berechtigung erteilen, dann „Jetzt abgleichen“.</li>
      </ol>

      <p className="text-faint">
        {configured
          ? syncedAt
            ? `Schlüssel aktiv · zuletzt abgeglichen am ${syncedAt}`
            : "Schlüssel aktiv · noch nicht abgeglichen"
          : "Noch kein Schlüssel."}
      </p>

      {token ? <NewTokenNotice token={token} /> : null}

      <div className="flex gap-2">
        <Button
          type="button"
          className="flex-1"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await createSyncTokenAction();
              setToken(result.token);
            })
          }
        >
          {configured ? "Neuen App-Schlüssel erzeugen" : "App-Schlüssel erzeugen"}
        </Button>
        {configured ? (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                await revokeSyncTokenAction();
                setToken(null);
              })
            }
          >
            Widerrufen
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-faint">
        Der Schlüssel gilt nur für den Abgleich: Trainings, Essen und Waage lesen, Körperwerte aus Health Connect
        schreiben – keine Pläne, keine Einstellungen. Ein neuer macht den alten ungültig.
      </p>
    </div>
  );
}
