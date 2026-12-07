// Opening a project while another one shows closes the first, so that asks
// first too. Notifications can ask for yet another project while the question
// is open: the one answer then goes for the last one asked for.
import { samePath } from "../ai/agents/runsStore";
import { forgetWantedTask, openWantedTask } from "../ai/panel/openTask";
import type { ProjectSummary } from "../lib/api";
import { useApp } from "../store";
import { mayClose } from "./closeGuard";

let asking = false;

/** Asks whether `shown` may close for `asked`, and shows what it comes to. The app's open project always ends up as the one on screen. */
export async function switchProject(shown: ProjectSummary, asked: ProjectSummary, show: (project: ProjectSummary) => void): Promise<void> {
  // The question already open is about the same project: its answer is for this request as well.
  if (asking) return;
  asking = true;
  try {
    const yes = await mayClose(shown.path);
    const now = useApp.getState().openProject;
    // Back on the projects list in the meantime.
    if (!now) return;
    const elsewhere = !samePath(now.path, shown.path);
    if (yes) {
      const next = elsewhere ? now : asked;
      show(next);
      if (next !== now) useApp.setState({ openProject: next });
    } else if (elsewhere) {
      forgetWantedTask();
      useApp.setState({ openProject: shown });
    } else openWantedTask(shown.path);
  } finally {
    asking = false;
  }
}
