import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PromptDialog } from "../components/Dialog";
import { Codicon } from "../components/icons";
import { SHOW_PDF_EVENT, type ProjectSummary } from "../lib/api";
import { useApp } from "../store";
import { toast } from "../ui";
import { commandForKey, registerCommands, runCommand } from "../commands/registry";
import { useCompile } from "./compileStore";
import { baseName } from "./paths";
import { FixDialog } from "../ai/FixDialog";
import { useRunWatcher } from "../ai/panel/runWatcher";
import { AgentDialogs } from "../ai/agents/AgentsTab";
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
import { workspaceCommands } from "./commands";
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
import { Splitter } from "./Splitter";
import { StatusBar } from "./StatusBar";
import { useWorkspace } from "./store";
import { TabBar } from "./TabBar";
import { TitleBar } from "./TitleBar";
import { ChatSideBar } from "./views/ChatSideBar";
import { useCompileOutcome } from "./views/compileState";
import { ExplorerView } from "./views/ExplorerView";
import { HistoryView } from "./views/HistoryView";
import { PapersView } from "./views/PapersView";
import { PdfGroup } from "./views/PdfGroup";
import { SearchView } from "./views/SearchView";
import { useTaskCounts } from "./views/taskList";
import { TasksView } from "./views/TasksView";
import { IconButton } from "./views/ViewHeader";

/** The window's size, kept up to date. */
function useWindowSize(): { width: number; height: number } {
  const [width, height] = useSyncExternalStore(
    (changed) => {
      window.addEventListener("resize", changed);
      return () => window.removeEventListener("resize", changed);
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
    useCompile.getState().reset();
    await useWorkspace.getState().teardown();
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
  useRunWatcher(project.path);
  useCompileOutcome();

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
        }),
      ),
    // `close` reads only stores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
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

  // Save everything before the window closes.
  useEffect(() => {
    const pending = getCurrentWindow().onCloseRequested(async () => {
      await useWorkspace.getState().saveAll();
    });
    return () => void pending.then((off) => off());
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
  };

  return (
    <div className="flex h-full flex-col">
      {palette && <Palette />}
      <FixDialog />
      <AgentDialogs project={project.path} />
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
      <TitleBar name={projectName} onBack={() => void close()} sidebar={columns.sidebar > 0} panel={layout.panelOpen} chat={columns.chat > 0} />

      {ws.error && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-border bg-surface py-1 pr-2 pl-3 text-[13px]">
          <Codicon name="error" className="text-danger" />
          <span className="flex-1">{ws.error}</span>
          <IconButton label="Dismiss" icon="close" onClick={() => ws.setError(null)} />
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <ActivityBar shown={columns.sidebar > 0 ? layout.view : null} onView={layout.clickView} tasks={tasks.running + tasks.needsYou + tasks.unseen} />

        <div data-part="sidebar" style={{ width: columns.sidebar }} className={columns.sidebar > 0 ? "min-h-0 shrink-0 border-r border-border bg-surface" : "hidden"}>
          {[...visited.current].map((view) => (
            <div key={view} data-view={view} className={view === layout.view ? "h-full" : "hidden"}>
              {views[view]}
            </div>
          ))}
        </div>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1">
            <main aria-label="Editor" style={{ width: columns.editor }} className={columns.editor > 0 ? "flex min-h-0 min-w-0 flex-col" : "hidden"}>
              <TabBar />
              {/* The editor stays mounted (cursor, scroll, undo) while another tab takes its place, and in "PDF only". */}
              <div className={aiTab ? "hidden" : "contents"}>
                <Breadcrumbs />
                <EditorPane />
              </div>
              {aiTab && <AiTabView project={project.path} tab={aiTab} />}
            </main>
            {columns.pdf > 0 && (
              <div style={{ width: columns.pdf }} className={`flex min-h-0 min-w-0 ${columns.editor > 0 ? "border-l border-border" : ""}`}>
                <PdfGroup project={project.path} onClose={columns.editor > 0 ? () => layout.setLayout("code") : undefined} />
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
                style={{ left: columns.editor }}
              />
            )}
          </div>
          {panelBuilt.current && (
            <div data-part="panel" style={{ height }} className={layout.panelOpen ? "relative shrink-0" : "hidden"}>
              <Splitter
                label="Panel height"
                orientation="horizontal"
                value={height}
                min={PANEL_MIN}
                max={fitPanel(size.height, PANEL_MAX)}
                after
                onResize={(px, done) => set().setPanelHeight(px, done)}
                onReset={() => set().setPanelHeight(PANEL_DEFAULT)}
                style={{ top: 0 }}
              />
              <BottomPanel project={project.path} tab={layout.panelTab} onTab={layout.openPanel} onClose={() => runCommand("view.togglePanel")} />
            </div>
          )}
        </div>

        {chatBuilt.current && (
          <div data-part="chat" style={{ width: columns.chat }} className={columns.chat > 0 ? "min-h-0 shrink-0 border-l border-border bg-surface" : "hidden"}>
            <ChatSideBar project={project.path} />
          </div>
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

      <StatusBar project={project.path} />
    </div>
  );
}
