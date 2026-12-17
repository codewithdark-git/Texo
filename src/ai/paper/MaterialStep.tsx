// Step 1: the idea in the user's words, the files with results, pictures,
// where the paper should go. Only the idea is needed. Files from elsewhere
// are copied into the project.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "../../components/Dialog";
import { Glyph, X } from "../../components/icons";
import { Input, inputClass, textareaClass } from "../../components/ui/Input";
import { api, errorText } from "../../lib/api";
import { toast } from "../../ui";
import { useWorkspace } from "../../workspace/store";
import { IconButton } from "../../workspace/views/ViewHeader";
import { startRun } from "../agents/actions";
import { AccessNote } from "../agents/newTask";
import { EstimateLine, useEstimate } from "../agents/EstimateLine";
import { PythonPermission } from "../agents/PythonPermission";
import { useModels } from "../agents/NewTaskDialog";
import { useAccess } from "../aiAccess";
import { PATH_DROP_ATTR, registerPathDrop } from "../pathDrop";
import { candidates, DATA_EXTENSIONS, EMPTY_MATERIAL, materialProblem, PICTURE_EXTENSIONS, sortPaths } from "./paperLogic";
import { usePaper } from "./paperStore";
import type { Material } from "./paperTypes";

const LENGTHS = ["", "Short, about 4 pages", "About 8 pages", "Long, 12 pages or more"];
/** More project files than this are folded up. */
const SHOWN = 8;

function Block({ title, hint, actions, children }: { title: string; hint?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-border pt-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-strong">{title}</h3>
          {hint && <p className="text-muted">{hint}</p>}
        </div>
        {actions}
      </div>
      {children && <div className="mt-2">{children}</div>}
    </section>
  );
}

/** Files of one kind in the project, to tick. The ticked ones are always shown. */
function FilePicks({ files, ticked, onTick, none }: { files: string[]; ticked: string[]; onTick: (f: string, on: boolean) => void; none: string }) {
  const [all, setAll] = useState(false);
  const every = [...new Set([...ticked, ...files])];
  const shown = all ? every : every.slice(0, Math.max(SHOWN, ticked.length));
  if (!every.length) return <p className="text-muted">{none}</p>;
  return (
    <>
      <ul className="grid gap-x-4 @min-[640px]/paper:grid-cols-2">
        {shown.map((f) => (
          <li key={f}>
            <label className="flex h-7 items-center gap-2" title={f}>
              <input type="checkbox" checked={ticked.includes(f)} onChange={(e) => onTick(f, e.target.checked)} />
              <span className="truncate">{f}</span>
              {!files.includes(f) && <span className="shrink-0 text-warning">not found</span>}
            </label>
          </li>
        ))}
      </ul>
      {every.length > shown.length && (
        <button type="button" className="text-link hover:underline" onClick={() => setAll(true)}>
          Show all {every.length} files
        </button>
      )}
    </>
  );
}

export function MaterialStep({ project }: { project: string }) {
  const material = usePaper((s) => s.material);
  const set = usePaper((s) => s.setMaterial);
  const files = useWorkspace((s) => s.files);
  const main = useWorkspace((s) => s.project?.mainDocument ?? null);
  const { models, failed } = useModels();
  const [model, setModel] = useState("");
  const [access, recheck] = useAccess();
  const [starting, setStarting] = useState(false);
  const ids = useId();
  const found = candidates(files, main);
  const problem = materialProblem(material);

  const add = useRef(async (_: string[]) => {});
  add.current = async (paths: string[]) => {
    const { data, pictures, other } = sortPaths(paths);
    try {
      const newData = data.length ? await api.importFiles(project, "data", data) : [];
      const newPictures = pictures.length ? await api.importFiles(project, "figures", pictures) : [];
      await useWorkspace.getState().refreshFiles();
      const m = usePaper.getState().material;
      set({ files: [...m.files, ...newData], pictures: [...m.pictures, ...newPictures.map((path) => ({ path, caption: "" }))] });
      if (other.length) toast(`${other.length === 1 ? `“${other[0].split(/[\\/]/).pop()}”` : `${other.length} files`} can't be used here. Add tables, notes or pictures.`, "info");
    } catch (e) {
      toast(errorText(e), "error");
    }
  };
  useEffect(() => registerPathDrop("paper-material", (paths) => void add.current(paths)), []);

  const pick = async (pictures: boolean) => {
    const got = await openDialog({
      multiple: true,
      title: pictures ? "Add pictures" : "Add results and notes",
      filters: [pictures ? { name: "Pictures", extensions: PICTURE_EXTENSIONS } : { name: "Results and notes", extensions: DATA_EXTENSIONS }],
    });
    if (got) await add.current(Array.isArray(got) ? got : [got]);
  };

  const tick = (f: string, on: boolean) => set({ files: on ? [...material.files, f] : material.files.filter((x) => x !== f) });
  const tickPicture = (path: string, on: boolean) => set({ pictures: on ? [...material.pictures, { path, caption: "" }] : material.pictures.filter((p) => p.path !== path) });

  const estimate = useEstimate(project, "paper", {});

  const start = async () => {
    if (problem || starting) return;
    setStarting(true);
    const id = await startRun(project, {
      kind: "paper",
      prompt: material.idea.trim(),
      options: { title: "Write a paper", ...(model ? { model } : {}), extra: { paper: { ...material, idea: material.idea.trim() } } },
    });
    if (id) usePaper.getState().setMaterial(EMPTY_MATERIAL);
    setStarting(false);
  };

  return (
    <div {...{ [PATH_DROP_ATTR]: "paper-material" }} className="flex flex-col gap-4">
      <AccessNote access={access} onAccepted={recheck} className="border-y border-border py-3" />
      <div>
        <label htmlFor={`${ids}-idea`} className="text-base font-semibold text-strong">
          What is the paper about?
        </label>
        <p className="text-muted">In your own words: the question, what you did, what you found. Notes are fine.</p>
        <textarea
          id={`${ids}-idea`}
          rows={7}
          value={material.idea}
          onChange={(e) => set({ idea: e.target.value })}
          placeholder="We measured how fast coffee cools in four kinds of cups at room temperature…"
          className={`${textareaClass} mt-2 resize-y`}
        />
      </div>

      <Block
        title="Results and notes"
        hint="Tables (CSV, TSV, JSON), logs and text notes. Numbers in the paper come only from here and from your description."
        actions={
          <Button onClick={() => void pick(false)}>
            <Glyph name="add" size={14} /> Add files…
          </Button>
        }
      >
        <FilePicks files={found.data} ticked={material.files} onTick={tick} none="No result files in this project yet. Files you add are copied into its data folder." />
      </Block>

      <Block
        title="Your pictures"
        hint="Photos or plots to show as they are (PNG, JPG, PDF)."
        actions={
          <Button onClick={() => void pick(true)}>
            <Glyph name="add" size={14} /> Add pictures…
          </Button>
        }
      >
        <FilePicks files={found.pictures} ticked={material.pictures.map((p) => p.path)} onTick={tickPicture} none="None yet. Charts and tables are drawn from your result files." />
        {material.pictures.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {material.pictures.map((p) => (
              <li key={p.path} className="flex items-center gap-2">
                <span className="w-2/5 truncate" title={p.path}>
                  {p.path}
                </span>
                <Input aria-label={`What ${p.path} shows`} placeholder="What it shows" value={p.caption} onChange={(e) => set({ pictures: material.pictures.map((x) => (x.path === p.path ? { ...x, caption: e.target.value } : x)) })} />
                <IconButton label={`Leave out ${p.path}`} icon={<X />} onClick={() => tickPicture(p.path, false)} />
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Format" hint={main ? `It uses the design of ${main}. Pick another template by making a new project from it.` : "The project has no main document, so a plain article is used."}>
        <div className="grid gap-3 @min-[640px]/paper:grid-cols-3">
          <label className="block">
            Where it should go
            <Input className="mt-1" placeholder="A workshop, a journal, a class report" value={material.venue} onChange={(e) => set({ venue: e.target.value })} />
          </label>
          <label className="block">
            Length
            <select className={`${inputClass} mt-1`} value={material.length} onChange={(e) => set({ length: e.target.value })}>
              {LENGTHS.map((l) => (
                <option key={l} value={l}>
                  {l || "Whatever fits"}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Model
            <select className={`${inputClass} mt-1`} value={model} onChange={(e) => setModel(e.target.value)} title={failed ? "Texo couldn't load the model list, so the default model is used." : undefined}>
              <option value="">Your default model</option>
              {(models ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Block>

      <section aria-label="Before you start" className="border-t border-border pt-3">
        <ul className="list-disc space-y-0.5 pl-5 text-muted">
          <li>
            Texo sends your description, the files you ticked and the drafts to {"provider" in access ? access.provider.label : "your AI provider"}.
          </li>
          <li>Searches for related papers go to public services such as arXiv and Crossref. The search words can reveal your topic.</li>
          <li>AI agents write this draft and can be wrong. You stay responsible for the paper: check every claim, number and citation, and the rules on AI use where you submit it.</li>
        </ul>
        <div className="mt-3 space-y-3">
          <PythonPermission project={project} />
          <EstimateLine estimate={estimate} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={!!problem || starting || access.state !== "ready"} onClick={() => void start()}>
            {starting ? "Starting…" : "Read the material"}
          </Button>
          <span className="text-muted">{problem ?? "Next you check the numbers it found."}</span>
        </div>
      </section>
    </div>
  );
}

/** What a paper was started with. */
export function MaterialSummary({ material, model }: { material: Material | null; model: string }) {
  if (!material) return <p className="text-muted">Nothing has been read yet.</p>;
  const rows: [string, ReactNode][] = [
    ["Description", <p className="whitespace-pre-wrap break-words select-text">{material.idea}</p>],
    ["Results and notes", material.files.length ? material.files.join(", ") : "None"],
    ["Pictures", material.pictures.length ? material.pictures.map((p) => p.path).join(", ") : "None"],
    ["Where it goes", material.venue || "Not said"],
    ["Length", material.length || "Whatever fits"],
    ["Model", model],
  ];
  return (
    <dl className="space-y-3">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt className="font-semibold text-strong">{name}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
