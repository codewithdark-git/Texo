import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  api,
  errorText,
  FS_CHANGED_EVENT,
  SHOW_PDF_EVENT,
  type FileEntry,
  type FsChanged,
  type ProjectSummary,
  type Symbols,
} from "../lib/api";
import { mayCloseTab, type Unsaved } from "../closing/closeGuard";
import { completionSource } from "../editor/completions";
import { languageFor, monaco } from "../editor/monaco";
import { baseName, isWithin, joinPath, parentDir, rebase } from "./paths";
import { toast, trashName } from "../ui";
import { getEditorPrefs } from "../lib/editorPrefs";
import { replaceFile } from "../lib/taskApi";
import { applyEdits, minimalEdit, type ReplaceOutcome, type TextEdit } from "./replaceCore";
import { setTextMacros } from "../visual/view/macroText";

const AUTOSAVE_MS = 800;

export type EditorMode = "code" | "visual";

/** Files that Visual mode can show: LaTeX and Markdown. */
export function visualSupported(path: string): boolean {
  return /\.(tex|ltx|md|markdown)$/i.test(path);
}

/** The mode a file opens in: what the user last chose for it, else the default for its kind. */
export function modeFor(path: string, modes: Record<string, EditorMode> = useWorkspace.getState().modes): EditorMode {
  const chosen = modes[path];
  if (chosen) return chosen;
  if (/\.(md|markdown)$/i.test(path)) return getEditorPrefs().defaultMdMode;
  if (/\.(tex|ltx)$/i.test(path)) return getEditorPrefs().defaultTexMode;
  return "code";
}

export type FileView =
  | { kind: "loading" }
  | { kind: "text" }
  | { kind: "image"; dataUrl: string; size: number }
  | { kind: "tooLarge"; size: number }
  | { kind: "binary"; size: number }
  | { kind: "error"; message: string };

export interface FileStatus {
  dirty: boolean;
  /** Changed on disk while there were unsaved edits here. */
  conflict: boolean;
}

interface WorkspaceStore {
  project: ProjectSummary | null;
  files: FileEntry[];
  tabs: string[];
  active: string | null;
  views: Record<string, FileView>;
  status: Record<string, FileStatus>;
  expanded: Record<string, boolean>;
  saving: number;
  error: string | null;
  cursor: { line: number; column: number } | null;
  /** Code or Visual, per file the user has switched. */
  modes: Record<string, EditorMode>;

  init: (project: ProjectSummary) => Promise<void>;
  teardown: () => Promise<void>;
  refreshFiles: () => Promise<void>;
  openFile: (path: string) => Promise<void>;
  /** Saves a file and closes its tab. What can't be saved is asked about first, so the tab may stay. */
  closeTab: (path: string) => Promise<void>;
  save: (path: string) => Promise<void>;
  saveAll: () => Promise<void>;
  /**
   * Saves everything before closing; resolves, within `patience` ms, with the
   * files that still aren't saved. `everyProject`: the window closes, so text
   * kept from projects that closed by themselves counts too.
   */
  saveBeforeClose: (patience?: number, everyProject?: boolean) => Promise<Unsaved[]>;
  /** The user gave up what couldn't be saved: the project closes without it. */
  discardUnsaved: () => void;
  /** Changes a file if it still holds `expected`: an open one in its editor, another one on disk. */
  replaceText: (path: string, expected: string, edits: TextEdit[]) => Promise<ReplaceOutcome>;
  resolveConflict: (path: string, keep: "mine" | "disk") => Promise<void>;
  createFile: (dir: string, name: string) => Promise<void>;
  createFolder: (dir: string, name: string) => Promise<void>;
  renamePath: (from: string, to: string) => Promise<void>;
  deletePath: (path: string) => Promise<void>;
  setMainDocument: (path: string) => Promise<void>;
  importFiles: (dest: string, sources: string[]) => Promise<void>;
  toggleDir: (path: string) => void;
  expandTo: (path: string) => void;
  collapseAll: () => void;
  setCursor: (cursor: { line: number; column: number } | null) => void;
  setError: (error: string | null) => void;
  setMode: (path: string, mode: EditorMode) => void;
  /** Re-reads files changed outside the editor (e.g. an applied agent changeset), as the file watcher does. */
  reloadFromDisk: (paths: string[]) => Promise<void>;
}

// Monaco models and save bookkeeping live outside React state.
const models = new Map<string, monaco.editor.ITextModel>();
const savedVersion = new Map<string, number>();
const lastWritten = new Map<string, string>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** The project whose unsaved text is given up when it closes. */
let discarding: string | null = null;
/** The close now under way. Whoever else wants the project closed waits for it. */
let closingNow: Promise<void> | null = null;
/**
 * Goes up when a project's files are let go. An answer from the backend that
 * was asked for before that must not be used: file names repeat across
 * projects, so it would end up in another project's file.
 */
let session = 0;
/** Says whether the files open now are still open, whenever it is asked. */
function thisSession(): () => boolean {
  const mine = session;
  return () => mine === session;
}
/** Why a file's last save failed. */
const saveErrors = new Map<string, string>();
/**
 * Text that couldn't be saved when its project closed without anyone being
 * asked (a part of the window crashed), per project folder. It comes back when
 * the project opens again.
 */
const leftover = new Map<string, Map<string, { text: string; conflict: boolean }>>();
/** How the message about a failed save starts. */
const notSaved = (path: string) => `${path} couldn't be saved.`;
let unlisten: UnlistenFn | null = null;
let symbolsTimer: ReturnType<typeof setTimeout> | undefined;
let filesTimer: ReturnType<typeof setTimeout> | undefined;

// Open tabs, the active file, and cursors are remembered per project, so
// reopening a project picks up where you left off.
interface SavedSession {
  tabs: string[];
  active: string | null;
  cursors: Record<string, { line: number; column: number }>;
  /** Added in v1.0; older sessions don't have it. */
  modes?: Record<string, EditorMode>;
}

const sessionKey = (projectId: string) => `texo.session.${projectId}`;
let savedCursors: SavedSession["cursors"] = {};
let sessionTimer: ReturnType<typeof setTimeout> | undefined;
/** True once the open project has restored its tabs; until then nothing is saved. */
let sessionReady = false;
let initToken = 0;

function loadSession(projectId: string): SavedSession | null {
  try {
    const raw = localStorage.getItem(sessionKey(projectId));
    return raw ? (JSON.parse(raw) as SavedSession) : null;
  } catch {
    return null;
  }
}

/** Where the cursor was in `path` last time, if the editor hasn't shown it yet this session. */
export function savedCursor(path: string) {
  return savedCursors[path];
}

/** Called after a file is saved or the project's files change (compile on save). */
let afterChange: ((path: string) => void) | null = null;

export function onProjectChanged(fn: ((path: string) => void) | null) {
  afterChange = fn;
}

export function getModel(path: string): monaco.editor.ITextModel | undefined {
  return models.get(path);
}

const disposeListeners = new Set<(path: string) => void>();

/** Runs `fn` whenever a file's model goes away (tab closed, file renamed or deleted, project closed). */
export function onModelDispose(fn: (path: string) => void): () => void {
  disposeListeners.add(fn);
  return () => void disposeListeners.delete(fn);
}

const openListeners = new Set<(path: string) => void>();

/** Runs `fn` whenever a file is asked to show in the editor (so an AI tab in front makes way). */
export function onOpenFile(fn: (path: string) => void): () => void {
  openListeners.add(fn);
  return () => void openListeners.delete(fn);
}

/** What a saved session stores: tabs, the active tab, cursors, and modes of open files. */
function sessionSnapshot(state: { tabs: string[]; active: string | null; modes: Record<string, EditorMode> }): SavedSession {
  const { tabs, active, modes } = state;
  const cursors = Object.fromEntries(Object.entries(savedCursors).filter(([p]) => tabs.includes(p)));
  return { tabs, active, cursors, modes: Object.fromEntries(Object.entries(modes).filter(([p]) => tabs.includes(p))) };
}

const uriFor = (path: string) => monaco.Uri.from({ scheme: "texo", path: `/${path}` });
const isSymbolSource = (path: string) => /\.(tex|bib|sty|cls)$/i.test(path);

function omit<T>(record: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => !drop(k)));
}

export const useWorkspace = create<WorkspaceStore>((set, get) => {
  const projectPath = () => get().project?.path ?? "";

  const fail = (err: unknown) => set({ error: errorText(err) });

  /** Saves and releases the open project (shared by init and teardown, which can both ask at once). */
  function closeProject(): Promise<void> {
    closingNow ??= releaseProject().finally(() => (closingNow = null));
    return closingNow;
  }

  async function releaseProject() {
    const { project } = get();
    if (project) {
      clearTimeout(sessionTimer);
      // Only a fully opened project has a session worth saving.
      if (sessionReady) saveSession();
      sessionReady = false;
      if (discarding !== project.path) {
        await get().saveAll();
        const unsaved = [...models].filter(([p]) => isDirty(p));
        if (unsaved.length) {
          const kept = unsaved.map(([p, m]) => [p, { text: m.getValue(), conflict: !!get().status[p]?.conflict }] as const);
          leftover.set(project.path, new Map([...(leftover.get(project.path) ?? []), ...kept]));
        }
      }
    }
    discarding = null;
    // Let go of the files before waiting again, so nothing typed now can get lost.
    session++;
    for (const path of [...models.keys()]) disposeModel(path);
    if (!project) return;
    unlisten?.();
    unlisten = null;
    completionSource.symbols = { labels: [], citations: [], commands: [] };
    setTextMacros([]);
    completionSource.files = [];
    set({ project: null, files: [], tabs: [], active: null, views: {}, status: {}, cursor: null, modes: {} });
    await api.unwatchProject().catch(() => {});
  }

  function saveSession() {
    const { project } = get();
    if (!project) return;
    try {
      localStorage.setItem(sessionKey(project.id), JSON.stringify(sessionSnapshot(get())));
    } catch {
      // Not worth bothering the user about.
    }
  }

  function scheduleSession() {
    if (!sessionReady) return;
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(saveSession, 500);
  }

  function setStatus(path: string, patch: Partial<FileStatus>) {
    set((s) => ({
      status: { ...s.status, [path]: { ...(s.status[path] ?? { dirty: false, conflict: false }), ...patch } },
    }));
  }

  function isDirty(path: string): boolean {
    const model = models.get(path);
    return !!model && model.getAlternativeVersionId() !== savedVersion.get(path);
  }

  function scheduleSave(path: string) {
    clearTimeout(saveTimers.get(path));
    saveTimers.set(
      path,
      setTimeout(() => void get().save(path), AUTOSAVE_MS),
    );
  }

  function createModel(path: string, text: string, dirty = false) {
    const model = monaco.editor.createModel(text, languageFor(path), uriFor(path));
    // A file with no line breaks yet (a new file) gets LF, not the platform's
    // CRLF: it's what LaTeX tools and Git expect, and Visual mode starts from it.
    if (!text.includes("\n")) model.setEOL(monaco.editor.EndOfLineSequence.LF);
    models.set(path, model);
    savedVersion.set(path, dirty ? -1 : model.getAlternativeVersionId());
    model.onDidChangeContent(() => {
      const dirtyNow = isDirty(path);
      setStatus(path, { dirty: dirtyNow });
      if (dirtyNow && !get().status[path]?.conflict) scheduleSave(path);
    });
    setStatus(path, { dirty, conflict: false });
    if (dirty) scheduleSave(path);
    return model;
  }

  function disposeModel(path: string) {
    clearTimeout(saveTimers.get(path));
    saveTimers.delete(path);
    models.get(path)?.dispose();
    models.delete(path);
    savedVersion.delete(path);
    lastWritten.delete(path);
    saveErrors.delete(path);
    disposeListeners.forEach((fn) => fn(path));
  }

  function editModel(model: monaco.editor.ITextModel, edits: TextEdit[]) {
    const ops = edits.map(({ start, end, text }) => {
      const from = model.getPositionAt(start);
      const to = model.getPositionAt(end);
      return { range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text };
    });
    model.pushEditOperations([], ops, () => null);
  }

  /** Replaces only the part that differs, so Visual mode and decorations stay put and an unchanged file makes no edit at all. */
  function setModelText(model: monaco.editor.ITextModel, text: string) {
    const edit = minimalEdit(model.getValue(), text);
    if (edit) editModel(model, [edit]);
  }

  /** Replaces the editor text with the disk version, keeping undo history. */
  function applyDiskVersion(path: string, text: string) {
    const model = models.get(path);
    if (!model) return;
    setModelText(model, text);
    savedVersion.set(path, model.getAlternativeVersionId());
    // The editor now shows the disk text, not our last write: a later change
    // back to that write must still reload (DS-1).
    lastWritten.delete(path);
    setStatus(path, { dirty: false, conflict: false });
  }

  function scheduleSymbols() {
    clearTimeout(symbolsTimer);
    symbolsTimer = setTimeout(async () => {
      const path = projectPath();
      if (!path) return;
      const here = thisSession();
      try {
        const symbols: Symbols = await api.projectSymbols(path);
        if (!here()) return;
        completionSource.symbols = symbols;
        setTextMacros(symbols.textMacros ?? []);
      } catch {
        // Completions just stay as they were.
      }
    }, 400);
  }

  /** Brings back text that couldn't be saved when this project last closed by itself. */
  async function restoreLeftover(project: string) {
    const kept = leftover.get(project);
    if (!kept) return;
    const here = thisSession();
    for (const [path, { text, conflict }] of [...kept]) {
      await get().openFile(path);
      // Closed again already: the rest waits for the next time.
      if (!here()) return;
      kept.delete(path);
      if (kept.size === 0) leftover.delete(project);
      const model = models.get(path);
      if (model) setModelText(model, text);
      else {
        // The file is gone from the disk: what was typed is all there is.
        createModel(path, text, true);
        set((s) => ({ views: { ...s.views, [path]: { kind: "text" } } }));
      }
      if (conflict && isDirty(path)) {
        clearTimeout(saveTimers.get(path));
        setStatus(path, { conflict: true });
      }
    }
  }

  /** Saves the open files `which` picks, within `patience` ms; resolves with those that still aren't saved, and why. */
  async function saveUntil(patience = 10_000, which: (path: string) => boolean = () => true): Promise<Unsaved[]> {
    const until = Date.now() + patience;
    const unsaved = () => [...models.keys()].filter((p) => which(p) && isDirty(p));
    for (const path of unsaved()) saveErrors.delete(path);
    // Again for what was typed while the first save ran.
    for (let round = 0; round < 3; round++) {
      const todo = unsaved().filter((p) => !get().status[p]?.conflict && !saveErrors.has(p));
      if (todo.length === 0) break;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<true>((r) => (timer = setTimeout(() => r(true), until - Date.now())));
      const tooLate = await Promise.race([Promise.all(todo.map((p) => get().save(p))), late]);
      clearTimeout(timer);
      if (tooLate === true) break;
    }
    return unsaved().map((path) => ({
      path,
      reason: get().status[path]?.conflict ? "It changed on disk while you had unsaved edits here." : (saveErrors.get(path) ?? "Saving it takes too long."),
    }));
  }

  function dropTabs(remove: (path: string) => boolean) {
    for (const path of [...models.keys()]) if (remove(path)) disposeModel(path);
    set((s) => {
      const tabs = s.tabs.filter((t) => !remove(t));
      let active = s.active;
      if (active && remove(active)) {
        const i = s.tabs.indexOf(active);
        active = tabs[Math.min(i, tabs.length - 1)] ?? null;
      }
      return {
        tabs,
        active,
        views: omit(s.views, remove),
        status: omit(s.status, remove),
      };
    });
  }

  /**
   * `force`: the caller knows these files were just rewritten (a history
   * restore, an applied changeset), so reload them even when the new text
   * equals what the editor last saved (DS-1).
   */
  async function onDiskChange(paths: string[], force = false) {
    clearTimeout(filesTimer);
    filesTimer = setTimeout(() => void get().refreshFiles().catch(fail), 150);
    if (paths.some(isSymbolSource)) scheduleSymbols();

    const project = projectPath();
    for (const path of paths) {
      const model = models.get(path);
      if (!model) continue;
      let disk: string;
      try {
        const content = await api.readFile(project, path);
        if (content.kind !== "text") continue;
        disk = content.content;
      } catch {
        continue; // Deleted; refreshFiles closes the tab if it's clean.
      }
      // Closed meanwhile, or another project's file has the name now.
      if (models.get(path) !== model) continue;
      if (force) lastWritten.delete(path);
      if (disk === model.getValue() || (!force && disk === lastWritten.get(path))) continue;
      if (isDirty(path)) {
        clearTimeout(saveTimers.get(path));
        setStatus(path, { conflict: true });
      } else {
        applyDiskVersion(path, disk);
      }
    }
  }

  return {
    project: null,
    files: [],
    tabs: [],
    active: null,
    views: {},
    status: {},
    expanded: {},
    saving: 0,
    error: null,
    cursor: null,
    modes: {},

    init: async (project) => {
      // A newer init (or a teardown) makes this one stale: stop as soon as we notice.
      const token = ++initToken;
      const stale = () => token !== initToken;
      // Read the saved session before anything can overwrite it.
      const session = loadSession(project.id);
      await closeProject();
      if (stale()) return;
      set({
        project,
        files: [],
        tabs: [],
        active: null,
        views: {},
        status: {},
        expanded: {},
        error: null,
        modes: session?.modes && typeof session.modes === "object" ? session.modes : {},
      });
      try {
        await get().refreshFiles();
        if (stale()) return;
        const off = await listen<FsChanged>(FS_CHANGED_EVENT, (e) => {
          if (e.payload.project === get().project?.path) void onDiskChange(e.payload.paths);
        });
        if (stale()) return off();
        unlisten = off;
        await api.watchProject(project.path);
      } catch (err) {
        fail(err);
      }
      if (stale()) return;
      scheduleSymbols();
      const exists = (p: string) => get().files.some((f) => f.path === p && !f.isDir);
      savedCursors = session?.cursors ?? {};
      const reopen = (session?.tabs ?? []).filter((p) => exists(p) && p !== project.outputPdf);
      const main = project.mainDocument;
      if (reopen.length === 0 && main && exists(main)) reopen.push(main);
      for (const path of reopen) {
        get().expandTo(path);
        await get().openFile(path);
        if (stale()) return;
      }
      const active = session?.active;
      if (active && reopen.includes(active)) await get().openFile(active);
      if (stale()) return;
      await restoreLeftover(project.path);
      if (!stale()) sessionReady = true;
    },

    teardown: async () => {
      initToken++; // cancels an init that's still opening files
      await closeProject();
    },

    refreshFiles: async () => {
      const path = projectPath();
      if (!path) return;
      const here = thisSession();
      const files = await api.listProjectFiles(path);
      if (!here()) return;
      const present = new Set(files.map((f) => f.path));
      completionSource.files = files.filter((f) => !f.isDir).map((f) => f.path);
      set({ files });
      // Close tabs for files deleted outside Texo, unless they have unsaved edits.
      dropTabs((p) => !present.has(p) && !isDirty(p));
    },

    openFile: async (path) => {
      const project = projectPath();
      if (!project) return;
      // The saved PDF opens in the preview rather than as an editor tab.
      if (path === get().project?.outputPdf) {
        window.dispatchEvent(new Event(SHOW_PDF_EVENT));
        return;
      }
      set((s) => ({ tabs: s.tabs.includes(path) ? s.tabs : [...s.tabs, path], active: path }));
      openListeners.forEach((fn) => fn(path));
      const existing = get().views[path];
      if (existing && existing.kind !== "error") return;
      set((s) => ({ views: { ...s.views, [path]: { kind: "loading" } } }));
      const here = thisSession();
      try {
        const content = await api.readFile(project, path);
        if (!here()) return;
        if (content.kind === "text") {
          if (!models.has(path)) createModel(path, content.content);
          set((s) => ({ views: { ...s.views, [path]: { kind: "text" } } }));
        } else {
          set((s) => ({ views: { ...s.views, [path]: content } }));
        }
      } catch (err) {
        if (!here()) return;
        set((s) => ({ views: { ...s.views, [path]: { kind: "error", message: errorText(err) } } }));
      }
    },

    closeTab: async (path) => {
      const here = thisSession();
      const save = (patience?: number) => saveUntil(patience, (p) => p === path);
      if (isDirty(path)) {
        const unsaved = await save();
        if (!here()) return;
        if (unsaved.length && !(await mayCloseTab(unsaved, save))) return;
        if (!here()) return;
        // Given up, so a message about it would only confuse.
        if (get().error?.startsWith(notSaved(path))) set({ error: null });
      }
      dropTabs((p) => p === path);
    },

    save: async (path) => {
      clearTimeout(saveTimers.get(path));
      const model = models.get(path);
      if (!model || !isDirty(path)) return;
      const version = model.getAlternativeVersionId();
      const text = model.getValue();
      set((s) => ({ saving: s.saving + 1 }));
      try {
        lastWritten.set(path, text);
        await api.writeFile(projectPath(), path, text);
        // Its tab or project closed meanwhile: what has the name now isn't what was saved.
        if (models.get(path) !== model) return;
        savedVersion.set(path, version);
        // The message about it, if still up, isn't true any more.
        if (get().error?.startsWith(notSaved(path))) set({ error: null });
        saveErrors.delete(path);
        setStatus(path, { dirty: isDirty(path), conflict: false });
        if (isSymbolSource(path)) scheduleSymbols();
        afterChange?.(path);
      } catch (err) {
        if (models.get(path) !== model) return;
        saveErrors.set(path, errorText(err));
        set({ error: `${notSaved(path)} ${errorText(err)}` });
      } finally {
        set((s) => ({ saving: s.saving - 1 }));
      }
    },

    saveAll: async () => {
      const dirty = [...models.keys()].filter((p) => isDirty(p) && !get().status[p]?.conflict);
      await Promise.all(dirty.map((p) => get().save(p)));
    },

    saveBeforeClose: async (patience, everyProject = false) => {
      const unsaved = await saveUntil(patience);
      if (everyProject)
        for (const [project, files] of leftover)
          for (const path of files.keys()) unsaved.push({ path, reason: `Kept from “${baseName(project.replace(/\\/g, "/"))}” when it stopped working. Open that project to get it back.` });
      return unsaved;
    },

    discardUnsaved: () => {
      if (!get().project) return;
      discarding = projectPath();
      // Nothing may be written any more on the way out.
      for (const path of models.keys()) if (isDirty(path)) clearTimeout(saveTimers.get(path));
    },

    replaceText: async (path, expected, edits) => {
      const model = models.get(path);
      if (model) {
        if (get().status[path]?.conflict) return { kind: "skipped", why: "conflict" };
        if (model.getValue() !== expected) return { kind: "skipped", why: "changed" };
        // One step for Ctrl+Z; saving follows as for typed text.
        model.pushStackElement();
        editModel(model, edits);
        model.pushStackElement();
        return { kind: "done", after: model.getValue() };
      }
      const after = applyEdits(expected, edits);
      try {
        const done = await replaceFile(projectPath(), path, expected, after);
        if (done !== "written") return { kind: "skipped", why: done };
      } catch (err) {
        return { kind: "failed", message: errorText(err) };
      }
      if (isSymbolSource(path)) scheduleSymbols();
      afterChange?.(path);
      return { kind: "done", after };
    },

    resolveConflict: async (path, keep) => {
      if (keep === "mine") {
        setStatus(path, { conflict: false });
        await get().save(path);
        return;
      }
      const model = models.get(path);
      const here = thisSession();
      try {
        const content = await api.readFile(projectPath(), path);
        if (content.kind === "text" && models.get(path) === model) applyDiskVersion(path, content.content);
      } catch (err) {
        if (here()) fail(err);
      }
    },

    createFile: async (dir, name) => {
      const path = joinPath(dir, name);
      const here = thisSession();
      try {
        await api.createFile(projectPath(), path);
        await get().refreshFiles();
        if (!here()) return;
        get().expandTo(path);
        await get().openFile(path);
      } catch (err) {
        if (here()) fail(err);
      }
    },

    createFolder: async (dir, name) => {
      const path = joinPath(dir, name);
      const here = thisSession();
      try {
        await api.createFolder(projectPath(), path);
        await get().refreshFiles();
        if (here()) get().expandTo(joinPath(path, "x"));
      } catch (err) {
        if (here()) fail(err);
      }
    },

    renamePath: async (from, to) => {
      if (from === to) return;
      const affected = [...models.keys()].filter((p) => isWithin(p, from));
      const project = projectPath();
      const here = thisSession();
      try {
        await Promise.all(affected.map((p) => get().save(p)));
        await api.renamePath(project, from, to);
        if (!here()) return;
        // Monaco models can't change their URI, so recreate them at the new path.
        for (const old of affected) {
          const text = models.get(old)?.getValue();
          if (text === undefined) continue; // Its tab closed meanwhile.
          const dirty = isDirty(old);
          disposeModel(old);
          createModel(rebase(old, from, to), text, dirty);
        }
        const move = (p: string) => (isWithin(p, from) ? rebase(p, from, to) : p);
        const moveKeys = <T,>(r: Record<string, T>) =>
          Object.fromEntries(Object.entries(r).map(([k, v]) => [move(k), v]));
        set((s) => ({
          tabs: s.tabs.map(move),
          active: s.active && move(s.active),
          views: moveKeys(s.views),
          status: moveKeys(s.status),
          expanded: moveKeys(s.expanded),
          modes: moveKeys(s.modes),
        }));
        const main = get().project?.mainDocument;
        if (main && isWithin(main, from)) {
          const changed = await api.setMainDocument(project, rebase(main, from, to));
          if (!here()) return;
          set({ project: changed });
        }
        await get().refreshFiles();
        if (!here()) return;
        get().expandTo(to);
        afterChange?.(to);
      } catch (err) {
        if (!here()) return;
        fail(err);
        await get().refreshFiles().catch(() => {});
      }
    },

    deletePath: async (path) => {
      const inside = [...models.keys()].filter((p) => isWithin(p, path));
      const here = thisSession();
      // An autosave now would put the file back.
      for (const p of inside) clearTimeout(saveTimers.get(p));
      try {
        await api.deletePath(projectPath(), path);
        toast(`Moved “${baseName(path)}” to the ${trashName}`);
        if (!here()) return;
        dropTabs((p) => isWithin(p, path));
        await get().refreshFiles();
        if (here()) afterChange?.(path);
      } catch (err) {
        if (!here()) return;
        fail(err);
        // It is still there, with what was typed in it.
        for (const p of inside) if (isDirty(p) && !get().status[p]?.conflict) scheduleSave(p);
      }
    },

    setMainDocument: async (path) => {
      const here = thisSession();
      try {
        const project = await api.setMainDocument(projectPath(), path);
        if (!here()) return;
        set({ project });
        toast(`“${baseName(path)}” is now the main document`);
        afterChange?.(path);
      } catch (err) {
        if (here()) fail(err);
      }
    },

    importFiles: async (dest, sources) => {
      if (sources.length === 0) return;
      const here = thisSession();
      try {
        const added = await api.importFiles(projectPath(), dest, sources);
        await get().refreshFiles();
        if (!here()) return;
        if (dest) get().expandTo(joinPath(dest, "x"));
        if (added.some(isSymbolSource)) scheduleSymbols();
        if (added.length) toast(added.length === 1 ? `Added “${baseName(added[0])}”` : `Added ${added.length} files`);
        added.forEach((p) => afterChange?.(p));
      } catch (err) {
        if (here()) fail(err);
      }
    },

    toggleDir: (path) => set((s) => ({ expanded: { ...s.expanded, [path]: !s.expanded[path] } })),

    expandTo: (path) =>
      set((s) => {
        const expanded = { ...s.expanded };
        for (let dir = parentDir(path); dir; dir = parentDir(dir)) expanded[dir] = true;
        return { expanded };
      }),

    collapseAll: () => set({ expanded: {} }),
    setCursor: (cursor) => {
      set({ cursor });
      const active = get().active;
      if (cursor && active) savedCursors[active] = cursor;
      scheduleSession();
    },
    setError: (error) => set({ error }),
    setMode: (path, mode) => {
      set((s) => ({ modes: { ...s.modes, [path]: mode } }));
      scheduleSession();
    },
    reloadFromDisk: (paths) => onDiskChange(paths, true),
  };
});

// Remember tabs whenever they change.
useWorkspace.subscribe((state, prev) => {
  if (
    sessionReady &&
    state.project &&
    (state.tabs !== prev.tabs || state.active !== prev.active || state.modes !== prev.modes)
  ) {
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => {
      const current = useWorkspace.getState();
      if (!current.project) return;
      try {
        localStorage.setItem(sessionKey(current.project.id), JSON.stringify(sessionSnapshot(current)));
      } catch {
        // Not worth bothering the user about.
      }
    }, 500);
  }
});
