"use client";

import { useActionState, useState, useTransition } from "react";

import {
  deleteAiKeyAction,
  loadAiModelsAction,
  saveAiConfigAction,
  toggleAiSuggestionsAction,
} from "@/actions/profile";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, ErrorMessage, Field, Input, Select } from "@/components/ui";
import { AI_PROVIDERS, type AiModelOption, type AiProviderKey } from "@/lib/ai-templates";
import type { FormState } from "@/lib/result";

/** Anbieter-Vorlage, Schlüssel, Modell-Auswahl und Schalter für die KI-Vorschläge. */
export function AiSettings({
  provider,
  model,
  hint,
  enabled,
}: {
  provider: AiProviderKey;
  model: string;
  hint: string | null;
  enabled: boolean;
}) {
  const [selectedProvider, setSelectedProvider] = useState<AiProviderKey>(provider);
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<AiModelOption[]>(() => (hint ? [{ id: model, label: model }] : []));
  const [selectedModel, setSelectedModel] = useState<string>(() => (hint ? model : ""));
  const [loadError, setLoadError] = useState<string | undefined>();
  const [loadingModels, startLoad] = useTransition();

  const [state, formAction] = useActionState<FormState, FormData>(
    async (prev, formData) => {
      const result = await saveAiConfigAction(prev, formData);
      if (result.ok) setApiKey("");
      return result;
    },
    {},
  );

  const savedProvider = AI_PROVIDERS[provider];
  const chosenProvider = AI_PROVIDERS[selectedProvider];
  const canKeepKey = Boolean(hint) && selectedProvider === provider;

  function onProviderChange(next: AiProviderKey) {
    setSelectedProvider(next);
    setLoadError(undefined);
    if (hint && next === provider) {
      setModels([{ id: model, label: model }]);
      setSelectedModel(model);
    } else {
      setModels([]);
      setSelectedModel("");
    }
  }

  function handleLoadModels() {
    setLoadError(undefined);
    startLoad(async () => {
      const result = await loadAiModelsAction(selectedProvider, apiKey);
      if (result.error) {
        setLoadError(result.error);
        return;
      }
      const list = result.models ?? [];
      setModels(list);
      const preferred =
        (canKeepKey && list.find((m) => m.id === model)?.id) ||
        list.find((m) => m.id === chosenProvider.defaultModel)?.id ||
        list[0]?.id ||
        "";
      setSelectedModel(preferred);
    });
  }

  const canLoad = canKeepKey || apiKey.trim().length > 0;
  const canSave = Boolean(selectedModel) && canLoad;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Mit eigenem API-Schlüssel verfeinert das gewählte Modell den Progressionsvorschlag im
        Training und schreibt den Wochenrückblick. Ohne Schlüssel gilt die feste Regel.
      </p>

      {hint ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium">{savedProvider.label}</span>
            <span className="block truncate text-xs text-faint tnum">
              {model} · {hint}
            </span>
          </span>
          <form action={toggleAiSuggestionsAction.bind(null, !enabled)}>
            <SubmitButton size="sm" variant={enabled ? "secondary" : "primary"} pendingLabel="…">
              {enabled ? "Ausschalten" : "Einschalten"}
            </SubmitButton>
          </form>
        </div>
      ) : null}

      <form action={formAction} onReset={(e) => e.preventDefault()} className="space-y-3">
        <Field label="Vorlage">
          <Select
            name="provider"
            value={selectedProvider}
            onChange={(e) => onProviderChange(e.target.value as AiProviderKey)}
          >
            {(Object.entries(AI_PROVIDERS) as Array<[AiProviderKey, (typeof AI_PROVIDERS)[AiProviderKey]]>).map(
              ([key, option]) => (
                <option key={key} value={key}>
                  {option.label}
                </option>
              ),
            )}
          </Select>
        </Field>

        <Field
          label={canKeepKey ? "Neuer Schlüssel (optional)" : chosenProvider.keyLabel}
          hint={
            canKeepKey
              ? `Leer lassen, um den hinterlegten ${chosenProvider.providerName}-Schlüssel weiter zu nutzen.`
              : `Wird bei ${chosenProvider.providerName} geprüft und nur verschlüsselt gespeichert. Kosten trägt dein Konto.`
          }
        >
          <Input
            type="password"
            name="apiKey"
            autoComplete="off"
            spellCheck={false}
            placeholder={chosenProvider.placeholder}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            required={!canKeepKey}
          />
        </Field>

        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={!canLoad || loadingModels}
          onClick={handleLoadModels}
        >
          {loadingModels ? "Modelle werden geladen …" : "Modelle laden"}
        </Button>

        <Field
          label="Modell"
          hint={
            models.length === 0
              ? "Erst Schlüssel eingeben und „Modelle laden“ drücken."
              : "System-Prompt und niedriges Thinking setzt GymTracker im Hintergrund."
          }
        >
          <Select
            name="model"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            disabled={models.length === 0}
            required
          >
            {models.length === 0 ? <option value="">Noch keine Modelle geladen</option> : null}
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </Field>

        <ErrorMessage>{loadError ?? state.error}</ErrorMessage>
        {state.ok && !loadError ? <p className="text-sm font-medium text-up">Gespeichert.</p> : null}

        <SubmitButton className="w-full" disabled={!canSave} pendingLabel="Wird geprüft …">
          Speichern
        </SubmitButton>
      </form>

      {hint ? (
        <form action={deleteAiKeyAction}>
          <SubmitButton size="sm" variant="ghost" className="w-full" pendingLabel="…">
            Schlüssel löschen
          </SubmitButton>
        </form>
      ) : null}

      <p className="text-xs text-faint">
        Eingeschaltet gehen pro Übung Name, Zielbereich, Plannotiz und die letzten drei Trainings
        daran an die {chosenProvider.providerName}-API – keine Namen, E-Mail oder andere Übungen.
      </p>
    </div>
  );
}
