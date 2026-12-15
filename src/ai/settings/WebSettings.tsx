// Settings > Papers and web: which paper sources to search, optional keys for
// OpenAlex and Semantic Scholar (paper search) and Tavily or Brave (web
// search), a SearXNG address, which search to use, and an optional contact
// e-mail for Crossref. Keys go straight to the system's
// password store in Rust; this page only learns whether one is saved.

import { useEffect, useState } from "react";
import { Loader2 } from "../../components/icons";
import { Toggle } from "../../components/settingsControls";
import { errorText } from "../../lib/api";
import {
  OPEN_SOURCES,
  openSourceOn,
  PAPER_SOURCES,
  SEARCH_LABELS,
  SOURCE_LABELS,
  SERVICE_KEY_URLS,
  SERVICE_LABELS,
  webToolsApi,
  webToolsSummary,
  type OpenSource,
  type PaperSource,
  type SearchProvider,
  type SecretStatus,
  type ServiceSecret,
  type WebToolsStatus,
} from "../../lib/webToolsApi";
import { fieldClass, SelectSetting, Setting } from "../../settings/Setting";
import type { SettingId } from "../../settings/settingsLogic";
import { toast } from "../../ui";
import { searxngProblem } from "./agentSettingsLogic";
import { KeyLink, SecretField } from "./SecretField";

const SOURCE_HELP: Record<PaperSource, string> = {
  s2: "Abstracts, summaries and citation counts.",
  crossref: "Published journal and conference papers.",
  arxiv: "Preprints, with free PDFs.",
  openalex: "A large open index of scholarly works.",
};

const KEY_SETTINGS: Record<ServiceSecret, SettingId> = {
  openalex: "papers.openalex",
  semanticScholar: "papers.semanticScholar",
  tavily: "papers.tavily",
  brave: "papers.brave",
};

const emailProblem = (v: string) => (v.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? "That doesn't look like an e-mail address." : null);

export function WebSettings() {
  const [status, setStatus] = useState<WebToolsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    webToolsApi.status().then(
      (s) => live && setStatus(s),
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, []);

  if (error) return <p className="py-3 text-sm text-danger">These settings couldn't be loaded: {error}</p>;
  if (!status)
    return (
      <p className="flex items-center gap-2 py-3 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading…
      </p>
    );

  const keyOf = (s: ServiceSecret) => status.keys.find((k) => k.secret === s) ?? { secret: s, hasKey: false, storage: null, warning: null };
  const configured: SearchProvider[] = [
    ...(keyOf("tavily").hasKey ? (["tavily"] as const) : []),
    ...(keyOf("brave").hasKey ? (["brave"] as const) : []),
    ...(status.settings.searxngUrl ? (["searxng"] as const) : []),
  ];
  const chooseSearch = async (searchProvider: SearchProvider | "auto") => {
    try {
      setStatus(await webToolsApi.update({ searchProvider }));
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  return (
    <>
      <PaperSources status={status} onStatus={setStatus} />
      <OpenSources status={status} onStatus={setStatus} />
      <ServiceKey status={keyOf("openalex")} onStatus={setStatus} />
      <ServiceKey status={keyOf("semanticScholar")} onStatus={setStatus} />
      <ServiceKey status={keyOf("tavily")} onStatus={setStatus} />
      <ServiceKey status={keyOf("brave")} onStatus={setStatus} />
      <TextSetting
        id="papers.searxng"
        placeholder="https://search.example.org"
        value={status.settings.searxngUrl ?? ""}
        problem={searxngProblem}
        onSave={async (searxngUrl) => setStatus(await webToolsApi.update({ searxngUrl }))}
      />
      {configured.length > 1 ? (
        <SelectSetting<SearchProvider | "auto">
          id="papers.webSearch"
          value={status.settings.searchProvider ?? "auto"}
          options={[["auto", "Automatic (the first one set up)"], ...configured.map((p) => [p, SEARCH_LABELS[p]] as const)]}
          onChange={(v) => void chooseSearch(v)}
        />
      ) : (
        <Setting id="papers.webSearch">
          {configured.length === 1 ? SEARCH_LABELS[configured[0]] : "Nothing yet. Add a Tavily or Brave key, or a SearXNG address, to search the whole web. Until then agents use the open sources above."}
        </Setting>
      )}
      <TextSetting
        id="papers.contact"
        placeholder="you@example.org"
        value={status.settings.contactEmail ?? ""}
        problem={emailProblem}
        onSave={async (contactEmail) => setStatus(await webToolsApi.update({ contactEmail }))}
      />
    </>
  );
}

/** A tick box per paper source. OpenAlex also needs its key. */
function PaperSources({ status, onStatus }: { status: WebToolsStatus; onStatus: (s: WebToolsStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const hasOpenalexKey = status.keys.some((k) => k.secret === "openalex" && k.hasKey);
  const set = async (source: PaperSource, on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      onStatus(await webToolsApi.update({ sources: { [source]: on } }));
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting id="papers.sources">
      <div className="space-y-2">
        {PAPER_SOURCES.map((p) => (
          <label key={p} className="flex items-start gap-2 leading-[1.4]">
            <Toggle label={`Search ${SOURCE_LABELS[p]}`} checked={status.sources[p] ?? true} onChange={(on) => void set(p, on)} />
            <span>
              {SOURCE_LABELS[p]}
              <span className="block text-muted">{p === "openalex" && !hasOpenalexKey ? "Needs a free key (below) to join the search." : SOURCE_HELP[p]}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-2 text-muted">{webToolsSummary(status)}</p>
    </Setting>
  );
}

/** A tick box per open service the agents may ask. */
function OpenSources({ status, onStatus }: { status: WebToolsStatus; onStatus: (s: WebToolsStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const set = async (id: OpenSource, on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      onStatus(await webToolsApi.update({ openSources: { [id]: on } }));
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting id="papers.openSources">
      {OPEN_SOURCES.map((group) => (
        <fieldset key={group.title} className="mb-3">
          <legend className="mb-1.5 text-strong">{group.title}</legend>
          <div className="space-y-2">
            {group.items.map((s) => (
              <label key={s.id} className="flex items-start gap-2 leading-[1.4]">
                <Toggle label={`Ask ${s.label}`} checked={openSourceOn(status, s.id)} onChange={(on) => void set(s.id, on)} />
                <span>
                  {s.label}
                  <span className="block text-muted">{s.help}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="text-muted">When an agent searches, its search words go to the services that are on here.</p>
    </Setting>
  );
}

/** A service's key: saves or removes, never shows a saved key. */
function ServiceKey({ status, onStatus }: { status: SecretStatus; onStatus: (s: WebToolsStatus) => void }) {
  const name = SERVICE_LABELS[status.secret];
  const change = async (request: () => Promise<WebToolsStatus>, done: string) => {
    try {
      onStatus(await request());
      toast(done, "success");
      return true;
    } catch (err) {
      toast(errorText(err), "error");
      return false;
    }
  };
  return (
    <Setting id={KEY_SETTINGS[status.secret]}>
      <SecretField
        label={`${name} key`}
        hasKey={status.hasKey}
        storage={status.storage}
        warning={status.warning}
        onSave={(key) => change(() => webToolsApi.setKey(status.secret, key), `${name} key saved.`)}
        onRemove={() => change(() => webToolsApi.clearKey(status.secret), `${name} key removed.`)}
      />
      <KeyLink name={name} url={SERVICE_KEY_URLS[status.secret]} />
    </Setting>
  );
}

function TextSetting({
  id,
  placeholder,
  value,
  problem,
  onSave,
}: {
  id: SettingId;
  placeholder: string;
  value: string;
  problem: (v: string) => string | null;
  onSave: (v: string) => Promise<void>;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const issue = problem(text);
  const save = async () => {
    const v = text.trim();
    if (issue || v === value) return;
    try {
      await onSave(v);
      toast(v ? "Saved." : "Removed.", "success");
    } catch (err) {
      toast(errorText(err), "error");
    }
  };
  return (
    <Setting id={id} htmlFor={`set-${id}`}>
      <input
        id={`set-${id}`}
        className={fieldClass}
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={!!issue}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => e.key === "Enter" && void save()}
      />
      {issue && <p className="mt-1 text-danger">{issue}</p>}
    </Setting>
  );
}
