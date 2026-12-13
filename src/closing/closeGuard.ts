// What happens between asking to close (the window, or the project) and
// closing: everything is saved first, and unsaved files or tasks still at work
// are asked about. One question at a time: asking to close again while one is
// open changes nothing. Each step waits only so long for the backend, so the
// window can always be closed.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { samePath, useRuns } from "../ai/agents/runsStore";
import { isActive, type RunSummary } from "../lib/agentsApi";
import { errorText } from "../lib/api";
import { taskApi } from "../lib/taskApi";

/** Closing the window ends every project's tasks; closing a project ends none by itself, and a file's tab has none. */
export type CloseScope = "app" | "project" | "tab";

export interface Unsaved {
  path: string;
  reason: string;
}

export type CloseView =
  | { kind: "unsaved"; scope: CloseScope; files: Unsaved[] }
  | { kind: "tasks"; scope: CloseScope; tasks: RunSummary[] }
  | { kind: "busy"; text: string };

/** "stay" keeps everything open; "letRun" closes the project only. */
export type CloseChoice = "stay" | "retry" | "discard" | "stop" | "letRun";

interface Closing {
  view: CloseView | null;
  choose: (choice: CloseChoice) => void;
}

const nothing = () => {};
export const useClosing = create<Closing>(() => ({ view: null, choose: nothing }));

export const SAVE_MS = 10_000;
export const ASK_TASKS_MS = 3000;
/** A little more than the backend gives stopped tasks to save. */
export const STOP_MS = 7000;
/** A step that takes longer than this is shown. */
const SHOW_BUSY_MS = 400;

interface Saver {
  /** Saves every open file within `patience` ms; resolves with those it couldn't, and for the window also with text kept from other projects. */
  save: (patience: number, scope: CloseScope) => Promise<Unsaved[]>;
  /** The project closes without what couldn't be saved. */
  discard: () => void;
}
let saver: Saver | null = null;

/** The workspace says how to save, once. It stays valid: after a crash in the workspace its files still have to be saved. */
export function saveWith(how: Saver) {
  saver = how;
}

/** `promise`, or null when it fails or takes longer than `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([promise, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function showBusy<T>(text: string, work: Promise<T>): Promise<T> {
  const timer = setTimeout(() => useClosing.setState({ view: { kind: "busy", text } }), SHOW_BUSY_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
  }
}

function ask(view: CloseView): Promise<CloseChoice> {
  return new Promise((resolve) =>
    useClosing.setState({
      view,
      choose: (choice) => {
        useClosing.setState({ view: null, choose: nothing });
        resolve(choice);
      },
    }),
  );
}

type Save = (patience: number) => Promise<Unsaved[]>;

async function trySaving(save: Save): Promise<Unsaved[]> {
  try {
    // The saver keeps to its time; this is for one that doesn't.
    return (await within(save(SAVE_MS), SAVE_MS + 1000)) ?? [{ path: "Your open files", reason: "Saving them takes too long." }];
  } catch (err) {
    return [{ path: "Your open files", reason: errorText(err) }];
  }
}

const saveAll =
  (scope: CloseScope): Save =>
  async (patience) =>
    (await saver?.save(patience, scope)) ?? [];

/** Saves; asks about what can't be saved (`known`: what a first try couldn't). False: stay. "discard": close without it. */
async function settleFiles(scope: CloseScope, save = saveAll(scope), known?: Unsaved[]): Promise<boolean | "discard"> {
  for (let files = known; ; files = undefined) {
    files ??= await showBusy("Saving your files…", trySaving(save));
    if (files.length === 0) return true;
    const choice = await ask({ kind: "unsaved", scope, files });
    if (choice === "stay") return false;
    if (choice === "discard") return "discard";
  }
}

/** The tasks closing is about: of every project, or of one. */
async function tasksAtWork(project: string | null): Promise<RunSummary[]> {
  // Without an answer, what the window has heard itself is the best there is.
  const all = (await within(taskApi.active(), ASK_TASKS_MS)) ?? Object.values(useRuns.getState().runs).filter((r) => isActive(r.status));
  return project === null ? all : all.filter((r) => samePath(r.project, project));
}

let closing = false;

/**
 * Asks whatever has to be asked. False: don't close (also when a question is
 * already open). `project` is the project being closed, or null for the window.
 */
export async function mayClose(project: string | null): Promise<boolean> {
  if (closing) return false;
  closing = true;
  const scope: CloseScope = project === null ? "app" : "project";
  try {
    let saved = await settleFiles(scope);
    if (!saved) return false;
    const tasks = await showBusy("Checking for tasks…", tasksAtWork(project));
    if (tasks.length > 0) {
      const choice = await ask({ kind: "tasks", scope, tasks });
      if (choice !== "stop" && choice !== "letRun") return false;
      if (choice === "stop") await showBusy("Stopping the tasks…", within(taskApi.stopAll(project), STOP_MS));
    }
    // Files may have changed while the tasks were looked up or asked about.
    if (saved === true) saved = await settleFiles(scope);
    if (!saved) return false;
    if (saved === "discard" && scope === "project") saver?.discard();
    return true;
  } finally {
    closing = false;
    useClosing.setState({ view: null, choose: nothing });
  }
}

/**
 * Asks about a file that couldn't be saved before its tab closes. False: the
 * tab stays (also when another question is open). `save` tries again.
 */
export async function mayCloseTab(unsaved: Unsaved[], save: Save): Promise<boolean> {
  if (closing) return false;
  closing = true;
  try {
    return (await settleFiles("tab", save, unsaved)) !== false;
  } finally {
    closing = false;
    useClosing.setState({ view: null, choose: nothing });
  }
}

/** Asks before the window closes, whatever it shows. Called once, at the start, outside React, so a crash there can't take it away. */
export function guardWindowClose() {
  const win = getCurrentWindow();
  void win
    .onCloseRequested(async (event) => {
      event.preventDefault();
      void taskApi.closeSeen().catch(nothing);
      if (await mayClose(null)) await win.destroy();
    })
    .catch(nothing);
}
