// Everything the workspace can do, as commands: the title bar's menus, the
// palette and the keyboard all run these. The workspace registers them while a
// project is open.
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { startFixerRun } from "../ai/agents/actions";
import { openAgentDialog } from "../ai/agents/dialogStore";
import { useChat } from "../ai/chat/chatStore";
import { focusComposer } from "../ai/composer/composerFocus";
import { openPaperTab } from "../ai/paper/openPaper";
import { tabInView, useAiPanel } from "../ai/panel/aiPanelStore";
import { closeAiTab } from "../ai/tabs/AiTabView";
import { cycleTab, openChatTab, openPapersTab, useAiTabs } from "../ai/tabs/aiTabsStore";
import type { Command } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { getEditorPrefs, setEditorPrefs } from "../lib/editorPrefs";
import type { Compiler, Engine } from "../lib/api";
import { setThemePref, type ThemePref } from "../lib/theme";
import { fileManagerName, toast, useUi } from "../ui";
import { COMPILER_NAMES, ENGINE_NAMES } from "./CompileControls";
import { useCompile } from "./compileStore";
import { getActiveEditor, showsVisual, toggleMode, type EditAction } from "./editorBridge";
import { editorBridge, zoomEditor } from "./EditorPane";
import { partOnScreen, useLayout, VIEWS, type Layout, type PanelTab, type View } from "./layoutStore";
import { usePalette } from "./paletteStore";
import { pdfBridge, syncToPdf } from "./PdfViewer";
import { useWorkspace, visualSupported } from "./store";
import { focusSelectedTab, SELECTED_TAB } from "./TabBar";
import { focusLost } from "./tabFocus";
import { hasOutline } from "./useOutline";

/** What the workspace itself has to do for a command. */
export interface ShellActions {
  /** Leaves the project for the projects list. */
  closeProject: () => void | Promise<void>;
  /** Asks for a new file's name. */
  newFile: () => void;
  /** Puts focus in a side bar view that has just been shown. */
  focusView: (view: View) => void;
  /** Puts focus in the search of all files, with its replace box open. */
  replaceInFiles: () => void;
}

export const VIEW_TITLES: Record<View, string> = {
  explorer: "Explorer",
  search: "Search",
  history: "History",
  papers: "Papers",
  tasks: "Background tasks",
  extensions: "Extensions",
};

const VIEW_KEYS: Partial<Record<View, string>> = {
  explorer: KEYS["view.explorer"],
  search: KEYS["view.search"],
  history: KEYS["view.history"],
  tasks: KEYS["view.tasks"],
  extensions: KEYS["view.extensions"],
};

/** A view's keys, for its tooltip. */
export const keysOfView = (view: View) => VIEW_KEYS[view];

const THEMES: [ThemePref, string][] = [
  ["system", "Match the system"],
  ["light", "Light"],
  ["dark", "Dark"],
];

/** The text file in front, or null while a tab that isn't a file (or only the PDF) shows. */
export function fileInFront(): string | null {
  const ws = useWorkspace.getState();
  if (!ws.active || useAiTabs.getState().active || useLayout.getState().layout === "pdf") return null;
  return ws.views[ws.active]?.kind === "text" ? ws.active : null;
}

const codeInFront = () => {
  const path = fileInFront();
  return path !== null && !showsVisual(path);
};

/**
 * Changes what is on screen. If the keyboard was in a part that went away, it
 * goes to what is left: the editor, the PDF when only that shows, or the tab in
 * front (Settings, a task).
 */
function arrange(act: () => void) {
  act();
  // Once the window shows it.
  requestAnimationFrame(() => {
    if (!focusLost()) return;
    if (fileInFront()) getActiveEditor()?.focus();
    const parts = useLayout.getState().layout === "pdf" ? [".texo-pdf", SELECTED_TAB] : [SELECTED_TAB, ".texo-pdf"];
    for (const part of [...parts, 'nav[aria-label="Views"] button']) if (focusLost()) document.querySelector<HTMLElement>(part)?.focus();
  });
}

const show = (layout: Layout) => () => arrange(() => useLayout.getState().setLayout(layout));

const chatBeside = () => partOnScreen("chat", useLayout.getState());

/** The chat is on screen: in its tab, or beside the editor for those who moved it there. */
const chatShows = () => tabInView("chat") || chatBeside();

/** Opens the chat in its tab, unless it shows already. */
function showChat() {
  if (!chatShows()) openChatTab();
}

function toggleChat() {
  if (!chatShows()) {
    openChatTab();
    focusComposer();
    return;
  }
  arrange(() => {
    if (chatBeside()) useLayout.getState().setChatOpen(false);
    if (tabInView("chat")) closeAiTab("chat");
  });
}

/** Opens the tasks in their tab, or closes it when it shows. A list kept in the side bar folds away there instead. */
export function toggleTasks() {
  const layout = useLayout.getState();
  if (layout.view === "tasks" && partOnScreen("sidebar", layout)) arrange(layout.toggleSidebar);
  else if (tabInView("agents")) arrange(() => closeAiTab("agents"));
  else useAiPanel.getState().show("agents");
}

function focusChat() {
  showChat();
  focusComposer();
}

function showChats() {
  showChat();
  useAiPanel.getState().askForChatList();
}

/** Opens a panel tab; asked for again while it shows, closes the panel. */
function clickPanel(tab: PanelTab) {
  const { panelOpen, panelTab, openPanel, togglePanel } = useLayout.getState();
  if (panelOpen && panelTab === tab) arrange(togglePanel);
  else openPanel(tab);
}

function closeFrontTab() {
  const ai = useAiTabs.getState().active;
  const ws = useWorkspace.getState();
  if (!ai && ws.active) return void ws.closeTab(ws.active).then(focusSelectedTab);
  if (ai) closeAiTab(ai);
  focusSelectedTab();
}

const nextTab = (back: boolean) => {
  const ws = useWorkspace.getState();
  return cycleTab(ws.tabs, ws.active, useAiTabs.getState(), back);
};

function goToTab(back: boolean) {
  const next = nextTab(back);
  if (next?.kind === "ai") useAiTabs.getState().activate(next.id);
  else if (next) void useWorkspace.getState().openFile(next.path);
}

const edit = (action: EditAction) => () => {
  const editor = getActiveEditor();
  editor?.focus();
  editor?.edit?.(action);
};

/** Runs one of the code editor's own actions. */
const inCode = (action: string) => () => {
  editorBridge.editor?.focus();
  void editorBridge.editor?.getAction(action)?.run();
};

export function workspaceCommands(shell: ShellActions): Command[] {
  const layout = useLayout.getState;
  const compile = useCompile.getState;
  const ui = useUi.getState;
  return [
    { id: "palette.files", title: "Go to file…", keys: KEYS["palette.files"], run: () => usePalette.getState().show() },
    { id: "palette.commands", title: "Command palette…", keys: KEYS["palette.commands"], run: () => usePalette.getState().show(">") },
    { id: "palette.headings", title: "Go to heading…", when: () => hasOutline(fileInFront()), run: () => usePalette.getState().show("@") },
    { id: "palette.line", title: "Go to line…", when: () => fileInFront() !== null, run: () => usePalette.getState().show(":") },

    { id: "file.newFile", category: "File", title: "New file…", run: shell.newFile },
    { id: "file.newProject", category: "File", title: "New project…", run: () => ui().openNewProject() },
    {
      id: "file.save",
      category: "File",
      title: "Save",
      keys: KEYS["file.save"],
      when: () => fileInFront() !== null,
      run: () => useWorkspace.getState().save(fileInFront()!),
    },
    {
      id: "file.closeTab",
      category: "File",
      title: "Close tab",
      keys: KEYS["file.closeTab"],
      when: () => !!(useAiTabs.getState().active || useWorkspace.getState().active),
      run: closeFrontTab,
    },
    { id: "file.nextTab", category: "View", title: "Next tab", keys: KEYS["file.nextTab"], when: () => nextTab(false) !== null, run: () => goToTab(false) },
    { id: "file.previousTab", category: "View", title: "Previous tab", keys: KEYS["file.previousTab"], when: () => nextTab(true) !== null, run: () => goToTab(true) },
    {
      id: "file.reveal",
      category: "File",
      title: `Show project in ${fileManagerName}`,
      when: () => useWorkspace.getState().project !== null,
      run: () => revealItemInDir(useWorkspace.getState().project!.path),
    },
    { id: "file.projectSettings", category: "File", title: "Project settings", run: () => ui().openSettings("project.general") },
    { id: "app.settings", category: "File", title: "Settings", keys: KEYS["app.settings"], run: () => ui().openSettings() },
    { id: "file.closeProject", category: "File", title: "Close project", run: () => shell.closeProject() },

    { id: "edit.undo", category: "Edit", title: "Undo", when: () => fileInFront() !== null, run: edit("undo") },
    { id: "edit.redo", category: "Edit", title: "Redo", when: () => fileInFront() !== null, run: edit("redo") },
    { id: "edit.find", category: "Edit", title: "Find", when: () => fileInFront() !== null, run: edit("find") },
    { id: "edit.replace", category: "Edit", title: "Replace", when: () => fileInFront() !== null, run: edit("replace") },
    {
      id: "edit.replaceInFiles",
      category: "Edit",
      title: "Replace in all files",
      run: () => {
        layout().showView("search");
        shell.replaceInFiles();
      },
    },
    { id: "edit.comment", category: "Edit", title: "Comment or uncomment lines", when: codeInFront, run: inCode("editor.action.commentLine") },
    { id: "edit.wordWrap", category: "Edit", title: "Word wrap", run: () => setEditorPrefs({ wordWrap: !getEditorPrefs().wordWrap }) },

    ...VIEWS.map((view) => ({
      id: `view.${view}`,
      category: "View",
      title: VIEW_TITLES[view],
      keys: VIEW_KEYS[view],
      run: () => {
        // The tasks have more room in a tab.
        if (view === "tasks") return useAiPanel.getState().show("agents");
        layout().showView(view);
        shell.focusView(view);
      },
    })),
    { id: "view.problems", category: "View", title: "Problems", keys: KEYS["view.problems"], run: () => clickPanel("problems") },
    { id: "view.output", category: "View", title: "Output", keys: KEYS["view.output"], run: () => clickPanel("output") },
    { id: "view.toggleSidebar", category: "View", title: "Side bar", keys: KEYS["view.toggleSidebar"], run: () => arrange(layout().toggleSidebar) },
    { id: "view.togglePanel", category: "View", title: "Panel", run: () => arrange(layout().togglePanel) },
    {
      id: "view.toggleChat",
      category: "View",
      title: "Chat",
      keys: KEYS["view.toggleChat"],
      run: toggleChat,
    },
    { id: "view.split", category: "View", title: "Editor and PDF", keys: KEYS["view.split"], run: show("split") },
    { id: "view.editorOnly", category: "View", title: "Editor only", run: show("code") },
    { id: "view.pdfOnly", category: "View", title: "PDF only", run: show("pdf") },
    {
      id: "view.toggleVisual",
      category: "View",
      title: "Visual editor",
      keys: KEYS["view.toggleVisual"],
      when: () => {
        const path = fileInFront();
        return path !== null && visualSupported(path);
      },
      run: () => toggleMode(fileInFront()!),
    },
    { id: "view.zoomIn", category: "View", title: "Zoom in", keys: KEYS["view.zoomIn"], run: () => zoomEditor(1) },
    { id: "view.zoomOut", category: "View", title: "Zoom out", keys: KEYS["view.zoomOut"], run: () => zoomEditor(-1) },
    { id: "view.zoomReset", category: "View", title: "Reset zoom", keys: KEYS["view.zoomReset"], run: () => zoomEditor(0) },
    ...THEMES.map(([pref, title]) => ({ id: `theme.${pref}`, category: "Theme", title, run: () => setThemePref(pref) })),

    { id: "compile.run", category: "Document", title: "Compile", keys: KEYS["compile.run"], run: () => compile().compile() },
    { id: "compile.stop", category: "Document", title: "Stop compiling", when: () => compile().compiling, run: () => compile().abort() },
    { id: "compile.auto", category: "Document", title: "Compile after each save", run: () => compile().setAuto(!compile().auto) },
    ...(Object.keys(ENGINE_NAMES) as Engine[]).map((engine) => ({
      id: `compile.engine.${engine}`,
      category: "Engine",
      title: ENGINE_NAMES[engine],
      run: () => compile().setEngine(engine),
    })),
    ...(Object.keys(COMPILER_NAMES) as Compiler[]).map((compiler) => ({
      id: `compile.compiler.${compiler}`,
      category: "Compile with",
      title: COMPILER_NAMES[compiler],
      run: () => compile().setCompiler(compiler),
    })),
    {
      id: "document.showInPdf",
      category: "Document",
      title: "Show position in PDF",
      keys: "Ctrl+Alt+J",
      // Only a PDF on screen can show it.
      when: () => fileInFront() !== null && pdfBridge.show !== null,
      run: async () => {
        const line = getActiveEditor()?.getLine();
        if (line && !(await syncToPdf(fileInFront()!, line))) toast("That line has no position in the PDF.", "info");
      },
    },
    { id: "document.wordCount", category: "Document", title: "Word count", run: () => ui().openDialog("wordCount") },

    { id: "chat.focus", category: "Chat", title: "Write a message", keys: KEYS["chat.focus"], run: focusChat },
    {
      id: "chat.openTab",
      category: "Chat",
      title: "Open as a tab",
      keys: KEYS["chat.openTab"],
      run: () => {
        openChatTab();
        focusComposer();
      },
    },
    {
      id: "chat.new",
      category: "Chat",
      title: "New chat",
      run: () => {
        useChat.getState().startNew();
        focusChat();
      },
    },
    { id: "chat.list", category: "Chat", title: "Your chats in this project", run: showChats },

    { id: "tasks.paper", category: "Task", title: "Write a paper…", run: openPaperTab },
    { id: "tasks.fix", category: "Task", title: "Fix compile errors", run: () => void startFixerRun() },
    { id: "tasks.review", category: "Task", title: "Review paper…", run: () => openAgentDialog({ type: "review" }) },
    { id: "tasks.respond", category: "Task", title: "Respond to reviewers…", run: () => openAgentDialog({ type: "new", kind: "rebuttal" }) },
    { id: "tasks.polish", category: "Task", title: "Polish the writing…", run: () => openAgentDialog({ type: "new", kind: "polish" }) },
    { id: "tasks.custom", category: "Task", title: "Custom task…", run: () => openAgentDialog({ type: "new", kind: "task" }) },
    { id: "tasks.openTab", category: "Task", title: "Open all tasks as a tab", run: () => useAiPanel.getState().show("agents") },
    { id: "tasks.agents", category: "Task", title: "Manage agents", run: () => ui().openSettings("agents") },
    { id: "papers.openTab", category: "Papers", title: "Open the paper library as a tab", run: openPapersTab },

    { id: "app.shortcuts", category: "Help", title: "Keyboard shortcuts", keys: KEYS["app.shortcuts"], run: () => ui().openDialog("shortcuts") },
    { id: "app.support", category: "Help", title: "Support Texo", run: () => ui().openDialog("support") },
    { id: "app.about", category: "Help", title: "About Texo", run: () => ui().openDialog("about") },
  ];
}

/** The commands that are on or off (or one of a few), for the tick in a menu. */
export const CHECKED: Record<string, () => boolean> = {
  "edit.wordWrap": () => getEditorPrefs().wordWrap,
  "view.problems": () => panelShows("problems"),
  "view.output": () => panelShows("output"),
  "view.toggleSidebar": () => partOnScreen("sidebar", useLayout.getState()),
  "view.togglePanel": () => useLayout.getState().panelOpen,
  "view.toggleChat": chatShows,
  "view.split": () => useLayout.getState().layout === "split",
  "view.editorOnly": () => useLayout.getState().layout === "code",
  "view.pdfOnly": () => useLayout.getState().layout === "pdf",
  "view.toggleVisual": () => showsVisual(fileInFront()),
  "compile.auto": () => useCompile.getState().auto,
};

const panelShows = (tab: PanelTab) => {
  const { panelOpen, panelTab } = useLayout.getState();
  return panelOpen && panelTab === tab;
};

/** A menu's line: a command's id, with the keys an editor handles itself (so no command has them). */
export type MenuEntry = string | { id: string; keys?: string; title?: string } | "divider";

export interface MenuDef {
  title: string;
  /** The letter Alt opens it with; it is underlined while Alt is down. */
  letter: string;
  entries: MenuEntry[];
}

export const MENUS: MenuDef[] = [
  {
    title: "File",
    letter: "f",
    entries: [
      "file.newFile",
      "file.newProject",
      "palette.files",
      "divider",
      "file.save",
      "file.closeTab",
      "divider",
      "file.reveal",
      "file.projectSettings",
      "app.settings",
      "divider",
      "file.closeProject",
    ],
  },
  {
    title: "Edit",
    letter: "e",
    entries: [
      { id: "edit.undo", keys: "Ctrl+Z" },
      { id: "edit.redo", keys: "Ctrl+Y" },
      "divider",
      { id: "edit.find", keys: "Ctrl+F" },
      { id: "edit.replace", keys: "Ctrl+H" },
      { id: "view.search", title: "Find in all files" },
      "edit.replaceInFiles",
      "divider",
      { id: "edit.comment", keys: "Ctrl+/" },
      { id: "edit.wordWrap", keys: "Alt+Z" },
    ],
  },
  {
    title: "View",
    letter: "v",
    entries: [
      "palette.commands",
      "divider",
      ...VIEWS.map((v) => `view.${v}`),
      "view.problems",
      "view.output",
      "divider",
      "view.toggleSidebar",
      "view.togglePanel",
      "view.toggleChat",
      "divider",
      "view.split",
      "view.editorOnly",
      "view.pdfOnly",
      "divider",
      "view.toggleVisual",
      "view.zoomIn",
      "view.zoomOut",
      "view.zoomReset",
    ],
  },
  {
    title: "Document",
    letter: "d",
    entries: [
      "compile.run",
      "compile.stop",
      "compile.auto",
      "divider",
      "palette.headings",
      "palette.line",
      "document.showInPdf",
      "document.wordCount",
      "divider",
      "tasks.paper",
      "tasks.fix",
      "tasks.review",
      "tasks.respond",
      "tasks.custom",
    ],
  },
  {
    title: "Help",
    letter: "h",
    entries: [{ id: "palette.commands", title: "All commands" }, "app.shortcuts", "divider", "app.support", "app.about"],
  },
];
