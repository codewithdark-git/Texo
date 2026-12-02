// Watches the open project's background tasks, whatever is on screen: one that
// finishes while you can see neither the list nor its tab is counted on the
// activity bar, and a toast offers to open it.
import { useEffect } from "react";
import { agentsApi } from "../../lib/agentsApi";
import { toast } from "../../ui";
import { finishText, openRunTab, useAiPanel } from "./aiPanelStore";

const plain = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const samePath = (a: string, b: string) => plain(a) === plain(b);

/** Mounted once, by the workspace. */
export function useRunWatcher(project: string) {
  useEffect(() => {
    let live = true;
    const panel = useAiPanel.getState;
    // Seed what is already known, so only later finishes count.
    agentsApi.list(project).then(
      (runs) => live && runs.forEach((r) => panel().noteRun(r)),
      () => {},
    );
    const off = agentsApi.onRunUpdated((run) => {
      if (!live || !samePath(run.project, project)) return;
      if (panel().noteRun(run))
        toast(finishText(run), run.status === "failed" || run.status === "interrupted" ? "error" : "info", { label: "Open", run: () => openRunTab(run.id) });
    });
    return () => {
      live = false;
      void off.then((f) => f()).catch(() => {});
    };
  }, [project]);
}
