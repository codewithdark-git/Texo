// Opens a task's tab from outside its project's workspace: a clicked
// notification, or a toast about another project's task.
import { useApp } from "../../store";
import { toast } from "../../ui";
import { samePath } from "../agents/runsStore";
import { useAiTabs } from "../tabs/aiTabsStore";
import { openRunTab } from "./aiPanelStore";

/** A task to open once its project is. */
let wanted: { project: string; runId: string } | null = null;

export function openTask(project: string, runId: string) {
  const { openProject, projects, open } = useApp.getState();
  const here = !!openProject && samePath(openProject.path, project);
  // The project's tabs come back first; a tab opened before that would be dropped.
  if (here && useAiTabs.getState().projectKey !== null) {
    openRunTab(runId);
    return;
  }
  wanted = { project, runId };
  if (here) return;
  const found = projects.find((p) => samePath(p.path, project));
  if (found) open(found);
  else {
    wanted = null;
    toast("That task's project isn't in your list any more.", "info");
  }
}

/** The workspace's tabs are back: opens the task that was waiting for them. */
export function openWantedTask(project: string) {
  const task = wanted;
  wanted = null;
  if (task && samePath(task.project, project)) openRunTab(task.runId);
}

/** The user stayed in the other project after all. */
export function forgetWantedTask() {
  wanted = null;
}
