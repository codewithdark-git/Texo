// Settings > Models and keys: the provider, its key (it goes straight to the
// backend's secure store and is never shown again), the model, and a test.
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { aiApi, type AiKeyStatus, type AiModel, type AiProviderId, type AiProviderInfo, type AiSettings } from "../../lib/api";
import { fieldClass, SelectSetting, Setting, useSearching } from "../../settings/Setting";
import { toast, useUi } from "../../ui";
import { badBaseUrl } from "../aiPrefs";
import { toAiError } from "../fixModel";
import { KeyLink, SecretField } from "./SecretField";
import { updateAi, useProviders } from "./useProviders";

export function ModelsSettings() {
  const { settings, providers, provider, refresh } = useProviders();
  const changed = () => {
    useUi.getState().keysChanged();
    void refresh();
  };
  return (
    <>
      {!settings.enabled && (
        <p className="max-w-[640px] border-b border-border py-3 text-[13px]">
          Chat and agents are turned off, so none of this is used.{" "}
          <button type="button" className="text-link hover:underline" onClick={() => void updateAi({ enabled: true })}>
            Turn them on
          </button>
        </p>
      )}
      <SelectSetting<AiProviderId>
        id="models.provider"
        value={provider.id}
        options={providers.map((p) => [p.id, `${p.label}${p.key.hasKey ? " (key saved)" : ""}`] as const)}
        onChange={(id) => void updateAi({ provider: id }).then(refresh)}
      />
      <ServerSetting provider={provider} settings={settings} onSaved={changed} />
      <KeySetting key={`key-${provider.id}`} provider={provider} onChanged={changed} />
      <ModelSetting key={`model-${provider.id}`} provider={provider} settings={settings} />
      <TestConnection key={`test-${provider.id}`} provider={provider} />
      <PrivacyLink />
    </>
  );
}

function PrivacyLink() {
  if (useSearching()) return null;
  return (
    <p className="max-w-[640px] py-3 text-[13px]">
      <button type="button" className="text-link hover:underline" onClick={() => useUi.getState().openSettings("privacy")}>
        What gets sent, and to whom
      </button>
    </p>
  );
}

/** The custom provider's address. With another provider it shows only when searched for, to say how to get to it. */
function ServerSetting({ provider, settings, onSaved }: { provider: AiProviderInfo; settings: AiSettings; onSaved: () => void }) {
  const saved = settings.customBaseUrl ?? "";
  const [url, setUrl] = useState(saved);
  useEffect(() => setUrl(saved), [saved]);
  const searching = useSearching();
  if (provider.id !== "custom") return searching ? <Setting id="models.server" help="Choose Custom as the provider to set one." /> : null;
  const problem = url.trim() ? badBaseUrl(url) : null;
  const save = async () => {
    const next = url.trim();
    if (problem || next === saved) return;
    if (await updateAi({ customBaseUrl: next })) onSaved();
  };
  return (
    <Setting
      id="models.server"
      htmlFor="ai-base-url"
      help="Any server that speaks the OpenAI chat API. For Ollama on this computer use http://localhost:11434/v1; for LM Studio, http://localhost:1234/v1. A local server needs no key, and nothing leaves your computer. Other servers must use https://."
    >
      <input
        id="ai-base-url"
        className={fieldClass}
        value={url}
        spellCheck={false}
        aria-invalid={!!problem}
        placeholder="http://localhost:11434/v1"
        onChange={(e) => setUrl(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => e.key === "Enter" && void save()}
      />
      {problem && <p className="mt-1 text-danger">{problem}</p>}
    </Setting>
  );
}

/** The key. A saved one is never read back; the field only replaces or removes it. */
function KeySetting({ provider, onChanged }: { provider: AiProviderInfo; onChanged: () => void }) {
  const [status, setStatus] = useState<AiKeyStatus>(provider.key);
  useEffect(() => setStatus(provider.key), [provider.key]);
  useEffect(() => {
    let live = true;
    aiApi.keyStatus(provider.id).then(
      (s) => live && setStatus(s),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [provider.id]);

  const change = async (request: () => Promise<AiKeyStatus>, done: string) => {
    try {
      setStatus(await request());
      toast(done);
      onChanged();
      return true;
    } catch (err) {
      toast(toAiError(err).message, "error");
      return false;
    }
  };

  const optional = !provider.keyRequired;
  return (
    <Setting id="models.key" title={`${provider.label} API key${optional ? " (optional)" : ""}`}>
      {!status.hasKey && provider.id === "nvidia" && (
        <ol className="mb-2 list-decimal space-y-0.5 pl-5 text-muted">
          <li>Go to build.nvidia.com and sign in, or create a free account.</li>
          <li>Open “API Keys” and generate a key. It starts with “nvapi-”.</li>
          <li>Copy it and paste it here.</li>
        </ol>
      )}
      {!status.hasKey && provider.id !== "nvidia" && provider.id !== "custom" && provider.howTo && <p className="mb-2 text-muted">{provider.howTo}</p>}
      <SecretField
        label={`${provider.label} API key`}
        placeholder={optional ? "Only if your server needs one" : undefined}
        hasKey={status.hasKey}
        storage={status.storage}
        warning={status.warning}
        onSave={(key) => change(() => aiApi.setKey(provider.id, key), `${provider.label} key saved.`)}
        onRemove={() => change(() => aiApi.clearKey(provider.id), `${provider.label} key removed.`)}
      />
      {provider.keyUrl && <KeyLink name={provider.label} url={provider.keyUrl} />}
    </Setting>
  );
}

function ModelSetting({ provider, settings }: { provider: AiProviderInfo; settings: AiSettings }) {
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = settings.models[provider.id] ?? "";
  const [typed, setTyped] = useState(chosen);
  useEffect(() => setTyped(chosen), [chosen]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setModels(await aiApi.listModels(provider.id));
    } catch (err) {
      setModels(null);
      setError(toAiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [provider.id]);

  // Listing models needs a key (except for a custom server); don't ask without one.
  const canList = provider.key.hasKey || !provider.keyRequired;
  useEffect(() => {
    if (canList) void load();
  }, [load, canList]);

  const choose = (id: string) => {
    const model = id.trim() || null;
    if (model === (settings.models[provider.id] ?? null)) return;
    void updateAi({ model: { provider: provider.id, model } });
  };

  const recommended = models?.find((m) => m.recommended);
  return (
    <Setting id="models.model" htmlFor="ai-model">
      <div className="flex flex-wrap gap-2">
        {models && models.length > 0 ? (
          <select id="ai-model" className={fieldClass} value={chosen} onChange={(e) => choose(e.target.value)}>
            <option value="">Let Texo choose{recommended ? ` (${recommended.label || recommended.id})` : ""}</option>
            {chosen && !models.some((m) => m.id === chosen) && <option value={chosen}>{chosen} (not in the list)</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id}
                {m.free ? ", free" : ""}
                {m.recommended ? ", suggested" : ""}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="ai-model"
            className={fieldClass}
            spellCheck={false}
            placeholder={provider.model ?? "Leave empty to let Texo choose"}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={() => choose(typed)}
            onKeyDown={(e) => e.key === "Enter" && choose(typed)}
          />
        )}
        <Button onClick={() => void load()} disabled={loading || !canList}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh list
        </Button>
      </div>
      <p className="mt-1.5 text-muted">
        {!canList
          ? "Save a key to see this provider's models."
          : error
            ? `Couldn't load the list of models: ${error} You can type a model name instead.`
            : loading
              ? "Loading the provider's models…"
              : "If you're unsure, let Texo choose."}
      </p>
    </Setting>
  );
}

function TestConnection({ provider }: { provider: AiProviderInfo }) {
  const [state, setState] = useState<{ kind: "idle" | "running" | "ok" | "fail"; text?: string }>({ kind: "idle" });
  const test = async () => {
    setState({ kind: "running" });
    try {
      const result = await aiApi.testConnection(provider.id);
      setState({ kind: result.ok ? "ok" : "fail", text: result.message });
    } catch (err) {
      setState({ kind: "fail", text: toAiError(err).message });
    }
  };
  return (
    <Setting id="models.test">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button onClick={() => void test()} disabled={state.kind === "running"}>
          {state.kind === "running" && <Loader2 size={14} className="animate-spin" />} Test
        </Button>
        <span role="status" className={state.kind === "ok" ? "text-success" : "text-danger"}>
          {state.text}
        </span>
      </div>
    </Setting>
  );
}
