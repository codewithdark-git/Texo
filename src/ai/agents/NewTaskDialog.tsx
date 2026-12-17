// The New task dialog for the task agent ("Custom task…"), the response
// to reviewers and "Polish the writing": a multiline prompt (it may hold several tasks), attachments
// with previews (pictures, PDFs as text, text files) and "Also save into
// project", and the profile and model to use. Reading files is shared with
// the chat (src/ai/chat/readAttachment.ts).

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { FileText, Loader2, Paperclip, X } from "../../components/icons";
import { aiApi, type AiModel } from "../../lib/api";
import type { AgentProfile, RebuttalExtra, RunContext, StartRequest } from "../../lib/agentsApi";
import { Button, Modal } from "../../components/Dialog";
import { inputClass, textareaClass } from "../../components/ui/Input";
import { toast } from "../../ui";
import { IconButton } from "../../workspace/views/ViewHeader";
import { useAiSettings } from "../aiPrefs";
import { AttachmentError, readDroppedPath, readFileObject, type ReadyAttachment } from "../chat/readAttachment";
import { PATH_DROP_ATTR, registerPathDrop } from "../pathDrop";
import { startRun } from "./actions";
import { EstimateLine, useEstimate } from "./EstimateLine";
import { LimitFields, limitsOf, NO_LIMITS } from "./LimitFields";
import { PythonPermission } from "./PythonPermission";
import type { NewTaskKind } from "./dialogStore";
import {
  attachmentsProblem,
  canSaveIntoProject,
  defaultSaveAs,
  runAttachLimit,
  saveAsProblem,
  saveUnavailableReason,
  toStartAttachment,
  type RunAttachment,
} from "./runAttachments";
import { runsForProject, useRuns } from "./runsStore";

const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/bmp,.pdf,.tex,.ltx,.bib,.sty,.cls,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.log";

let nextId = 1;

/** The provider's live model list (empty when it can't be loaded). */
export function useModels(): { models: AiModel[] | null; failed: boolean } {
  const provider = useAiSettings((s) => s.settings.provider);
  const [state, setState] = useState<{ models: AiModel[] | null; failed: boolean }>({ models: null, failed: false });
  useEffect(() => {
    let live = true;
    if (!useAiSettings.getState().loaded) void useAiSettings.getState().load();
    setState({ models: null, failed: false });
    aiApi.listModels(provider).then(
      (models) => live && setState({ models, failed: false }),
      () => live && setState({ models: [], failed: true }),
    );
    return () => {
      live = false;
    };
  }, [provider]);
  return state;
}

/** Profile and model pickers shared by the start dialogs. */
export function ProfileModelPicker({
  profiles,
  profileId,
  onProfile,
  model,
  onModel,
}: {
  profiles: AgentProfile[];
  profileId: string;
  onProfile: (id: string) => void;
  model: string;
  onModel: (m: string) => void;
}) {
  const { models, failed } = useModels();
  const profile = profiles.find((p) => p.id === profileId);
  const known = models ?? [];
  const extra = model && !known.some((m) => m.id === model) ? [model] : [];
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="block text-sm">
        Agent
        <select className={`${inputClass} mt-1`} value={profileId} onChange={(e) => onProfile(e.target.value)} disabled={profiles.length < 2}>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Model
        <select
          className={`${inputClass} mt-1`}
          value={model}
          onChange={(e) => onModel(e.target.value)}
          title={failed ? "Texo couldn't load the model list, so the default model is used." : undefined}
        >
          <option value="">{profile?.model ? `The agent's model (${profile.model})` : "Default for this agent"}</option>
          {extra.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          {models === null && <option disabled>Loading models…</option>}
          {known.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label || m.id}
              {m.recommended ? " (suggested)" : ""}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const KIND_NAME: Record<NewTaskKind, string> = { task: "Task agent", rebuttal: "Response to reviewers", polish: "Polish the writing" };

type Item = RunAttachment | { id: string; name: string; reading: true };
const isReady = (a: Item): a is RunAttachment => !("reading" in a);

function Preview({ a }: { a: RunAttachment }) {
  if (a.kind === "image" && a.dataUrl) return <img src={a.dataUrl} alt="" className="size-10 shrink-0 rounded-sm object-cover" />;
  return (
    <span className="grid size-10 shrink-0 place-items-center">
      <FileText className="text-muted" />
    </span>
  );
}

function AttachmentRow({ a, onChange, onRemove }: { a: Item; onChange: (patch: Partial<RunAttachment>) => void; onRemove: () => void }) {
  if (!isReady(a)) {
    return (
      <li className="flex items-center gap-2 border-t border-border py-1.5 text-sm">
        <span className="grid size-10 shrink-0 place-items-center">
          <Loader2 size={16} className="animate-spin text-muted" />
        </span>
        <span className="flex-1 truncate">Reading {a.name}…</span>
      </li>
    );
  }
  const savable = canSaveIntoProject(a);
  const pathProblem = a.save && savable ? saveAsProblem(a.saveAs) : null;
  const firstLines = a.kind === "text" && a.text ? a.text.split("\n").slice(0, 2).join(" ").slice(0, 140) : "";
  return (
    <li className="flex gap-2 border-t border-border py-1.5 text-sm">
      <Preview a={a} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate">{a.name}</span>
          <span className="shrink-0 text-xs text-muted">{a.note}</span>
        </div>
        {firstLines && <p className="truncate font-mono text-[11px] text-muted">{firstLines}</p>}
        <label className={`mt-1 flex items-center gap-1.5 ${savable ? "" : "opacity-60"}`} title={saveUnavailableReason(a) ?? undefined}>
          <input type="checkbox" disabled={!savable} checked={a.save && savable} onChange={(e) => onChange({ save: e.target.checked })} />
          Also save into project
          {a.save && savable && (
            <input
              aria-label={`Save ${a.name} as`}
              value={a.saveAs}
              onChange={(e) => onChange({ saveAs: e.target.value })}
              aria-invalid={pathProblem ? true : undefined}
              className={`${inputClass} ml-1 min-w-0 flex-1 font-mono text-xs!`}
            />
          )}
        </label>
        {pathProblem && <p className="mt-0.5 text-xs text-danger">{pathProblem}</p>}
        {a.save && savable && !pathProblem && <p className="mt-0.5 text-xs text-muted">It's added through the changes you review.</p>}
      </div>
      <IconButton label={`Remove ${a.name}`} icon={<X />} onClick={onRemove} />
    </li>
  );
}

export function NewTaskDialog({
  project,
  kind,
  profile,
  profiles,
  initialPrompt,
  initialAttachments,
  initialModel,
  context,
  onStarted,
  onClose,
}: {
  project: string;
  kind: NewTaskKind;
  profile: AgentProfile | null;
  profiles: AgentProfile[];
  /** Words to start from (e.g. typed in the chat box). */
  initialPrompt?: string;
  /** Files already read (e.g. attached in the chat box). */
  initialAttachments?: ReadyAttachment[];
  /** The model picked in the chat box. */
  initialModel?: string;
  /** What you were looking at and talking about. */
  context?: RunContext;
  /** Called with the new run's id before the dialog closes. */
  onStarted?: (runId: string) => void;
  onClose: () => void;
}) {
  const choices = useMemo(() => {
    const own = profiles.filter((p) => p.kind === kind);
    return own.length ? own : [{ id: kind, name: KIND_NAME[kind], kind, model: null } as AgentProfile];
  }, [profiles, kind]);
  const [profileId, setProfileId] = useState(profile?.id ?? choices[0]?.id ?? kind);
  const [model, setModel] = useState(initialModel ?? "");
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [items, setItems] = useState<Item[]>(() => (initialAttachments ?? []).map((r) => ({ ...r, id: `a${nextId++}`, save: false, saveAs: defaultSaveAs(r) })));
  const [reviewRunId, setReviewRunId] = useState("");
  const [starting, setStarting] = useState(false);
  const [limits, setLimits] = useState(NO_LIMITS);
  const chosenLimits = limitsOf(limits);
  const estimate = useEstimate(project, kind, chosenLimits ?? {});
  const fileInput = useRef<HTMLInputElement>(null);
  const runs = useRuns((s) => s.runs);
  const reviews = kind === "rebuttal" ? runsForProject(runs, project).filter((r) => r.kind === "reviewer" && r.hasReport) : [];

  const ready = items.filter(isReady);
  const reading = items.length > ready.length;
  const problem = attachmentsProblem(ready);
  const hasInput = kind === "polish" || prompt.trim() !== "" || ready.length > 0 || (kind === "rebuttal" && reviewRunId !== "");

  // The count as of the last render, plus files added since (a drop handler outlives renders).
  const count = useRef(0);
  count.current = items.length;
  const addReads = (reads: Iterable<{ name: string; read: () => Promise<ReadyAttachment> }>) => {
    for (const { name, read } of reads) {
      const refused = runAttachLimit(count.current);
      if (refused) {
        toast(refused, "info");
        return;
      }
      count.current++;
      const id = `a${nextId++}`;
      setItems((cur) => [...cur, { id, name, reading: true }]);
      read().then(
        (r) =>
          setItems((cur) =>
            cur.map((x) => (x.id === id ? { ...r, id, save: false, saveAs: defaultSaveAs(r) } : x)),
          ),
        (err) => {
          setItems((cur) => cur.filter((x) => x.id !== id));
          toast(err instanceof AttachmentError ? err.message : `Texo couldn't read “${name}”.`, "error");
        },
      );
    }
  };
  const addFiles = (files: Iterable<File>) => addReads([...files].map((f) => ({ name: f.name || "pasted picture", read: () => readFileObject(f) })));

  // Files dropped from the file manager arrive through the workspace (Tauri
  // takes OS drops; the onDrop below only sees drops from inside the page).
  const dropId = useMemo(() => `task-${nextId++}`, []);
  const addPathsRef = useRef((paths: string[]) => addReads(paths.map((p) => ({ name: p.split(/[\\/]/).pop() || "file", read: () => readDroppedPath(p) }))));
  useEffect(() => registerPathDrop(dropId, (paths) => addPathsRef.current(paths)), [dropId]);

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  };

  const start = async () => {
    if (!hasInput || reading || problem || !chosenLimits) return;
    setStarting(true);
    const chosen = choices.find((p) => p.id === profileId);
    const extra: RebuttalExtra | undefined = kind === "rebuttal" && reviewRunId ? { reviewRunId } : undefined;
    const request: StartRequest = {
      kind,
      // A placeholder profile (no profiles loaded) isn't sent.
      profileId: profiles.some((p) => p.id === profileId) ? profileId : null,
      prompt: prompt.trim(),
      attachments: ready.map(toStartAttachment),
      options: {
        ...chosenLimits,
        ...(model ? { model } : {}),
        ...(kind === "rebuttal" ? { title: "Response to reviewers" } : {}),
        ...(kind === "polish" ? { title: "Polish the writing" } : {}),
        ...(chosen && chosen.source !== "builtin" && chosen.name ? { profileName: chosen.name } : {}),
        ...(context ? { context } : {}),
        ...(extra ? { extra } : {}),
      },
    };
    const id = await startRun(project, request);
    setStarting(false);
    if (!id) return;
    onStarted?.(id);
    onClose();
  };

  const title = kind === "rebuttal" ? "Respond to reviewers" : kind === "polish" ? "Polish the writing" : profile ? profile.name : "Custom task";
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="space-y-3" {...{ [PATH_DROP_ATTR]: dropId }} onPaste={onPaste} onDrop={onDrop} onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}>
        <label className="block text-sm">
          {kind === "rebuttal" ? "Paste the reviews, or attach them below." : kind === "polish" ? "Which parts, and how should they sound? Leave it empty to look at the whole paper." : "What should the agent do? You can list several tasks, one per line."}
          <textarea
            autoFocus
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void start();
              }
            }}
            rows={kind === "rebuttal" ? 10 : kind === "polish" ? 3 : 6}
            placeholder={
              kind === "rebuttal"
                ? "Reviewer 1: The evaluation lacks a comparison with…"
                : kind === "polish"
                  ? "Only the introduction and the discussion. Keep it plain and short."
                  : "1. Shorten the abstract to 150 words\n2. Add the attached plot as a figure in Results\n3. Check that every table has a caption"
            }
            className={`${textareaClass} mt-1 resize-y`}
          />
        </label>

        {kind === "rebuttal" && reviews.length > 0 && (
          <label className="block text-sm">
            Also answer an earlier Texo review
            <select
              value={reviewRunId}
              onChange={(e) => setReviewRunId(e.target.value)}
              className={`${inputClass} mt-1`}
            >
              <option value="">No</option>
              {reviews.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title} ({new Date(r.startedAt * 1000).toLocaleDateString()})
                </option>
              ))}
            </select>
          </label>
        )}

        {kind !== "polish" && <div>
          <div className="mb-1.5 flex items-center gap-3">
            <div className="min-w-0 text-sm">
              Attachments
              <p className="text-xs text-muted">Pictures, PDFs and text files. You can also paste or drop them here.</p>
            </div>
            <Button className="ml-auto" onClick={() => fileInput.current?.click()}>
              <Paperclip size={14} /> Attach
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
          {items.length > 0 && (
            <ul>
              {items.map((a) => (
                <AttachmentRow
                  key={a.id}
                  a={a}
                  onRemove={() => setItems((cur) => cur.filter((x) => x.id !== a.id))}
                  onChange={(patch) => setItems((cur) => cur.map((x) => (x.id === a.id && isReady(x) ? { ...x, ...patch } : x)))}
                />
              ))}
            </ul>
          )}
        </div>}

        <ProfileModelPicker profiles={choices} profileId={profileId} onProfile={setProfileId} model={model} onModel={setModel} />
        <LimitFields value={limits} onChange={setLimits} usual={estimate ? { steps: estimate.maxSteps, minutes: estimate.maxMinutes } : undefined} />
        {kind === "task" && <PythonPermission project={project} />}
        <EstimateLine estimate={estimate} />

        <p className="text-xs text-muted">
          {kind === "polish"
            ? "It first reads the paper and shows you a style guide and the stiff passages it found. You choose what it rewrites, and you review every change before it's written."
            : "The agent works on a private copy in the background and may look things up on the web. Nothing in your files changes until you review and accept its changes."}
        </p>
        {problem && <p className="text-sm text-danger">{problem}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!hasInput || reading || !!problem || !chosenLimits || starting} onClick={() => void start()}>
            {starting && <Loader2 size={14} className="animate-spin" />} Start
          </Button>
        </div>
      </div>
    </Modal>
  );
}
