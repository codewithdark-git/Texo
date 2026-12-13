import { lazy, Suspense, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { samePath } from "./ai/agents/runsStore";
import { useRunWatcher } from "./ai/panel/runWatcher";
import { switchProject } from "./closing/switchProject";
import { Dashboard } from "./components/Dashboard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GlobalDialogs } from "./components/GlobalDialogs";
import { OpenFlowDialogs } from "./components/OpenFlowDialogs";
import { Toaster } from "./components/Toaster";
import { PlainWindowBar } from "./components/WindowBar";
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
    // At once, so what is shown is never behind what the store says is open.
    void switchProject(shown, asked, (next) => flushSync(() => setShown(next)));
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
        <ErrorBoundary key="project" part="This project's window" as="window" other={{ label: "Back to your projects", run: () => useApp.setState({ openProject: null }) }}>
          <Suspense
            fallback={
              <div className="flex h-full flex-col">
                <PlainWindowBar />
                <div className="flex flex-1 items-center justify-center text-muted">Opening project…</div>
              </div>
            }
          >
            <Workspace project={project} />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="list" part="The projects list" as="window">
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
