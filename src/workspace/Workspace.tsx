import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openWantedPaper } from "../ai/paper/openPaper";
import { openWantedTask } from "../ai/panel/openTask";
import { mayClose, saveWith } from "../closing/closeGuard";
import { PromptDialog } from "../components/Dialog";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Glyph } from "../components/icons";
import { SHOW_PDF_EVENT, type ProjectSummary } from "../lib/api";
import { useApp } from "../store";
import { toast } from "../ui";
import { commandForKey, registerCommands, runCommand } from "../commands/registry";
import { useCompile } from "./compileStore";
import { baseName } from "./paths";
import { FixDialog } from "../ai/FixDialog";
import { useFix } from "../ai/fixStore";
import { AgentDialogs } from "../ai/agents/AgentsTab";
import { useAgentDialog } from "../ai/agents/dialogStore";
import { listenChatEvents } from "../ai/chat/chatStore";
import { AiTabView, aiTabLabel, useAiTabsSync } from "../ai/tabs/AiTabView";
import { runIdOf, useAiTabs } from "../ai/tabs/aiTabsStore";
import { useRuns } from "../ai/agents/runsStore";
import { attachPaths, CHAT_DROP_ATTR } from "../ai/chat/composerActions";
import { modalOpen } from "../ai/composer/composerLogic";
import { routeDrop } from "../ai/pathDrop";
import { useHistory } from "../history/historyStore";
import { ActivityBar } from "./ActivityBar";
import { BottomPanel } from "./BottomPanel";
import { Breadcrumbs } from "./Breadcrumbs";
import { toggleTasks, VIEW_TITLES, workspaceCommands } from "./commands";
import { EditorPane } from "./EditorPane";
import {
  ACTIVITY_BAR_WIDTH,
  CHAT_DEFAULT,
  CHAT_MAX,
  CHAT_MIN,
  EDITOR_MIN,
  fitColumns,
  fitPanel,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
  PDF_MIN,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SPLIT_DEFAULT,
  useLayout,
  type View,
} from "./layoutStore";
import { Palette } from "./Palette";
import { usePalette } from "./paletteStore";
import { showReplace } from "./searchState";
import { Fold, holdSliding } from "./Fold";
import { Splitter } from "./Splitter";
import { StatusBar } from "./StatusBar";
import { useWorkspace } from "./store";
import { TabBar } from "./TabBar";
import { TitleBar } from "./TitleBar";
import { ChatSideBar } from "./views/ChatSideBar";
import { CompileAnnouncer } from "./views/compileNotices";
import { useCompileOutcome } from "./views/compileState";
import { ExplorerView } from "./views/ExplorerView";
import { ExtensionsView } from "./views/ExtensionsView";
import { HistoryView } from "./views/HistoryView";
import { PapersView } from "./views/PapersView";
import { PdfGroup } from "./views/PdfGroup";
import { SearchView } from "./views/SearchView";
import { useTaskCounts } from "./views/taskList";
import { TasksView } from "./views/TasksView";
import { IconButton } from "./views/ViewHeader";

// Everything is saved before the project or the window closes (see closeGuard.ts).
saveWith({ save: (patience, scope) => useWorkspace.getState().saveBeforeClose(patience, scope === "app"), discard: () => useWorkspace.getState().discardUnsaved() });

/** The window's size, kept up to date. */
function useWindowSize(): { width: number; height: number } {
  const [width, height] = useSyncExternalStore(
    (changed) => {
      const resized = () => {
        // The parts keep up with the window's edge instead of sliding after it.
        holdSliding(true);
        changed();
        holdSliding(false);
      };
      window.addEventListener("resize", resized);
      return () => window.removeEventListener("resize", resized);
    },
    () => `${window.innerWidth} ${window.innerHeight}`,
  )
    .split(" ")
    .map(Number);
  return { width, height };
}

/** Puts the keyboard in a view, on what it is for rather than on its title row's buttons. */
function focusInView(view: View) {
  requestAnimationFrame(() => {
    const root = document.querySelector(`[data-view="${view}"]`);
    const first = ['[role="treeitem"][tabindex="0"]', "input", "li button", "button:not([disabled])"];
    const target = first.map((what) => root?.querySelector<HTMLElement>(what)).find(Boolean);
    target?.focus();
  });
}

export function Workspace({ project }: { project: ProjectSummary }) {
  const ws = useWorkspace();
  const layout = useLayout();
  const size = useWindowSize();
  const columns = fitColumns(size.width, layout);
  const palette = usePalette((s) => s.open);
  const tasks = useTaskCounts(project.path);
  // Goes up when Search is asked for, so its box takes focus even when it already shows.
  const [searchFocus, setSearchFocus] = useState(0);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [newFile, setNewFile] = useState(false);
  // True once the project's files are open, so its other tabs can come back.
  const [ready, setReady] = useState(false);
  const aiTab = useAiTabs((s) => s.active);

  // A view is built when it is first shown and kept from then on (scroll, search results, folds).
  const visited = useRef(new Set<View>());
  if (columns.sidebar > 0) visited.current.add(layout.view);
  // The same for the panel and the chat.
  const panelBuilt = useRef(false);
  if (layout.panelOpen) panelBuilt.current = true;
  const chatBuilt = useRef(false);
  if (columns.chat > 0) chatBuilt.current = true;

  const close = async () => {
    // Unsaved files and tasks at work are asked about first.
    if (!(await mayClose(project.path))) return;
    useCompile.getState().reset();
    // A backend that doesn't answer must not keep the project open.
    await Promise.race([useWorkspace.getState().teardown(), new Promise((r) => setTimeout(r, 5000))]);
    void useApp.getState().refresh().catch(() => {});
    useApp.getState().open(null);
  };

  useEffect(() => {
    let live = true;
    setReady(false);
    useLayout.getState().resetCompileStreak();
    void useWorkspace
      .getState()
      .init(project)
      .then(() => {
        if (live) setReady(true);
        return useCompile.getState().init();
      });
    return () => {
      live = false;
      useCompile.getState().reset();
      void useWorkspace.getState().teardown();
    };
  }, [project.path]);

  // Chat, Settings, Papers and background tasks open as editor tabs; they come back per project.
  useAiTabsSync(project.id, project.path, ready);
  // Chat answers are heard whatever shows.
  useEffect(() => listenChatEvents(), []);
  useCompileOutcome();
  // A task asked for from outside (a notification) opens once the tabs are back.
  useEffect(() => {
    if (ready) openWantedTask(project.path);
    if (ready) openWantedPaper();
  }, [ready, project.path]);

  // History status for the status bar and the History view; new versions
  // appear after saves (30 s idle), compiles and AI runs, so check now and then.
  useEffect(() => {
    useHistory.getState().setProject(project.path);
    const timer = setInterval(() => void useHistory.getState().refreshStatus(), 30_000);
    const offCompile = useCompile.subscribe((s, prev) => {
      if (s.finishedAt !== prev.finishedAt) void useHistory.getState().refreshStatus();
    });
    return () => {
      clearInterval(timer);
      offCompile();
      useHistory.getState().setProject(null);
    };
  }, [project.path]);

  // Showing the PDF needs its side of the window.
  useEffect(() => {
    const show = () => {
      const { layout, setLayout } = useLayout.getState();
      setLayout(layout === "code" ? "split" : layout);
    };
    window.addEventListener(SHOW_PDF_EVENT, show);
    return () => window.removeEventListener(SHOW_PDF_EVENT, show);
  }, []);

  // Window title: the tab in front (a file, Chat, Settings or a task) and the project.
  const active = ws.active;
  const projectName = ws.project?.name ?? project.name;
  const aiRunId = aiTab ? runIdOf(aiTab) : null;
  const aiRun = useRuns((s) => (aiRunId ? s.runs[aiRunId] : undefined));
  const front = aiTab ? aiTabLabel(aiTab, aiRun) : active ? baseName(active) : null;
  useEffect(() => {
    const title = front ? `${front} — ${projectName} — Texo` : `${projectName} — Texo`;
    void getCurrentWindow().setTitle(title).catch(() => {});
  }, [front, projectName]);

  // What the menus, the palette and the keyboard can do while a project is open.
  useEffect(
    () =>
      registerCommands(
        workspaceCommands({
          closeProject: close,
          newFile: () => setNewFile(true),
          focusView: (view) => (view === "search" ? setSearchFocus((n) => n + 1) : focusInView(view)),
          replaceInFiles: () => {
            showReplace();
            setSearchFocus((n) => n + 1);
          },
        }),
      ),
    // `close` reads only stores and the project's folder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.path],
  );
  useEffect(() => () => usePalette.getState().close(), []);

  // The commands' keys. The editors keep the ones they use themselves (Ctrl+F,
  // Ctrl+B for bold, …); the rest get here from them and from everywhere else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = commandForKey(e);
      // GlobalDialogs listens for these two, on the projects list as well.
      if (!command || command.id === "app.settings" || command.id === "app.shortcuts") return;
      // Behind a dialog nothing runs, but the webview must not print or reload instead.
      e.preventDefault();
      if (modalOpen()) return;
      e.stopPropagation();
      runCommand(command.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Dropping files from File Explorer copies them into the folder under the pointer.
  useEffect(() => {
    const folderAt = (x: number, y: number): string | null => {
      const ratio = window.devicePixelRatio || 1;
      const el = document.elementFromPoint(x / ratio, y / ratio);
      const target = el?.closest<HTMLElement>("[data-drop-dir]");
      return target ? (target.dataset.dropDir ?? "") : null;
    };
    const pending = getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload;
      // Files dropped on the chat composer are attached to the message instead.
      const overChat = (x: number, y: number) => {
        const ratio = window.devicePixelRatio || 1;
        return !!document.elementFromPoint(x / ratio, y / ratio)?.closest(`[${CHAT_DROP_ATTR}]`);
      };
      if (p.type === "drop" && overChat(p.position.x, p.position.y)) {
        setDropTarget(null);
        attachPaths(p.paths);
        return;
      }
      // A dialog that takes attachments gets them; other dialogs take nothing (FE-2).
      if (p.type === "drop") {
        const ratio = window.devicePixelRatio || 1;
        const route = routeDrop(document.elementFromPoint(p.position.x / ratio, p.position.y / ratio));
        if (route) {
          setDropTarget(null);
          if (route === "blocked") toast("Close this window first to add files to the project.", "info");
          else route(p.paths);
          return;
        }
      }
      if (p.type === "over") setDropTarget(folderAt(p.position.x, p.position.y));
      else if (p.type === "leave") setDropTarget(null);
      else if (p.type === "drop") {
        setDropTarget(null);
        const dest = folderAt(p.position.x, p.position.y) ?? "";
        void useWorkspace.getState().importFiles(dest, p.paths);
      }
    });
    return () => void pending.then((off) => off());
  }, []);

  const set = useLayout.getState;
  const rest = columns.editor + columns.pdf;
  const height = fitPanel(size.height, layout.panelHeight);
  const views: Partial<Record<View, ReactNode>> = {
    explorer: <ExplorerView project={project.path} dropTarget={dropTarget} />,
    search: <SearchView focusToken={searchFocus} />,
    history: <HistoryView />,
    papers: <PapersView project={project.path} />,
    tasks: <TasksView project={project.path} />,
    extensions: <ExtensionsView project={project.path} />,
  };

  return (
    <div className="flex h-full flex-col">
      {palette && (
        <ErrorBoundary part="The command palette" as="dialog" other={{ label: "Close", run: () => usePalette.getState().close() }}>
          <Palette />
        </ErrorBoundary>
      )}
      <ErrorBoundary part="This dialog" as="dialog" other={{ label: "Close", run: () => useFix.getState().close() }}>
        <FixDialog />
      </ErrorBoundary>
      <ErrorBoundary part="This dialog" as="dialog" other={{ label: "Close", run: () => useAgentDialog.getState().open(null) }}>
        <AgentDialogs project={project.path} />
      </ErrorBoundary>
      {newFile && (
        <PromptDialog
          title="New file"
          label="In the project root (use / to put it in a folder)"
          initial="untitled.tex"
          confirmLabel="Create"
          onClose={() => setNewFile(false)}
          onSubmit={(name) => {
            setNewFile(false);
            void useWorkspace.getState().createFile("", name);
          }}
        />
      )}
      <ErrorBoundary part="The title bar" as="bar">
        <TitleBar name={projectName} onBack={() => void close()} sidebar={columns.sidebar > 0} panel={layout.panelOpen} chat={columns.chat > 0 || (aiTab === "chat" && columns.editor > 0)} />
      </ErrorBoundary>

      {ws.error && (
        <div role="alert" className="texo-slide-in-up mx-[var(--gap)] mb-[var(--gap)] flex shrink-0 items-center gap-2 rounded-lg bg-raised py-1.5 pr-2 pl-3 text-sm">
          <Glyph name="error" className="text-danger" />
          <span className="flex-1">{ws.error}</span>
          <IconButton label="Dismiss" icon="close" onClick={() => ws.setError(null)} />
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <ErrorBoundary part="The activity bar" as="bar">
          <ActivityBar shown={aiTab === "agents" && columns.editor > 0 ? "tasks" : columns.sidebar > 0 ? layout.view : null} onView={(view) => (view === "tasks" ? toggleTasks() : layout.clickView(view))} tasks={tasks.running + tasks.needsYou + tasks.unseen} />
        </ErrorBoundary>

        <Fold axis="width" size={columns.sidebar}>
          {[...visited.current].map((view) => (
            <div key={view} data-view={view} className={view === layout.view ? "texo-fade-in h-full" : "hidden"}>
              <ErrorBoundary part={VIEW_TITLES[view]}>{views[view]}</ErrorBoundary>
            </div>
          ))}
        </Fold>

        <div className={`relative flex min-w-0 flex-1 flex-col ${columns.chat > 0 ? "" : "pr-[var(--gap)]"}`}>
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <main aria-label="Editor" style={{ width: columns.editor }} className={columns.editor > 0 ? `texo-part flex min-h-0 min-w-0 shrink-0 flex-col ${columns.pdf > 0 ? "pr-[var(--gap)]" : ""}` : "hidden"}>
              <div className="texo-sheet relative flex min-h-0 flex-1 flex-col overflow-hidden">
              <ErrorBoundary part="The tab bar" as="bar">
                <TabBar />
              </ErrorBoundary>
              {/* The editor stays mounted (cursor, scroll, undo) while another tab takes its place, and in "PDF only". */}
              <div className={aiTab ? "hidden" : "contents"}>
                <ErrorBoundary part="The editor">
                  <Breadcrumbs />
                  <EditorPane />
                </ErrorBoundary>
              </div>
              {aiTab && (
                <ErrorBoundary key={aiTab} part="This tab">
                  <AiTabView project={project.path} tab={aiTab} />
                </ErrorBoundary>
              )}
              </div>
            </main>
            {columns.pdf > 0 && (
              <div className="texo-sheet texo-fade-in relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <ErrorBoundary part="The PDF">
                  <PdfGroup project={project.path} onClose={columns.editor > 0 ? () => runCommand("view.editorOnly") : undefined} />
                </ErrorBoundary>
              </div>
            )}
            {columns.editor > 0 && columns.pdf > 0 && (
              <Splitter
                label="Editor width"
                orientation="vertical"
                value={columns.editor}
                min={EDITOR_MIN}
                max={rest - PDF_MIN}
                onResize={(px, done) => set().setSplit(px / rest, done)}
                onReset={() => set().setSplit(SPLIT_DEFAULT)}
                style={{ left: `calc(${columns.editor}px - var(--gap) / 2)` }}
              />
            )}
          </div>
          {panelBuilt.current && (
            <Fold axis="height" size={layout.panelOpen ? height : 0}>
              <Splitter
                label="Panel height"
                orientation="horizontal"
                value={height}
                min={PANEL_MIN}
                max={fitPanel(size.height, PANEL_MAX)}
                after
                onResize={(px, done) => set().setPanelHeight(px, done)}
                onReset={() => set().setPanelHeight(PANEL_DEFAULT)}
                style={{ top: 2 }}
              />
              <div className="h-full pt-[max(var(--gap),1px)]">
                <ErrorBoundary part="The panel">
                  <BottomPanel project={project.path} tab={layout.panelTab} onTab={layout.openPanel} onClose={() => runCommand("view.togglePanel")} />
                </ErrorBoundary>
              </div>
            </Fold>
          )}
        </div>

        {chatBuilt.current && (
          <Fold axis="width" size={columns.chat}>
            <ErrorBoundary part="The chat">
              <ChatSideBar project={project.path} />
            </ErrorBoundary>
          </Fold>
        )}

        {columns.sidebar > 0 && (
          <Splitter
            label="Side bar width"
            orientation="vertical"
            value={columns.sidebar}
            min={SIDEBAR_MIN}
            max={SIDEBAR_MAX}
            onResize={(px, done) => set().setSidebarWidth(px, done)}
            onReset={() => set().setSidebarWidth(SIDEBAR_DEFAULT)}
            style={{ left: ACTIVITY_BAR_WIDTH + columns.sidebar }}
          />
        )}
        {columns.chat > 0 && (
          <Splitter
            label="Chat width"
            orientation="vertical"
            value={columns.chat}
            min={CHAT_MIN}
            max={CHAT_MAX}
            after
            onResize={(px, done) => set().setChatWidth(px, done)}
            onReset={() => set().setChatWidth(CHAT_DEFAULT)}
            style={{ left: size.width - columns.chat }}
          />
        )}
      </div>

      <CompileAnnouncer />
      <ErrorBoundary part="The status bar" as="bar">
        <StatusBar project={project.path} />
      </ErrorBoundary>
    </div>
  );
}
