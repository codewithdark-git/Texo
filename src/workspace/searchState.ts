// What Search is looking for and what it would put there, kept outside the
// panel so switching views keeps it, and the replacing itself.
import { create } from "zustand";
import { api, type FileEntry } from "../lib/api";
import { isHiddenPath } from "../lib/hiddenFiles";
import { historyApi } from "../lib/historyApi";
import { count, matchCount } from "./replaceCore";
import { planReplace, runReplace, undoReplace, type Changed, type FilePlan, type ReplaceReport } from "./replaceFiles";
import type { SearchOptions } from "./searchCore";
import { createFinder, searchProject, type Found } from "./searchRunner";
import { getModel, useWorkspace } from "./store";

const TEXT_FILE = /\.(tex|ltx|sty|cls|bib|md|markdown|txt|bbx|cbx)$/i;
const MAX_SIZE = 2 * 1024 * 1024;
/** How long keeping a version first may take. */
const VERSION_MS = 5000;

/** How the last replacing went, until the next one. */
export interface LastReplace {
  project: string;
  text: string;
  /** Files left as they were, and why. */
  skipped: ReplaceReport["skipped"];
  /** What Undo puts back; empty after an undo. */
  changed: Changed[];
}

/** What was found, for which search: it may be older than what the box says. */
export interface Shown {
  found: Found;
  query: string;
  options: SearchOptions;
}

interface SearchState {
  query: string;
  options: SearchOptions;
  /** The replace box is open. */
  replacing: boolean;
  replacement: string;
  /** Files are being changed. */
  working: boolean;
  last: LastReplace | null;
  /** Changes when the search should run again. */
  rerun: number;
}

export const useSearchState = create<SearchState>(() => ({
  query: "",
  options: { caseSensitive: false, wholeWord: false, regex: false },
  replacing: false,
  replacement: "",
  working: false,
  last: null,
  rerun: 0,
}));

export const searchAgain = () => useSearchState.setState((s) => ({ rerun: s.rerun + 1 }));
export const showReplace = () => useSearchState.setState({ replacing: true });

/** Text files of the project that aren't hidden or huge. */
export function searchable(f: FileEntry): boolean {
  return !f.isDir && TEXT_FILE.test(f.path) && f.size <= MAX_SIZE && !isHiddenPath(f.path);
}

/** A file's current text: the editor's copy if it's open, else the disk's. */
export async function textOf(project: string, path: string): Promise<string | null> {
  const model = getModel(path);
  if (model) return model.getValue();
  try {
    const content = await api.readFile(project, path);
    return content.kind === "text" ? content.content : null;
  } catch {
    return null;
  }
}

const openProject = () => useWorkspace.getState().project?.path ?? null;

/** "Replaced 3 matches in 2 files." */
export function replacedText(report: ReplaceReport): string {
  if (report.changed.length === 0) return "Nothing was replaced.";
  return `Replaced ${matchCount(report.matches)} in ${count(report.changed.length, "file")}.`;
}

export function putBackText(report: ReplaceReport): string {
  if (report.changed.length === 0) return "Nothing was put back.";
  return `Put back ${count(report.changed.length, "file")}.`;
}

async function work(job: (project: string, live: () => boolean) => Promise<LastReplace | null>) {
  const project = openProject();
  if (!project || useSearchState.getState().working) return;
  useSearchState.setState({ working: true });
  try {
    const last = await job(project, () => openProject() === project);
    if (last && openProject() === project) useSearchState.setState({ last });
  } finally {
    useSearchState.setState({ working: false });
    searchAgain();
  }
}

const replaceText = () => useWorkspace.getState().replaceText;

/** Changes what the plan says. `version`: keep the project as it is in History first. */
export function applyPlan(plan: FilePlan[], version: boolean): Promise<void> {
  return work(async (project, live) => {
    if (version) {
      // History keeps what is on disk, so the open files are saved first.
      await useWorkspace.getState().saveAll();
      await Promise.race([historyApi.snapshot(project, "manual").catch(() => null), new Promise((r) => setTimeout(r, VERSION_MS))]);
    }
    const report = await runReplace(plan, replaceText(), live);
    return { project, text: replacedText(report), skipped: report.skipped, changed: report.changed };
  });
}

export function undoLast(): Promise<void> {
  return work(async (project, live) => {
    const { last } = useSearchState.getState();
    if (!last || last.project !== project) return null;
    const report = await undoReplace(last.changed, replaceText(), live);
    return { project, text: putBackText(report), skipped: report.skipped, changed: [] };
  });
}

/**
 * The plan for every match. The list stops at a limit, so when it reached it
 * the files are searched again without one. Rejects with plain words when the
 * pattern takes too long.
 */
export async function planAll({ found, query, options }: Shown, replacement: string): Promise<FilePlan[]> {
  let all: Found | null = found;
  const project = openProject();
  if (found.capped && project) {
    const finder = createFinder(query, options);
    try {
      const paths = useWorkspace.getState().files.filter(searchable).map((f) => f.path);
      all = await searchProject(paths, (p) => textOf(project, p), finder, () => openProject() === project, Infinity);
    } finally {
      finder.stop();
    }
  }
  return all ? planReplace(all.files, all.texts, replacement, options.regex) : [];
}
