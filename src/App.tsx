import { lazy, Suspense, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { samePath } from "./ai/agents/runsStore";
import { forgetWantedTask } from "./ai/panel/openTask";
import { useRunWatcher } from "./ai/panel/runWatcher";
import { mayClose } from "./closing/closeGuard";
import { Dashboard } from "./components/Dashboard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GlobalDialogs } from "./components/GlobalDialogs";
import { OpenFlowDialogs } from "./components/OpenFlowDialogs";
import { Toaster } from "./components/Toaster";
import type { ProjectSummary } from "./lib/api";
import { useApp } from "./store";
import { useUi } from "./ui";

// The workspace pulls in Monaco (several MB); load it only when a project opens.
const Workspace = lazy(() => import("./workspace/Workspace").then((m) => ({ default: m.Workspace })));

/**
 * The project on screen. Opening another one from inside a project closes the
 * first, so that asks first too (unsaved files, tasks at work).
 */
function useShownProject(): ProjectSummary | null {
  const asked = useApp((s) => s.openProject);
  const [shown, setShown] = useState(asked);
  const switching = !!asked && !!shown && !samePath(asked.path, shown.path);
  useEffect(() => {
    if (!switching) {
      setShown(asked);
      return;
    }
    void mayClose(shown.path).then((yes) => {
      if (yes) setShown(asked);
      else {
        forgetWantedTask();
        useApp.setState({ openProject: shown });
      }
    });
    // `shown` changes only here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  return switching ? shown : asked;
}

export default function App() {
  const load = useApp((s) => s.load);
  const project = useShownProject();
  useRunWatcher(project?.path ?? null);

  useEffect(() => {
    void load();
  }, [load]);

  // The workspace sets a more specific title while a project is open.
  useEffect(() => {
    if (!project) void getCurrentWindow().setTitle("Texo").catch(() => {});
  }, [project]);

  return (
    <>
      {project ? (
        <ErrorBoundary key="project" part="This project's window" other={{ label: "Back to your projects", run: () => useApp.setState({ openProject: null }) }}>
          <Suspense fallback={<div className="flex h-full items-center justify-center text-muted">Opening project…</div>}>
            <Workspace project={project} />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="list" part="The projects list">
          <Dashboard />
        </ErrorBoundary>
      )}
      <ErrorBoundary part="This dialog" as="dialog" other={{ label: "Close", run: () => useUi.getState().openDialog(null) }}>
        <GlobalDialogs />
      </ErrorBoundary>
      <ErrorBoundary part="This dialog" as="dialog" other={{ label: "Close", run: () => useApp.getState().closeOpenPrompt() }}>
        <OpenFlowDialogs />
      </ErrorBoundary>
      <Toaster />
    </>
  );
}
