// The project's background tasks as the side bar, the activity bar and the
// status bar show them: which section each belongs to, its one line of text,
// and how many work or wait on you.
import { useEffect } from "react";
import { listenRunEvents, plainSummary, runsForProject, useRuns } from "../../ai/agents/runsStore";
import { countsText, currentPhase, liveTail, needsUser, phaseCaption } from "../../ai/agents/progress/progressModel";
import { useAiPanel } from "../../ai/panel/aiPanelStore";
import { isActive, runProgress, runStatusText, type RunSummary } from "../../lib/agentsApi";

export interface TaskSections {
  needsYou: RunSummary[];
  running: RunSummary[];
  finished: RunSummary[];
}

/** Each task in one section, in the order given (newest first). */
export function taskSections(runs: RunSummary[]): TaskSections {
  const out: TaskSections = { needsYou: [], running: [], finished: [] };
  for (const r of runs) (needsUser(r) ? out.needsYou : isActive(r.status) ? out.running : out.finished).push(r);
  return out;
}

/** What a task does now, what it waits for, or how it came out. */
export function taskLine(run: RunSummary, stream?: string): string {
  if (run.status === "failed" && run.error) return run.error;
  if (run.status !== "running") {
    const counts = run.status === "done" ? countsText(runProgress(run).counts) : "";
    return counts || runStatusText(run);
  }
  const { activity, phases } = runProgress(run);
  const phase = currentPhase(phases);
  const said = liveTail(stream, 1)[0];
  return activity?.label ?? (said && plainSummary(said)) ?? (phase && phaseCaption(phase)) ?? run.lastStep ?? runStatusText(run);
}

/** "45 s", "18 min", "2 h": how long a task has worked, at a glance. */
export function shortElapsed(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

/** The project's tasks, newest first, kept live from the agent events while the caller is mounted. */
export function useProjectTasks(project: string): RunSummary[] {
  const runs = useRuns((s) => s.runs);
  useEffect(() => listenRunEvents(), []);
  useEffect(() => {
    if (useRuns.getState().project !== project) void useRuns.getState().load(project);
  }, [project]);
  return runsForProject(runs, project);
}

export interface TaskCounts {
  running: number;
  needsYou: number;
  /** Finished while you weren't looking (see aiPanelStore). */
  unseen: number;
}

export function taskCounts(runs: RunSummary[], unseen: readonly string[]): TaskCounts {
  const { running, needsYou, finished } = taskSections(runs);
  return { running: running.length, needsYou: needsYou.length, unseen: finished.filter((r) => unseen.includes(r.id)).length };
}

/** How many of the project's tasks work now, wait on you, or finished unseen. */
export function useTaskCounts(project: string): TaskCounts {
  const unseen = useAiPanel((s) => s.unseen);
  return taskCounts(useProjectTasks(project), unseen);
}
