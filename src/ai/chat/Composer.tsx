// The model picker in the chat box: the chosen provider's models, for the open
// chat.

import { useEffect, useState } from "react";
import { aiApi, type AiModel, type AiProviderInfo } from "../../lib/api";
import { toast } from "../../ui";
import { useChat } from "./chatStore";

/** The provider's live model list, fetched once per provider while Texo runs. */
const modelCache = new Map<string, Promise<AiModel[]>>();
function loadModels(provider: AiProviderInfo["id"]): Promise<AiModel[]> {
  let p = modelCache.get(provider);
  if (!p) {
    p = aiApi.listModels(provider).catch((err) => {
      modelCache.delete(provider);
      throw err;
    });
    modelCache.set(provider, p);
  }
  return p;
}

/** The model for the open chat. */
export function ModelPicker({ provider, disabled, className = "max-w-[50%]" }: { provider: AiProviderInfo; disabled: boolean; className?: string }) {
  const chat = useChat((s) => s.current);
  const choice = useChat((s) => s.modelChoice[s.current?.id ?? ""]);
  const setChoice = useChat((s) => s.setModelChoice);
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setModels(null);
    setFailed(false);
    loadModels(provider.id).then(
      (list) => live && setModels(list),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [provider.id]);

  const value = choice ?? chat?.model ?? "";
  const defaultLabel = provider.id === "nvidia" ? "Default (fast chat model)" : `Default${provider.model ? ` (${provider.model})` : ""}`;
  const known = models ?? [];
  const extra = value && !known.some((m) => m.id === value) ? [value] : [];
  return (
    <select
      aria-label="Model"
      title={failed ? "Texo couldn't load the model list. The default model is used." : "Model for this chat"}
      disabled={disabled}
      value={value}
      onChange={(e) => {
        const next = e.target.value;
        if (!next && chat?.model) {
          toast("This chat keeps the model it was given. Start a new chat to use the default.", "info");
          return;
        }
        setChoice(next);
      }}
      className={`h-[22px] min-w-0 ${className} shrink truncate rounded-[3px] border-0 bg-transparent px-1 text-xs text-muted hover:bg-surface-2 hover:text-text disabled:opacity-50`}
    >
      <option value="">{defaultLabel}</option>
      {extra.map((m) => (
        <option key={m} value={m}>
          {m}
        </option>
      ))}
      {models === null && !failed && <option disabled>Loading models…</option>}
      {known.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label || m.id}
          {m.recommended ? " (suggested)" : ""}
          {m.free ? " · free" : ""}
        </option>
      ))}
    </select>
  );
}
