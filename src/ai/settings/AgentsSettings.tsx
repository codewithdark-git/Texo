// Settings > Chat and agents, and This project > Agents: the agent profiles
// (built-in ones you can change and reset, your own ones you can add,
// duplicate and delete) and the defaults: which model each role uses with its
// fallbacks, and how many runs work at the same time. Edits not saved yet are
// kept while another tab is in front.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUp, Copy, Loader2, Plus, RefreshCw, RotateCcw, Trash2, X } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { Menu } from "../../components/Menu";
import { Toggle } from "../../components/settingsControls";
import { inputClass, textareaClass } from "../../components/ui/Input";
import { aiApi, errorText, type AiModel, type AiProviderInfo } from "../../lib/api";
import {
  duplicateProfile,
  newProfile,
  profilesApi,
  type AgentDefaults,
  type AgentProfile,
  type ProfileScope,
  type ProfilesView,
  type RoleModels,
} from "../../lib/agentsApi";
import { agentUiApi } from "../../lib/agentUiApi";
import { SelectSetting, Setting, ToggleSetting, useShown } from "../../settings/Setting";
import { forgetKept, useKept } from "../../settings/settingsStore";
import { toast, useUi } from "../../ui";
import { useWorkspace } from "../../workspace/store";
import {
  addFallback,
  asksAboutWriting,
  checkedTools,
  defaultSteps,
  kindLabel,
  KIND_LABELS,
  MAX_INSTRUCTIONS_CHARS,
  modelChoices,
  moveUp,
  onlyReports,
  profileChanged,
  profileProblems,
  removalOf,
  removeAt,
  roleOf,
  ROLE_LABELS,
  ROLES,
  setOnlyReports,
  sourceLabel,
  toggleTool,
  toolLabel,
  tryDialog,
  withRole,
  type ProfileRemoval,
  type Role,
} from "./agentSettingsLogic";
import { openAgentDialog } from "../agents/dialogStore";
import { InlineConfirm } from "./InlineConfirm";
import { updateAi, useProviders } from "./useProviders";

const ICON_BUTTON = "grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40";

/** The provider's live model list (null: not loaded or can't be listed). */
function useLiveModels(provider: AiProviderInfo) {
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canList = provider.key.hasKey || !provider.keyRequired;
  const load = useCallback(async () => {
    if (!canList) return;
    setLoading(true);
    setError(null);
    try {
      setModels(await aiApi.listModels(provider.id));
    } catch (err) {
      setModels(null);
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [provider.id, canList]);
  useEffect(() => {
    void load();
  }, [load]);
  return { models, loading, error, canList, reload: load };
}

/** Settings > Chat and agents: the switch, then the profiles and defaults for all projects. */
export function AgentsSettings() {
  const { settings, provider } = useProviders();
  return (
    <>
      <ToggleSetting id="agents.enabled" checked={settings.enabled} onChange={(enabled) => void updateAi({ enabled })} />
      {settings.enabled && <ProfilesAndDefaults key={provider.id} provider={provider} project={null} />}
    </>
  );
}

/** This project > Agents: the profiles as this project sees them. Saving one here keeps it to this project. */
export function ProjectAgents({ project }: { project: string }) {
  const { settings, provider } = useProviders();
  if (!settings.enabled) {
    return (
      <Setting id="project.profiles" help="Chat and agents are turned off.">
        <Button onClick={() => useUi.getState().openSettings("agents")}>Chat and agents settings</Button>
      </Setting>
    );
  }
  return <ProfilesAndDefaults key={`${project}-${provider.id}`} provider={provider} project={project} />;
}

function ProfilesAndDefaults({ provider, project }: { provider: AiProviderInfo; project: string | null }) {
  const [view, setView] = useState<ProfilesView | null>(null);
  const [kindTools, setKindTools] = useState<Record<string, string[]>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const live = useLiveModels(provider);

  useEffect(() => {
    let alive = true;
    Promise.all([profilesApi.list(project), agentUiApi.kindTools()]).then(
      ([v, tools]) => {
        if (!alive) return;
        setView(v);
        setKindTools(tools);
      },
      (err) => alive && setLoadError(errorText(err)),
    );
    return () => {
      alive = false;
    };
  }, [project]);

  if (loadError) return <p className="py-3 text-sm text-danger">The agent settings couldn't be loaded: {loadError}</p>;
  if (!view)
    return (
      <p className="flex items-center gap-2 py-3 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading the agents…
      </p>
    );

  return (
    <>
      <Profiles view={view} kindTools={kindTools} project={project} live={live} onView={setView} />
      {!project && <DefaultsEditor provider={provider} defaults={view.defaults} live={live} onView={setView} />}
    </>
  );
}

function Profiles({
  view,
  kindTools,
  project,
  live,
  onView,
}: {
  view: ProfilesView;
  kindTools: Record<string, string[]>;
  project: string | null;
  live: Live;
  onView: (v: ProfilesView) => void;
}) {
  const place = project ?? "all";
  const [selected, setSelected] = useKept<string>(`profile.open:${place}`);
  const [creating, setCreating] = useKept<AgentProfile>(`profile.new:${place}`);
  // Counts the new profiles started, so a second one starts with a fresh form.
  const [started, setStarted] = useState(0);
  const draftKey = (id: string) => `profile.draft:${place}:${id}`;
  const editing = creating ?? view.profiles.find((p) => p.id === selected) ?? null;

  const create = (profile: AgentProfile) => {
    forgetKept(draftKey(""));
    setStarted((n) => n + 1);
    setSelected(null);
    setCreating(profile);
  };

  return (
    <Setting
      id={project ? "project.profiles" : "agents.profiles"}
      action={
        <Menu
          items={Object.entries(KIND_LABELS).map(([kind, label]) => ({ label, onSelect: () => create(newProfile(kind)) }))}
          trigger={({ open, toggle }) => (
            <Button variant="ghost" className="-my-1" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
              <Plus size={14} /> New profile
            </Button>
          )}
        />
      }
    >
      {view.warnings.map((w) => (
        <p key={w} className="mb-2 text-warning">
          {w}
        </p>
      ))}
      {project && !!view.waiting?.length && (
        <div className="mb-3 space-y-2 border-l border-warning pl-3">
          <p>
            This project came with its own agents: {view.waiting.join(", ")}. They are off, because their instructions were written by whoever made the project. Allow them if you trust that person.
          </p>
          <Button onClick={() => void profilesApi.allowProject(project).then(onView, (err) => toast(errorText(err), "error"))}>Allow them</Button>
        </div>
      )}
      <ul className="border-y border-border py-1">
        {view.profiles.map((p) => {
          const on = !creating && editing?.id === p.id;
          return (
            <li key={`${p.source}-${p.id}`}>
              <button
                type="button"
                aria-expanded={on}
                onClick={() => {
                  setCreating(null);
                  setSelected(on ? null : p.id);
                }}
                className={`flex h-7 w-full items-center gap-3 px-2 text-left ${on ? "bg-selected text-selected-ink" : "hover:bg-surface-2"}`}
              >
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="min-w-0 truncate text-xs text-muted">{sourceLabel(p)}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {editing && (
        <ProfileEditor
          key={creating ? `new-${started}` : `${editing.source}-${editing.id}`}
          profile={editing}
          draftKey={draftKey(editing.id)}
          isNew={!!creating}
          project={project}
          tools={kindTools[editing.kind] ?? []}
          live={live}
          onView={(v, focusId) => {
            onView(v);
            setCreating(null);
            setSelected(focusId);
          }}
          onDuplicate={(p) => create(duplicateProfile(p))}
          onClose={() => {
            setCreating(null);
            setSelected(null);
          }}
        />
      )}
    </Setting>
  );
}

type Live = ReturnType<typeof useLiveModels>;

function ProfileEditor({
  profile,
  draftKey,
  isNew,
  project,
  tools,
  live,
  onView,
  onDuplicate,
  onClose,
}: {
  profile: AgentProfile;
  draftKey: string;
  isNew: boolean;
  /** Set on the project's own page: what is saved applies to this project only. */
  project: string | null;
  tools: string[];
  live: Live;
  onView: (v: ProfilesView, focusId: string | null) => void;
  onDuplicate: (p: AgentProfile) => void;
  onClose: () => void;
}) {
  const [edited, setEdited] = useKept<AgentProfile>(draftKey);
  const draft = edited ?? profile;
  const scope: ProfileScope = project ? "project" : "global";
  const openProject = useWorkspace((s) => s.project?.path ?? null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const problems = useMemo(() => profileProblems(draft), [draft]);
  const changed = profileChanged(draft, profile);
  const removal = isNew ? null : removalOf(profile, !!project);
  const patch = (p: Partial<AgentProfile>) => setEdited({ ...draft, ...p });
  const on = checkedTools(tools, draft.tools);

  const save = async (): Promise<AgentProfile | null> => {
    if (problems.length || busy) return null;
    setBusy(true);
    try {
      // The open project is named either way, so a new profile's id can't clash with one of its own.
      const before = new Set((await profilesApi.list(openProject)).profiles.map((p) => p.id));
      const merged = await profilesApi.save(scope, draft, openProject);
      const id = isNew ? (merged.profiles.find((p) => !before.has(p.id))?.id ?? null) : draft.id;
      const v = project === openProject ? merged : await profilesApi.list(project);
      toast(`Saved “${draft.name.trim()}”.`, "success");
      setEdited(null);
      onView(v, id);
      return v.profiles.find((p) => p.id === id) ?? null;
    } catch (err) {
      toast(errorText(err), "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** Saves what was changed, then opens the start dialog asking for one section only. */
  const tryIt = async () => {
    const saved = isNew || changed ? await save() : profile;
    if (saved) openAgentDialog(tryDialog(saved));
  };

  const remove = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      const v = removal === "reset" ? await profilesApi.reset(profile.id, null) : await profilesApi.remove(scope, profile.id, project);
      toast(
        removal === "delete" ? `Deleted “${profile.name}”.` : removal === "reset" ? `“${profile.name}” is back to Texo's default.` : `“${profile.name}” is the one for all projects again.`,
        "success",
      );
      setEdited(null);
      onView(v, v.profiles.some((p) => p.id === profile.id) ? profile.id : null);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const modelList = modelChoices(live.models, [draft.model, ...draft.fallbackModels]);
  const instructionsLeft = MAX_INSTRUCTIONS_CHARS - [...draft.instructions].length;

  return (
    <div role="group" aria-label={isNew ? "New profile" : `Profile ${profile.name}`} className="mt-3 space-y-3 border-l border-border-strong pl-4">
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate font-semibold text-strong">{isNew ? "New profile" : profile.name}</span>
        <span className="shrink-0 text-muted">{kindLabel(draft.kind)}</span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="Close the profile"
          className={ICON_BUTTON}
          onClick={() => {
            setEdited(null);
            onClose();
          }}
        >
          <X size={16} />
        </button>
      </div>

      <label className="block">
        Name
        <input className={`${inputClass} mt-1`} maxLength={80} value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
      </label>
      <label className="block">
        Description (optional)
        <input
          className={`${inputClass} mt-1`}
          maxLength={200}
          placeholder="One line, shown where you pick a profile"
          value={draft.description}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </label>
      <label className="block">
        Instructions
        <textarea
          className={`${textareaClass} mt-1 block`}
          rows={5}
          value={draft.instructions}
          placeholder="Added to the agent's own instructions, such as “Use British spelling.” or “Never change the abstract.”"
          onChange={(e) => patch({ instructions: e.target.value })}
        />
        <span className={`mt-0.5 block text-right text-xs ${instructionsLeft < 0 ? "text-danger" : "text-muted"}`}>{instructionsLeft} characters left</span>
      </label>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span>Model</span>
          <Button variant="ghost" onClick={() => void live.reload()} disabled={live.loading || !live.canList}>
            <RefreshCw size={14} className={live.loading ? "animate-spin" : ""} /> Refresh list
          </Button>
        </div>
        <ModelSelect
          label="Profile model"
          value={draft.model ?? ""}
          choices={modelList}
          emptyLabel="Use the model set for this kind of job"
          onChange={(model) => patch({ model: model || null })}
        />
        <FallbackList
          fallbacks={draft.fallbackModels}
          main={draft.model}
          choices={modelList}
          onChange={(fallbackModels) => patch({ fallbackModels })}
        />
        <LiveNote live={live} />
      </div>

      {asksAboutWriting(draft.kind, tools) && (
        <fieldset>
          <legend className="mb-1.5">May this agent change files, or only report?</legend>
          {[
            { report: false, label: "Change files", help: "You see every change before it is saved, unless you turn on automatic saving." },
            { report: true, label: "Only report", help: "It reads and answers. It can't edit, add or delete anything." },
          ].map((o) => (
            <label key={o.label} className="flex items-start gap-2 py-0.5">
              <input
                type="radio"
                name={`writes-${draftKey}`}
                className="mt-px size-4 shrink-0 accent-accent"
                checked={onlyReports(tools, draft.tools) === o.report}
                onChange={() => patch({ tools: setOnlyReports(tools, draft.tools, o.report), ...(o.report ? { autoApply: false } : {}) })}
              />
              <span>
                {o.label}
                <span className="block text-xs text-muted">{o.help}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {tools.length > 0 && (
        <fieldset>
          <legend className="mb-1.5">What it may use{draft.tools.length === 0 ? " (everything)" : ""}</legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-4 gap-y-1.5">
            {tools.map((t) => {
              const { label, help } = toolLabel(t);
              return (
                <label key={t} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-px size-4 shrink-0 accent-accent"
                    checked={on.has(t)}
                    disabled={on.has(t) && on.size <= 1}
                    onChange={() => patch({ tools: toggleTool(tools, draft.tools, t) })}
                  />
                  <span>
                    {label}
                    {help && <span className="block text-xs text-muted">{help}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <label className="flex items-center gap-2">
        Steps at most
        <input
          type="number"
          min={1}
          max={200}
          className={`${inputClass} max-w-20`}
          placeholder={String(defaultSteps(draft.kind))}
          value={draft.maxSteps ?? ""}
          onChange={(e) => {
            const v = e.target.value.trim();
            patch({ maxSteps: v === "" ? null : Number(v) });
          }}
        />
      </label>
      <div>
        <label className="flex items-start gap-2">
          <Toggle label="Apply changes automatically" checked={draft.autoApply} onChange={(autoApply) => patch({ autoApply })} />
          <span>Apply changes automatically</span>
        </label>
        <p className="mt-1 text-muted">
          {draft.autoApply
            ? "Changes are written when the run finishes, except anything flagged for your attention. Your history can undo them."
            : "You review every change before it is written."}
        </p>
      </div>

      {draft.kind === "reviewer" && (
        <p className="text-muted">To change the venue, the reviewers and how strict they are, type /review in the chat, adjust the setup and save it as a profile.</p>
      )}

      {problems.length > 0 && (edited || !isNew) && (
        <ul className="text-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => void save()} disabled={busy || (!isNew && !changed) || problems.length > 0}>
          {busy && <Loader2 size={14} className="animate-spin" />} {project ? "Save for this project" : "Save"}
        </Button>
        {openProject && draft.kind !== "fixer" && (
          <Button onClick={() => void tryIt()} disabled={busy || problems.length > 0} title="Starts it on one section of the open project">
            {isNew || changed ? "Save and try it" : "Try it"}
          </Button>
        )}
        {!isNew && changed && (
          <Button onClick={() => setEdited(null)} disabled={busy}>
            Undo changes
          </Button>
        )}
        {!isNew && (
          <Button variant="ghost" onClick={() => onDuplicate(draft)}>
            <Copy size={14} /> Duplicate
          </Button>
        )}
        {removal && (
          <Button variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>
            {removal === "delete" ? <Trash2 size={14} /> : <RotateCcw size={14} />} {REMOVAL[removal].button}…
          </Button>
        )}
      </div>

      {confirming && removal && (
        <InlineConfirm
          message={REMOVAL[removal].message(profile.name)}
          confirmLabel={REMOVAL[removal].button}
          danger
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

const REMOVAL: Record<ProfileRemoval, { button: string; message: (name: string) => string }> = {
  delete: { button: "Delete", message: (name) => `Delete “${name}”? Runs that already used it keep their history.` },
  reset: {
    button: "Reset",
    message: (name) => `Reset “${name}”? Your changes to this built-in profile are removed and Texo's own setup comes back. A version saved for one project stays.`,
  },
  restore: {
    button: "Remove this project's version",
    message: (name) => `Remove this project's version of “${name}”? The one for all projects is used here again.`,
  },
};

function ModelSelect({
  label,
  value,
  choices,
  emptyLabel,
  onChange,
}: {
  label: string;
  value: string;
  choices: { id: string; label: string }[];
  emptyLabel: string;
  onChange: (id: string) => void;
}) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  if (!choices.length) {
    return (
      <input
        aria-label={label}
        className={inputClass}
        spellCheck={false}
        placeholder={emptyLabel}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => typed.trim() !== value && onChange(typed.trim())}
        onKeyDown={(e) => e.key === "Enter" && typed.trim() !== value && onChange(typed.trim())}
      />
    );
  }
  return (
    <select aria-label={label} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {choices.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

/** Fallback models in the order they're tried, with add / remove / move up. */
function FallbackList({
  fallbacks,
  main,
  choices,
  onChange,
}: {
  fallbacks: string[];
  main: string | null;
  choices: { id: string; label: string }[];
  onChange: (next: string[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const add = (id: string) => {
    const next = addFallback(fallbacks, id, main);
    if (next !== fallbacks) onChange(next);
    setTyped("");
  };
  return (
    <div className="mt-2">
      <div className="mb-1">If it is busy or fails, try these in order</div>
      {fallbacks.length > 0 && (
        <ol className="mb-1.5">
          {fallbacks.map((m, i) => (
            <li key={m} className="flex h-7 items-center gap-1.5">
              <span className="text-muted">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{m}</span>
              <button type="button" aria-label={`Try ${m} earlier`} disabled={i === 0} className={ICON_BUTTON} onClick={() => onChange(moveUp(fallbacks, i))}>
                <ArrowUp size={14} />
              </button>
              <button type="button" aria-label={`Remove ${m}`} className={ICON_BUTTON} onClick={() => onChange(removeAt(fallbacks, i))}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
      {fallbacks.length < 8 &&
        (choices.length ? (
          <select aria-label="Add a fallback model" className={inputClass} value="" onChange={(e) => e.target.value && add(e.target.value)}>
            <option value="">Add a fallback model…</option>
            {choices
              .filter((c) => c.id !== main && !fallbacks.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
          </select>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add(typed);
            }}
          >
            <input aria-label="Fallback model name" className={inputClass} spellCheck={false} placeholder="Model name" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Button type="submit" disabled={!typed.trim()}>
              Add
            </Button>
          </form>
        ))}
    </div>
  );
}

function LiveNote({ live }: { live: Live }) {
  if (!live.canList) return <p className="mt-1.5 text-muted">Save a key under Models and keys to pick from the provider's models.</p>;
  if (live.error) return <p className="mt-1.5 text-warning">Couldn't load the list of models: {live.error} You can type model names instead.</p>;
  if (live.loading) return <p className="mt-1.5 text-muted">Loading the provider's models…</p>;
  return null;
}

/** Model per role for the current provider, and how many runs work at once. Both are saved together. */
function DefaultsEditor({
  provider,
  defaults,
  live,
  onView,
}: {
  provider: AiProviderInfo;
  defaults: AgentDefaults;
  live: Live;
  onView: (v: ProfilesView) => void;
}) {
  const [edited, setEdited] = useKept<AgentDefaults>("agent.defaults");
  const draft = edited ?? defaults;
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(defaults);
  const shown = useShown("agents.models", "agents.parallel");

  const save = async () => {
    setBusy(true);
    try {
      onView(await profilesApi.saveDefaults(draft, null));
      setEdited(null);
      toast("Agent defaults saved.", "success");
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const setRole = (role: Role, next: RoleModels) => setEdited(withRole(draft, provider.id, role, next));

  return (
    <>
      <Setting
        id="agents.models"
        title={`Model for each job with ${provider.label}`}
        help="Used by every profile that doesn't pick its own model. Leave one empty to use the model chosen under Models and keys."
      >
        <div className="space-y-4">
          {ROLES.map((role) => {
            const r = roleOf(draft, provider.id, role);
            const choices = modelChoices(live.models, [r.model, ...r.fallbacks]);
            const { label, help } = ROLE_LABELS[role];
            return (
              <div key={role} role="group" aria-label={label}>
                <div className="text-strong">{label}</div>
                <div className="mb-1.5 text-muted">{help}</div>
                <ModelSelect
                  label={`${label} model`}
                  value={r.model}
                  choices={choices}
                  emptyLabel="The model chosen under Models and keys"
                  onChange={(model) => setRole(role, { ...r, model })}
                />
                {r.model && role !== "vision" && (
                  <label className="mt-2 flex items-start gap-2">
                    <Toggle label={`${label}: think before answering`} checked={r.thinking ?? false} onChange={(thinking) => setRole(role, { ...r, thinking })} />
                    <span>Think before answering. Better results, but slower.</span>
                  </label>
                )}
                {r.model && <FallbackList fallbacks={r.fallbacks} main={r.model} choices={choices} onChange={(fallbacks) => setRole(role, { ...r, fallbacks })} />}
              </div>
            );
          })}
        </div>
        <LiveNote live={live} />
      </Setting>

      <SelectSetting
        id="agents.parallel"
        value={String(draft.maxParallel)}
        options={[1, 2, 3, 4, 5].map((n) => [String(n), String(n)] as const)}
        onChange={(v) => setEdited({ ...draft, maxParallel: Number(v) })}
      />

      {shown && (
        <div className="flex flex-wrap gap-2 py-3">
          <Button variant="primary" onClick={() => void save()} disabled={!changed || busy}>
            {busy && <Loader2 size={14} className="animate-spin" />} Save models and limit
          </Button>
          {changed && (
            <Button onClick={() => setEdited(null)} disabled={busy}>
              Undo changes
            </Button>
          )}
        </div>
      )}
    </>
  );
}
