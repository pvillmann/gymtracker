/**
 * Anbieter-Vorlagen für die optionalen KI-Vorschläge (Progression und
 * Wochenrückblick). Das konkrete Modell wird nach Eingabe des Schlüssels
 * direkt beim Anbieter geladen und in den Einstellungen gewählt.
 */
export const AI_PROVIDERS = {
  anthropic: {
    label: "Anthropic (Claude)",
    shortLabel: "Claude",
    providerName: "Anthropic",
    defaultModel: "claude-haiku-5-5",
    keyLabel: "Anthropic-API-Schlüssel",
    placeholder: "sk-ant-…",
  },
  gemini: {
    label: "Google Gemini",
    shortLabel: "Gemini",
    providerName: "Google Gemini",
    defaultModel: "gemini-helium",
    keyLabel: "Google-Gemini-API-Schlüssel",
    placeholder: "AIza…",
  },
} as const;

export type AiProviderKey = keyof typeof AI_PROVIDERS;
export type AiProvider = (typeof AI_PROVIDERS)[AiProviderKey];
export const DEFAULT_AI_PROVIDER: AiProviderKey = "anthropic";
export const DEFAULT_AI_MODEL = AI_PROVIDERS.anthropic.defaultModel;

export type AiModelOption = { id: string; label: string };

export function isAiProvider(value: unknown): value is AiProviderKey {
  return typeof value === "string" && value in AI_PROVIDERS;
}

export function resolveAiProvider(value: string | null | undefined): AiProviderKey {
  return isAiProvider(value) ? value : DEFAULT_AI_PROVIDER;
}

export function resolveAiModel(provider: AiProviderKey, value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : AI_PROVIDERS[provider].defaultModel;
}
