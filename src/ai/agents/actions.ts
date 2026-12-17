// Starting, retrying and applying agent runs from the UI, with the editor
// kept in step: unsaved buffers go with a run (and are saved before an
// apply), and applied files reload in their editor models.

import { agentsApi, type ApplyResult, type Decision, type RunLimits, type RunSummary, type StartRequest } from "../../lib/agentsApi";
import { toast } from "../../ui";
import { useCompile } from "../../workspace/compileStore";
import { getModel, useWorkspace } from "../../workspace/store";
import { dirtyBuffers } from "../chat/composerActions";
import { openPaperRun } from "../paper/openPaper";
import { useAiPanel } from "../panel/aiPanelStore";
import { useRunFocus } from "./focusStore";
import { useRuns } from "./runsStore";
import { useHistory } from "../../history/historyStore";

export const errorText = (e: unknown): string =>
  typeof e === "string" ? e : e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "Something went wrong. Try again.";

/** Starts a run with the editor's unsaved text and opens its tab. Returns the run id, or null when it couldn't start. */
export async function startRun(project: string, request: StartRequest): Promise<string | null> {
  try {
    return opened(await agentsApi.start(project, { dirtyBuffers: dirtyBuffers(), ...request }));
  } catch (e) {
    toast(errorText(e), "error");
    return null;
  }
}

/** "Let the fixer agent handle it": a fixer run on the open project. */
export function startFixerRun(): Promise<string | null> {
  const project = useWorkspace.getState().project?.path;
  if (!project) return Promise.resolve(null);
  return startRun(project, { kind: "fixer", profileId: "fixer", prompt: "", options: { title: "Fix compile errors" } });
}

/** Shows a run that just started (again), and opens its tab. */
function opened(run: RunSummary): string {
  useRuns.getState().noteRun(run);
  useAiPanel.getState().noteRun(run);
  // A paper has a page of its own.
  if (run.kind === "paper") openPaperRun(run.project, run.id);
  else useRunFocus.getState().focus(run.id);
  return run.id;
}

/** Starts a finished run's request again from the beginning, with its attached files. */
export async function retryRun(project: string, runId: string): Promise<string | null> {
  try {
    const { run, lost } = await agentsApi.retry(project, runId, dirtyBuffers());
    if (lost > 0) toast(`Started again without ${lost === 1 ? "1 attached file that is" : `${lost} attached files that are`} gone.`, "info");
    return opened(run);
  } catch (e) {
    toast(errorText(e), "error");
    return null;
  }
}

/** Goes on with a run that stopped early. Throws when it can't, so the dialog can say why. */
export async function continueRun(project: string, runId: string, limits: RunLimits): Promise<string> {
  const run = await agentsApi.continue(project, runId, dirtyBuffers(), limits);
  // The steps so far stay; the new ones join them.
  return opened(run);
}

/**
 * Applies decisions: saves unsaved edits of those files first (the merge
 * compares with the disk), then reloads what changed in the editor and
 * recompiles when auto-compile is on.
 */
export async function applyDecisions(project: string, runId: string, decisions: Decision[]): Promise<ApplyResult> {
  const ws = useWorkspace.getState();
  const accepted = decisions.filter((d) => d.accept).map((d) => d.file);
  await Promise.all(accepted.filter((f) => ws.status[f]?.dirty && getModel(f)).map((f) => ws.save(f)));
  const result = await agentsApi.apply(project, runId, decisions);
  useRuns.getState().noteRun(result.run);
  // The accepted changes are a new version in History.
  void useHistory.getState().refreshStatus();
  const changed = [...result.written, ...result.deleted];
  if (changed.length > 0) {
    await useWorkspace.getState().reloadFromDisk(changed);
    const source = changed.find((f) => /\.(tex|ltx|bib|sty|cls|bst|png|jpe?g|pdf|eps|svg|tikz|csv|dat)$/i.test(f));
    if (useCompile.getState().auto && source) void useCompile.getState().compile(false, source);
  }
  return result;
}
