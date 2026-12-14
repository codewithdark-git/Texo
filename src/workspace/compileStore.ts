import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  api,
  COMPILE_OUTPUT_EVENT,
  errorText,
  type CompileResult,
  type Compiler,
  type DocumentTarget,
  type Engine,
  type Issue,
  type OutputChunk,
  type Toolchains,
} from "../lib/api";
import { monaco } from "../editor/monaco";
import { MARKER_OWNER, markerSpan } from "../editor/markers";
import { forgetDocuments, noteDocument } from "./documents";
import { onProjectChanged, useWorkspace } from "./store";
import { toast } from "../ui";

const PREFS_KEY = "texo.compile";
const MAX_OUTPUT_LINES = 4000;
const AUTO_DELAY_MS = 300;
export { MARKER_OWNER };

/** Files whose changes are worth recompiling for. */
const COMPILE_INPUT = /\.(tex|bib|sty|cls|bst|bbx|cbx|png|jpe?g|pdf|eps|svg|csv|dat|tikz|latexmkrc)$/i;

function loadAuto(): boolean {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}").auto ?? true;
  } catch {
    return true;
  }
}

/** A build that ended, kept so its document can be shown again. */
interface Kept {
  result: CompileResult;
  finishedAt: number;
  output: string[];
}

interface CompileStore {
  compiling: boolean;
  queued: boolean;
  /** What Compile builds now: the document the open file belongs to. */
  target: DocumentTarget | null;
  /** The document being built, when known beforehand. */
  building: string | null;
  /** The build that Problems, Output and the PDF show: the last one, or one the user went back to. */
  result: CompileResult | null;
  /** The last build of each document since the project opened. */
  kept: Record<string, Kept>;
  /** Instead of `result`: a PDF built before the project was opened, shown when asked for. */
  earlier: { document: string; path: string; at: number } | null;
  /** When the last compile finished (ms since epoch). */
  finishedAt: number | null;
  /** Console output of the current or last compile. */
  output: string[];
  toolchains: Toolchains | null;
  compiler: Compiler;
  auto: boolean;
  error: string | null;
  /** Someone asked for the current or last compile; it didn't just follow a save. */
  asked: boolean;

  init: () => Promise<void>;
  reset: () => void;
  /**
   * Builds the document `file` belongs to, by default the open file.
   * `byItself`: nobody asked for it (after a save, on opening).
   */
  compile: (byItself?: boolean, file?: string | null) => Promise<void>;
  /** Works out `target` again. Never builds. */
  locate: () => Promise<void>;
  /** Shows the target's last PDF and problems without building. */
  showTarget: () => void;
  /** Always builds `file`, whatever is open; null stops that. */
  pin: (file: string | null) => Promise<void>;
  abort: () => Promise<void>;
  setAuto: (auto: boolean) => void;
  setCompiler: (compiler: Compiler) => Promise<void>;
  setEngine: (engine: Engine) => Promise<void>;
  refreshToolchains: () => Promise<void>;
  /** Lets this project run its own latexmkrc, then recompiles. */
  trust: () => Promise<void>;
}

let unlisten: UnlistenFn | null = null;
/** Bumped for every compile and on reset, so a superseded run's late result is ignored. */
let currentRun = 0;
let autoTimer: ReturnType<typeof setTimeout> | undefined;
let modelListener: monaco.IDisposable | null = null;
let stopFollowing: (() => void) | null = null;
/** Files saved since the last compile started; the next automatic one picks its document from them. */
const changed = new Set<string>();
/** What the queued compile is for. */
let next: { file: string | null; asked: boolean } | null = null;
/** Bumped for every `locate`, so a slow answer about another file is ignored. */
let located = 0;

/**
 * The file an automatic compile is about: the open one if it was saved, else
 * the last one saved. A deleted file says nothing about where it belonged.
 */
export function savedFile(saved: string[], active: string | null, exists: (path: string) => boolean): string | null {
  if (active && saved.includes(active)) return active;
  return saved.filter(exists).pop() ?? active;
}

/** The document whose PDF is on screen. */
export const shownDocument = (s: Pick<CompileStore, "result" | "earlier">): string | null =>
  s.result ? s.result.document : (s.earlier?.document ?? null);

const pathOfModel = (model: monaco.editor.ITextModel) =>
  model.uri.scheme === "texo" ? model.uri.path.replace(/^\//, "") : null;

function markersFor(issues: Issue[], path: string, model: monaco.editor.ITextModel): monaco.editor.IMarkerData[] {
  const markers: monaco.editor.IMarkerData[] = [];
  for (const i of issues) {
    if (i.file !== path || !i.line) continue;
    const line = Math.min(i.line, model.getLineCount());
    // A short span on the line (the cite key, the bad command), never the
    // whole wrapped paragraph; layout boxes get none and stay in the Problems panel.
    const span = markerSpan(i, model.getLineContent(line));
    if (!span) continue;
    markers.push({
      severity:
        i.severity === "error"
          ? monaco.MarkerSeverity.Error
          : i.severity === "warning"
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Info,
      message: i.message,
      startLineNumber: line,
      endLineNumber: line,
      startColumn: span.startColumn,
      endColumn: span.endColumn,
      source: "LaTeX",
    });
  }
  return markers;
}

/** Shows compile issues as squiggles in every open editor model. */
function applyMarkers(issues: Issue[]) {
  for (const model of monaco.editor.getModels()) {
    const path = pathOfModel(model);
    if (path) monaco.editor.setModelMarkers(model, MARKER_OWNER, markersFor(issues, path, model));
  }
}

export const useCompile = create<CompileStore>((set, get) => {
  const projectPath = () => useWorkspace.getState().project?.path ?? null;
  const openFile = () => useWorkspace.getState().active ?? null;

  return {
    compiling: false,
    queued: false,
    target: null,
    building: null,
    result: null,
    kept: {},
    earlier: null,
    finishedAt: null,
    output: [],
    toolchains: null,
    compiler: "auto",
    auto: loadAuto(),
    error: null,
    asked: false,

    init: async () => {
      get().reset();
      unlisten = await listen<OutputChunk>(COMPILE_OUTPUT_EVENT, (e) => {
        if (e.payload.project !== projectPath()) return;
        set((s) => {
          const output = s.output.concat(e.payload.lines);
          return { output: output.length > MAX_OUTPUT_LINES ? output.slice(-MAX_OUTPUT_LINES) : output };
        });
      });
      // Files opened after a compile get their markers too.
      modelListener = monaco.editor.onDidCreateModel((model) => {
        const path = pathOfModel(model);
        const issues = get().result?.issues;
        if (path && issues) monaco.editor.setModelMarkers(model, MARKER_OWNER, markersFor(issues, path, model));
      });
      onProjectChanged((path) => {
        // A saved chapter or root comment can change which document is which.
        void get().locate();
        if (!get().auto || (path && !COMPILE_INPUT.test(path))) return;
        changed.add(path);
        clearTimeout(autoTimer);
        autoTimer = setTimeout(() => {
          const files = new Set(useWorkspace.getState().files.map((f) => f.path));
          void get().compile(true, savedFile([...changed], openFile(), (p) => files.has(p)));
        }, AUTO_DELAY_MS);
      });
      // Another tab changes what Compile would build, and builds nothing.
      stopFollowing = useWorkspace.subscribe((s, prev) => {
        if (s.active !== prev.active || s.project !== prev.project) void get().locate();
      });
      void get().locate();
      try {
        const settings = await api.getSettings();
        set({ compiler: settings.compiler });
      } catch {
        // Keep the default.
      }
      await get().refreshToolchains();
      if (get().auto) void get().compile(true);
    },

    reset: () => {
      currentRun++;
      clearTimeout(autoTimer);
      unlisten?.();
      unlisten = null;
      modelListener?.dispose();
      modelListener = null;
      stopFollowing?.();
      stopFollowing = null;
      onProjectChanged(null);
      changed.clear();
      next = null;
      located++;
      forgetDocuments();
      applyMarkers([]);
      set({ compiling: false, queued: false, target: null, building: null, result: null, kept: {}, earlier: null, finishedAt: null, output: [], error: null, asked: false });
    },

    locate: async () => {
      const path = projectPath();
      const run = ++located;
      if (!path) return;
      const file = openFile();
      try {
        const target = await api.resolveDocument(path, file);
        if (run !== located) return;
        set({ target });
        if (file) noteDocument(file, target.partOf);
      } catch {
        // Compile asks again and reports what is wrong.
      }
    },

    showTarget: () => {
      const { target, kept } = get();
      if (!target?.document) return;
      const last = kept[target.document];
      if (last?.result.pdfPath) set({ ...last, earlier: null, error: null });
      else if (target.built) set({ result: null, finishedAt: null, output: [], error: null, earlier: { document: target.document, ...target.built } });
      applyMarkers(get().result?.issues ?? []);
    },

    pin: async (file) => {
      const path = projectPath();
      if (!path) return;
      try {
        await api.pinDocument(path, file);
      } catch (err) {
        toast(errorText(err), "error");
      }
      await get().locate();
    },

    compile: async (byItself = false, file = openFile()) => {
      const path = projectPath();
      if (!path) return;
      if (get().compiling) {
        // Compile again once the current run ends, with the newest files. A
        // save doesn't take the place of a document somebody asked for.
        if (!byItself || !next?.asked) next = { file, asked: !byItself };
        set({ queued: true, asked: get().asked || !byItself });
        return;
      }
      clearTimeout(autoTimer);
      changed.clear();
      next = null as typeof next;
      const run = ++currentRun;
      const { target } = get();
      const building = target && (target.pinned || file === openFile()) ? target.document : null;
      set({ compiling: true, queued: false, building, output: [], error: null, asked: !byItself });
      await useWorkspace.getState().saveAll();
      // Saving just now reported each file as changed, which armed the
      // auto-compile timer; this run already has those edits, so drop it
      // rather than queueing a second, identical compile.
      clearTimeout(autoTimer);
      changed.clear();
      let result: CompileResult | null = null;
      let error: string | null = null;
      try {
        result = await api.compileProject(path, file);
      } catch (err) {
        error = errorText(err);
      }
      // The workspace was reset or closed while this ran; its result is stale.
      if (run !== currentRun) return;
      const done = result && { result, finishedAt: Date.now(), output: get().output };
      const kept = done?.result.document ? { ...get().kept, [done.result.document]: done } : get().kept;
      set({ compiling: false, building: null, error, kept, ...(done ? { ...done, earlier: null } : {}) });
      if (result) applyMarkers(result.issues);
      const { project, files } = useWorkspace.getState();
      if (result?.savedPdf && project) {
        const saved = result.savedPdf;
        const isMain = result.document === project.mainDocument;
        const isNew = isMain ? project.outputPdf !== saved : !files.some((f) => f.path === saved);
        // The main document's shows up in the file tree with its badge.
        if (isMain && isNew) useWorkspace.setState({ project: { ...project, outputPdf: saved } });
        if (isNew) toast(`PDF saved in your project as “${saved}”. It updates after each successful compile.`, "info");
      }
      void get().locate();
      if (get().queued) void get().compile(!get().asked, next?.file);
    },

    abort: async () => {
      const path = projectPath();
      set({ queued: false });
      if (path) await api.abortCompile(path).catch(() => {});
    },

    setAuto: (auto) => {
      set({ auto });
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify({ auto }));
      } catch {
        // Remembered for this session only.
      }
    },

    setCompiler: async (compiler) => {
      try {
        const settings = await api.setCompiler(compiler);
        set({ compiler: settings.compiler });
        void get().compile();
      } catch (err) {
        set({ error: errorText(err) });
      }
    },

    setEngine: async (engine) => {
      const path = projectPath();
      if (!path) return;
      try {
        const project = await api.setEngine(path, engine);
        if (projectPath() !== path) return;
        useWorkspace.setState({ project });
        void get().compile();
      } catch (err) {
        set({ error: errorText(err) });
      }
    },

    trust: async () => {
      const path = projectPath();
      if (!path) return;
      try {
        await api.trustProject(path);
        toast("Project trusted. Its latexmkrc will run from now on.");
        void get().compile(false, get().result?.document);
      } catch (err) {
        set({ error: errorText(err) });
      }
    },

    refreshToolchains: async () => {
      try {
        set({ toolchains: await api.detectToolchains() });
      } catch (err) {
        set({ error: errorText(err) });
      }
    },
  };
});
