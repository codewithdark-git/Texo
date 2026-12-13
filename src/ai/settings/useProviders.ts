// The AI providers and the one in use, for the settings sections that need them.
import { useCallback, useEffect, useState } from "react";
import type { AiProviderInfo, AiSettingsPatch } from "../../lib/api";
import { toast } from "../../ui";
import { FALLBACK_PROVIDERS, loadProviders, useAiSettings } from "../aiPrefs";
import { toAiError } from "../fixModel";

export function useProviders() {
  const settings = useAiSettings((s) => s.settings);
  const [providers, setProviders] = useState<AiProviderInfo[]>(FALLBACK_PROVIDERS);
  const refresh = useCallback(async () => setProviders(await loadProviders()), []);
  useEffect(() => {
    void useAiSettings.getState().load();
    void refresh();
  }, [refresh]);
  const provider = providers.find((p) => p.id === settings.provider) ?? providers[0];
  return { settings, providers, provider, refresh };
}

/** Saves a settings change, telling the user when the backend refuses it. */
export async function updateAi(patch: AiSettingsPatch): Promise<boolean> {
  try {
    await useAiSettings.getState().update(patch);
    return true;
  } catch (err) {
    toast(toAiError(err).message, "error");
    return false;
  }
}
