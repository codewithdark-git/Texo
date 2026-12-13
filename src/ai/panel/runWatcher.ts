// Watches background tasks, whatever is on screen. One of the open project
// that finishes while you can see neither the list nor its tab is counted on
// the activity bar. The news goes to a toast, or to a Windows notification
// while Texo isn't the window in front.
import { useEffect } from "react";
import { agentsApi, type RunStatus, type RunSummary } from "../../lib/agentsApi";
import { taskApi, type TaskState } from "../../lib/taskApi";
import { getTaskNotify } from "../../lib/taskNotify";
import { useApp } from "../../store";
import { toast } from "../../ui";
import { samePath } from "../agents/runsStore";
import { finishText, justFinished, useAiPanel } from "./aiPanelStore";
import { openTask } from "./openTask";

/** A task that applies its own changes says "to review" for a moment first. */
export const SETTLE_MS = 800;

/** What a notification says of a task that stopped working. */
export function taskState(status: RunStatus): TaskState {
  if (status === "awaiting_input") return "needsYou";
  if (status === "awaiting_review") return "review";
  return status === "failed" || status === "interrupted" ? "failed" : "finished";
}

interface NewsDeps {
  /** The open project's folder. */
  project: () => string | null;
  inFront: () => boolean;
}

/** Hears every task update from the start of Texo, so it knows which ones just finished. */
export function taskNews({ project, inFront }: NewsDeps): (run: RunSummary) => void {
  const latest = new Map<string, RunSummary>();

  const tell = async (id: string, show: boolean) => {
    const run = latest.get(id);
    // Started again, or stopped, in the meantime.
    if (!run || !justFinished("running", run.status)) return;
    if (!inFront() && getTaskNotify() && (await taskApi.notify(run, taskState(run.status)).catch(() => false))) return;
    if (!show) return;
    const kind = taskState(run.status) === "failed" ? "error" : "info";
    // The toast can outlive the project it came up in.
    const action = { label: "Open", run: () => openTask(run.project, run.id) };
    const open = project();
    if (open && samePath(run.project, open)) toast(finishText(run), kind, action);
    else {
      const name = useApp.getState().projects.find((p) => samePath(p.path, run.project))?.name;
      toast(name ? `${finishText(run)} (${name})` : finishText(run), kind, action);
    }
  };

  return (run) => {
    const before = latest.get(run.id)?.status;
    latest.set(run.id, run);
    const open = project();
    // Of the open project, only what you can't see already is worth a toast.
    const show = open && samePath(run.project, open) ? useAiPanel.getState().noteRun(run) : true;
    if (justFinished(before, run.status)) setTimeout(() => void tell(run.id, show), SETTLE_MS);
  };
}

/** Mounted once, by the app. `project` is the open project's folder, or null on the projects list. */
export function useRunWatcher(project: string | null) {
  useEffect(() => {
    if (!project) return;
    let live = true;
    // Seed what is already known, so only later finishes count.
    agentsApi.list(project).then(
      (runs) => live && runs.forEach((r) => useAiPanel.getState().noteRun(r)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [project]);

  useEffect(() => {
    const note = taskNews({ project: () => useApp.getState().openProject?.path ?? null, inFront: () => document.hasFocus() });
    const offs = [agentsApi.onRunUpdated(note), taskApi.onNotificationClicked((t) => openTask(t.project, t.runId))];
    return () => offs.forEach((off) => void off.then((f) => f()).catch(() => {}));
  }, []);
}
