// The workspace's frame: what hosts what, the commands behind the menus, and
// the parts around the editor. There is no DOM here, so wiring that only shows
// in a running window is checked in the source.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  const calls: string[] = [];
  return {
    ws: {} as Record<string, unknown>,
    compile: {} as Record<string, unknown>,
    calls,
    /** A stand-in that writes down that it was called, and with what. */
    said:
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push([name, ...args.map(String)].join(" ")),
  };
});
const { said } = at;

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async () => {}, revealItemInDir: async () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("../lib/theme", () => ({ setThemePref: at.said("theme") }));
// These pull in Monaco, pdf.js or the backend.
vi.mock("./store", () => ({
  useWorkspace: Object.assign((pick?: (s: unknown) => unknown) => (pick ? pick(at.ws) : at.ws), { getState: () => at.ws, subscribe: () => () => {} }),
  getModel: () => ({ getValue: () => "\\section{Intro}", getValueLength: () => 15, getLineCount: () => 1, onDidChangeContent: () => ({ dispose() {} }) }),
  visualSupported: (p: string) => /\.(tex|md)$/.test(p),
  onOpenFile: () => () => {},
}));
vi.mock("./compileStore", () => ({
  useCompile: Object.assign((pick?: (s: unknown) => unknown) => (pick ? pick(at.compile) : at.compile), { getState: () => at.compile, subscribe: () => () => {} }),
}));
vi.mock("./EditorPane", () => ({ editorBridge: { editor: null }, zoomEditor: at.said("zoom"), revealLine: () => {}, revealSource: () => {} }));
vi.mock("./PdfViewer", () => ({ pdfBridge: { show: null }, syncToPdf: async () => true }));
vi.mock("./editorBridge", () => ({
  VISUAL_MAX_BYTES: 2 * 1024 * 1024,
  getActiveEditor: () => ({ focus: at.said("focus"), edit: at.said("edit"), getLine: () => 3 }),
  showsVisual: (p: string | null) => p === "visual.tex",
  toggleMode: at.said("toggleMode"),
  switchMode: () => {},
}));
vi.mock("../ai/tabs/AiTabView", () => ({ closeAiTab: at.said("closeAiTab"), aiTabLabel: String, aiTabDomId: String, AiTabLabel: () => null, AI_TAB_PANEL_ID: "panel" }));
vi.mock("../ai/agents/actions", () => ({ startFixerRun: async () => at.said("startFixerRun")() }));
vi.mock("../ai/chat/chatStore", () => ({ useChat: { getState: () => ({ startNew: at.said("startNew") }) } }));
vi.mock("../history/HistoryPanel", () => ({ HistoryStatusItem: () => null }));

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAgentDialog } from "../ai/agents/dialogStore";
import { useComposerRequest } from "../ai/composer/composerFocus";
import { useAiPanel } from "../ai/panel/aiPanelStore";
import { useAiTabs } from "../ai/tabs/aiTabsStore";
import { paletteItems } from "../commands/palette";
import { allCommands, canRun, commandForKey, registerCommands, runCommand } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { useSettingsPlace } from "../settings/settingsStore";
import { useUi } from "../ui";
import { ActivityBar, activityKey } from "./ActivityBar";
import { ModeSwitch } from "./Breadcrumbs";
import { toggleTasks, CHECKED, MENUS, workspaceCommands } from "./commands";
import { CompileControls } from "./CompileControls";
import { DEFAULT_LAYOUT, useLayout, VIEWS } from "./layoutStore";
import { MenuBar, menuBeside, menuForLetter, menuLines, MenuList } from "./MenuBar";
import { PaletteRow } from "./Palette";
import { usePalette } from "./paletteStore";
import { Fold } from "./Fold";
import { Splitter, splitterKey } from "./Splitter";
import { languageText, StatusBar, tasksText } from "./StatusBar";
import { TabBar } from "./TabBar";
import { TitleBar } from "./TitleBar";
import appSource from "../App.tsx?raw";
import mainSource from "../main.tsx?raw";
import workspaceSource from "./Workspace.tsx?raw";
import chatTabSource from "../ai/chat/ChatTab.tsx?raw";
import tabBarSource from "./TabBar.tsx?raw";
import tabViewSource from "../ai/tabs/AiTabView.tsx?raw";
import watcherSource from "../ai/panel/runWatcher.ts?raw";

/** Without comments, so a mention in one doesn't count. */
const code = (src: string) => src.replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "").replace(/^\s*\/\/.*$/gm, "");
const html = (el: ReactElement) => renderToStaticMarkup(el);
const press = (keys: string) => {
  const parts = keys.split("+");
  const key = parts.pop()!;
  return {
    key: key.length === 1 ? key.toLowerCase() : key,
    ctrlKey: parts.includes("Ctrl"),
    shiftKey: parts.includes("Shift"),
    altKey: parts.includes("Alt"),
    metaKey: false,
  };
};
const find = (id: string) => allCommands().find((c) => c.id === id)!;

let off = () => {};
beforeEach(() => {
  off();
  vi.stubGlobal("requestAnimationFrame", () => 0);
  at.calls.length = 0;
  at.ws = {
    project: { path: "C:/p", name: "sparse", mainDocument: "main.tex", engine: "pdflatex" },
    active: "sections/method.tex",
    tabs: ["main.tex", "sections/method.tex"],
    files: [],
    views: { "sections/method.tex": { kind: "text" }, "visual.tex": { kind: "text" }, "fig.png": { kind: "image" } },
    status: {},
    modes: {},
    saving: 0,
    cursor: { line: 7, column: 3 },
    openFile: async (p: string) => said("openFile")(p),
    closeTab: async (p: string) => said("closeTab")(p),
    save: async (p: string) => said("save")(p),
  };
  at.compile = {
    compiling: false,
    result: null,
    finishedAt: null,
    auto: true,
    compiler: "auto",
    toolchains: null,
    compile: async () => said("compile")(),
    abort: async () => said("abort")(),
    setAuto: said("setAuto"),
    setEngine: async (e: string) => said("setEngine")(e),
    setCompiler: async (c: string) => said("setCompiler")(c),
  };
  useLayout.setState({ ...DEFAULT_LAYOUT, asked: null, failing: false, openedByFailure: false });
  useAiTabs.setState({ projectKey: "p", tabs: [], active: null });
  useAiPanel.setState({ chatListWanted: false, badge: 0, unseen: [] });
  useComposerRequest.setState({ seq: 0, focus: false, text: null, notice: false });
  useUi.setState({ dialog: null });
  useAgentDialog.setState({ dialog: null });
  usePalette.setState({ open: false, text: "" });
  off = registerCommands(workspaceCommands({ closeProject: said("closeProject"), newFile: said("newFile"), focusView: said("focusView"), replaceInFiles: said("replaceInFiles") }));
});
afterAll(() => vi.unstubAllGlobals());

describe("the workspace", () => {
  const src = code(workspaceSource);

  it("keeps the editor mounted whatever is in front of it", () => {
    expect(src).toMatch(/<div className=\{aiTab \? "hidden" : "contents"\}>\s*<ErrorBoundary part="The editor">\s*<Breadcrumbs \/>\s*<EditorPane \/>/);
    expect(src).toMatch(/<main [^\n]*columns\.editor > 0 \? `[^`]*` : "hidden"\}>/);
    expect(src.match(/<EditorPane \/>/g)).toHaveLength(1);
    // Nothing between the column and the editor is there only sometimes, nor is the column.
    const at = src.indexOf("<EditorPane />");
    const column = src.lastIndexOf("<main", at);
    expect(src.slice(src.indexOf(">\n", column), at)).not.toMatch(/&& |\? \(/);
    expect(src.slice(0, column).trimEnd()).toMatch(/<div className="relative flex min-h-0 flex-1 overflow-hidden">$/);
  });

  it("hides views, the panel and the chat instead of closing them, so they come back as they were", () => {
    expect(src).toMatch(/className=\{view === layout\.view \? "texo-fade-in h-full" : "hidden"\}/);
    for (const [axis, size, part] of [["width", "columns\\.sidebar", "\\{\\[\\.\\.\\.visited"], ["height", "layout\\.panelOpen \\? height : 0", "<Splitter"], ["width", "columns\\.chat", "<ErrorBoundary"]])
      expect(src, part).toMatch(new RegExp(`<Fold axis="${axis}" size=\\{${size}\\}>\\s*${part}`));
    // Closed, a part keeps its content and is out of reach of the keyboard.
    const closed = html(createElement(Fold, { axis: "width", size: 0, children: "kept" }));
    expect(closed).toContain("kept");
    expect(closed).toMatch(/^<div inert="" data-closed="true"/);
    expect(html(createElement(Fold, { axis: "width", size: 200, children: "kept" }))).not.toMatch(/inert|data-closed/);
    for (const v of VIEWS) expect(src, v).toMatch(new RegExp(`\\b${v}: <\\w+View\\b`));
  });

  it("follows the open project: its tabs, tasks, chat, history and compiles, and has the dialogs over any tab", () => {
    expect(src).toMatch(/useAiTabsSync\(project\.id, project\.path, ready\)/);
    expect(src).toMatch(/if \(ready\) openWantedTask\(project\.path\)/);
    // The app watches tasks, so they are heard on the projects list too.
    expect(code(appSource).match(/useRunWatcher\(project\?\.path \?\? null\)/g)).toHaveLength(1);
    expect(src).toMatch(/listenChatEvents\(\)/);
    expect(src.match(/useCompileOutcome\(\);/g)).toHaveLength(1);
    expect(src).toMatch(/resetCompileStreak\(\)/);
    expect(src).toMatch(/useHistory\.getState\(\)\.setProject\(project\.path\)/);
    expect(src).toMatch(/<AgentDialogs project=\{project\.path\} \/>/);
    expect(src).toMatch(/<FixDialog \/>/);
  });

  it("asks before the window, the project or a switch of projects closes anything", () => {
    expect(src).toMatch(/if \(!\(await mayClose\(project\.path\)\)\) return;\s*useCompile/);
    expect(src).toMatch(/^saveWith\(\{ save: .*saveBeforeClose\(patience, scope === "app"\), discard: .*discardUnsaved\(\) \}\);$/m);
    expect(code(appSource)).toMatch(/switchProject\(shown, asked, /);
    const main = code(mainSource);
    expect(main).toMatch(/^guardWindowClose\(\);$/m);
    // After a crash of the whole app, the question can still be drawn.
    expect(main).toMatch(/<\/ErrorBoundary>\s*<CloseDialog \/>/);
  });

  it("keeps a crash to the part it is in", () => {
    for (const part of ["TitleBar", "ActivityBar", "TabBar", "Breadcrumbs", "AiTabView", "PdfGroup", "BottomPanel", "ChatSideBar", "StatusBar", "Palette", "FixDialog", "AgentDialogs"])
      expect(src, part).toMatch(new RegExp(`<ErrorBoundary [^\\n]*>\\s*<${part}\\b`));
    expect(src).toMatch(/<ErrorBoundary part=\{VIEW_TITLES\[view\]\}>\{views\[view\]\}<\/ErrorBoundary>/);
    for (const part of ["Suspense", "Dashboard", "GlobalDialogs", "OpenFlowDialogs"]) expect(code(appSource), part).toMatch(new RegExp(`<ErrorBoundary [^\\n]*>\\s*<${part}\\b`));
    expect(code(mainSource)).toMatch(/<ErrorBoundary part="Texo" as="window">\s*<App \/>/);
  });

  it("has the status bar under everything, and no box to write in under the editor", () => {
    expect(src.lastIndexOf("<StatusBar")).toBeGreaterThan(src.lastIndexOf("<ChatSideBar"));
    expect(src).not.toMatch(/ComposerBar/);
  });

  it("has one box to write in: in the side bar, or in the Chat tab", () => {
    expect(code(chatTabSource).match(/<ComposerBarFor\b/g)).toHaveLength(1);
    expect(code(tabViewSource)).toMatch(/<ChatTab project=\{project\} \/>/);
  });

  it("offers Open on the toast of a task that finished", () => {
    expect(code(watcherSource)).toMatch(/\{ label: "Open", run: \(\) => openTask\(run\.project, run\.id\) \}/);
  });
});

describe("the tab strip", () => {
  it("is one tablist for files and other tabs, with one tab stop", () => {
    const src = code(tabBarSource);
    expect(src.match(/role="tablist"/g)).toHaveLength(1);
    expect(src).toMatch(/stripTabs\(tabs, aiTabs\)/);
    expect(src).toMatch(/<AiTabLabel id=\{t\.id\} \/>/);
    expect(src).toMatch(/nextIndex\(e\.key/);
    const out = html(createElement(TabBar));
    expect(out.match(/role="tab"/g)).toHaveLength(2);
    expect(out.match(/tabindex="0"/gi)).toHaveLength(1);
    expect(out).toMatch(/aria-selected="true" data-selected="true" tabindex="0"/i);
  });
});

describe("commands", () => {
  it("are behind every line of the menus", () => {
    for (const m of MENUS) {
      for (const e of m.entries) {
        if (e === "divider") continue;
        const id = typeof e === "string" ? e : e.id;
        expect(find(id), id).toBeDefined();
      }
      expect(m.title.toLowerCase().startsWith(m.letter)).toBe(true);
    }
    expect(new Set(MENUS.map((m) => m.letter)).size).toBe(MENUS.length);
    for (const id of Object.keys(CHECKED)) expect(find(id), id).toBeDefined();
  });

  it("have every key of the shortcuts list, and no two share one", () => {
    const shown = Object.keys(KEYS) as (keyof typeof KEYS)[];
    for (const id of shown) expect(find(id)?.keys, id).toBe(KEYS[id]);
    const keys = allCommands().flatMap((c) => c.keys?.split(" / ") ?? []);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("start by their keys", () => {
    expect(commandForKey(press("Ctrl+Shift+E"))?.id).toBe("view.explorer");
    expect(commandForKey(press("Ctrl+Shift+Y"))?.id).toBe("view.toggleVisual");
    expect(commandForKey(press("F1"))?.id).toBe("palette.commands");
    expect(commandForKey(press("Ctrl+J"))?.id).toBe("chat.focus");
    expect(commandForKey({ ...press("Ctrl+B"), defaultPrevented: true })).toBeUndefined();
  });

  it("keep all three layouts, every view and both panel tabs", () => {
    runCommand("view.editorOnly");
    expect(useLayout.getState().layout).toBe("code");
    runCommand("view.pdfOnly");
    expect(useLayout.getState().layout).toBe("pdf");
    runCommand("view.split");
    expect(useLayout.getState().layout).toBe("split");
    for (const v of VIEWS) {
      runCommand(`view.${v}`);
      if (v === "tasks") {
        // In a tab, where there is room; the side bar stays as it was.
        expect(useAiTabs.getState().active).toBe("agents");
        expect(useLayout.getState().view).not.toBe("tasks");
        continue;
      }
      expect(useLayout.getState()).toMatchObject({ view: v, collapsed: false });
      expect(at.calls).toContain(`focusView ${v}`);
    }
    runCommand("view.output");
    expect(useLayout.getState()).toMatchObject({ panelOpen: true, panelTab: "output" });
    runCommand("view.problems");
    expect(useLayout.getState()).toMatchObject({ panelOpen: true, panelTab: "problems" });
    runCommand("view.problems");
    expect(useLayout.getState().panelOpen).toBe(false);
  });

  it("puts the keyboard on what is left when the part it was in goes away", () => {
    const body = {};
    const part = (name: string, visible = true) => ({
      getClientRects: () => (visible ? [1] : []),
      focus() {
        at.calls.push(`focus ${name}`);
        if (visible) page.activeElement = this;
      },
    });
    const parts: Record<string, ReturnType<typeof part>> = {};
    const page = { body, activeElement: body as unknown, querySelector: (s: string) => parts[s.includes("role=tab") ? "tab" : s.includes("texo-pdf") ? "pdf" : "views"] ?? null };
    vi.stubGlobal("document", page);
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => void f());
    const focused = () => at.calls.splice(0).filter((c) => c.startsWith("focus"));
    try {
      // The PDF hides the editor: its text can't take focus, the PDF can.
      parts.pdf = part("pdf");
      page.activeElement = part("the editor", false);
      runCommand("view.pdfOnly");
      expect(focused().at(-1)).toBe("focus pdf");
      // Closing the side bar behind Settings: the tab in front has it.
      useLayout.setState({ ...DEFAULT_LAYOUT });
      useAiTabs.setState({ tabs: ["settings"], active: "settings" });
      parts.tab = part("tab");
      page.activeElement = part("the side bar", false);
      runCommand("view.toggleSidebar");
      expect(focused()).toEqual(["focus tab"]);
      // Something that is still on screen keeps it.
      page.activeElement = part("a button");
      runCommand("view.togglePanel");
      expect(focused()).toEqual([]);
      // With nothing else there, the activity bar.
      delete parts.tab;
      delete parts.pdf;
      parts.views = part("views");
      page.activeElement = body;
      runCommand("view.togglePanel");
      expect(focused()).toEqual(["focus views"]);
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    }
  });

  it("Ctrl+J opens the chat in a tab where the files are, or goes to it beside the editor when it was moved there", () => {
    useLayout.setState({ ...DEFAULT_LAYOUT });
    useAiTabs.setState({ tabs: [], active: null });
    runCommand("chat.focus");
    expect(useLayout.getState().chatOpen).toBe(false);
    expect(useAiTabs.getState().active).toBe("chat");
    expect(useComposerRequest.getState().focus).toBe(true);

    useLayout.setState({ ...DEFAULT_LAYOUT, layout: "pdf" });
    useAiTabs.setState({ tabs: ["chat"], active: "chat" });
    runCommand("chat.focus");
    expect(useLayout.getState()).toMatchObject({ layout: "split", chatOpen: false });

    useAiTabs.setState({ tabs: [], active: null });
    useLayout.getState().setChatOpen(true);
    runCommand("chat.focus");
    expect(useAiTabs.getState().active).toBeNull();
    // Opening the tab takes it from there: one chat on screen, never two.
    runCommand("chat.openTab");
    expect(useLayout.getState().chatOpen).toBe(false);
    expect(useAiTabs.getState().active).toBe("chat");
  });

  it("the chat and tasks buttons open their tab, and close it when it shows", () => {
    useLayout.setState({ ...DEFAULT_LAYOUT });
    useAiTabs.setState({ tabs: [], active: null });
    runCommand("view.toggleChat");
    expect(useAiTabs.getState().active).toBe("chat");
    expect(CHECKED["view.toggleChat"]?.()).toBe(true);
    toggleTasks();
    expect(useAiTabs.getState()).toMatchObject({ tabs: ["chat", "agents"], active: "agents" });
    expect(CHECKED["view.toggleChat"]?.()).toBe(false);
    toggleTasks();
    expect(at.calls.at(-1)).toBe("closeAiTab agents");
    useAiTabs.setState({ tabs: ["chat"], active: "chat" });
    runCommand("view.toggleChat");
    expect(at.calls.at(-1)).toBe("closeAiTab chat");
    expect(useLayout.getState().chatOpen).toBe(false);
  });

  it("Ctrl+Shift+A opens the chat as a tab, with the keyboard in its box", () => {
    expect(commandForKey(press("Ctrl+Shift+A"))?.id).toBe("chat.openTab");
    runCommand("chat.openTab");
    expect(useAiTabs.getState().active).toBe("chat");
    expect(useComposerRequest.getState().focus).toBe(true);
  });

  it("start a chat, and list the project's chats", () => {
    runCommand("chat.new");
    expect(at.calls).toContain("startNew");
    useComposerRequest.setState({ focus: false });
    runCommand("chat.list");
    expect(useAiPanel.getState().chatListWanted).toBe(true);
    // The list takes the keyboard, not the box.
    expect(useComposerRequest.getState().focus).toBe(false);
  });

  it("start each kind of background task, and open the task list and the library as tabs", () => {
    runCommand("tasks.fix");
    expect(at.calls).toContain("startFixerRun");
    runCommand("tasks.review");
    expect(useAgentDialog.getState().dialog).toEqual({ type: "review" });
    runCommand("tasks.respond");
    expect(useAgentDialog.getState().dialog).toEqual({ type: "new", kind: "rebuttal" });
    runCommand("tasks.custom");
    expect(useAgentDialog.getState().dialog).toEqual({ type: "new", kind: "task" });
    runCommand("tasks.paper");
    expect(useAiTabs.getState().active).toBe("paper");
    runCommand("tasks.openTab");
    expect(useAiTabs.getState().active).toBe("agents");
    runCommand("papers.openTab");
    expect(useAiTabs.getState().active).toBe("papers");
  });

  it("open the settings, the dialogs and the palette's lists", () => {
    runCommand("file.projectSettings");
    expect(useSettingsPlace.getState()).toMatchObject({ scope: "project", section: { project: "project.general" } });
    expect(useAiTabs.getState().active).toBe("settings");
    runCommand("tasks.agents");
    expect(useSettingsPlace.getState()).toMatchObject({ scope: "all", section: { all: "agents" } });
    const dialogs = { "document.wordCount": "wordCount", "app.shortcuts": "shortcuts", "app.about": "about", "app.support": "support", "file.newProject": "newProject" };
    for (const [id, dialog] of Object.entries(dialogs)) {
      runCommand(id);
      expect(useUi.getState().dialog, id).toBe(dialog);
    }
    useAiTabs.setState({ active: null });
    for (const [id, text] of Object.entries({ "palette.files": "", "palette.commands": ">", "palette.headings": "@", "palette.line": ":" })) {
      runCommand(id);
      expect(usePalette.getState(), id).toMatchObject({ open: true, text });
    }
  });

  it("replace in all files from the search view", () => {
    useLayout.setState({ collapsed: true });
    runCommand("edit.replaceInFiles");
    expect(useLayout.getState()).toMatchObject({ view: "search", collapsed: false });
    expect(at.calls).toContain("replaceInFiles");
  });

  it("compile, and change how", () => {
    for (const id of ["compile.run", "compile.auto", "compile.engine.lualatex", "compile.compiler.tectonic", "theme.light"]) expect(runCommand(id), id).toBe(true);
    expect(at.calls).toEqual(["compile", "setAuto false", "setEngine lualatex", "setCompiler tectonic", "theme light"]);
    expect(runCommand("compile.stop")).toBe(false);
    at.compile.compiling = true;
    expect(runCommand("compile.stop")).toBe(true);
  });

  it("close the tab in front, whichever kind it is, and go through them all", () => {
    runCommand("file.closeTab");
    useAiTabs.setState({ tabs: ["chat"], active: "chat" });
    runCommand("file.closeTab");
    expect(at.calls).toEqual(["closeTab sections/method.tex", "closeAiTab chat"]);
    runCommand("file.nextTab");
    expect(at.calls.at(-1)).toBe("openFile main.tex");
    runCommand("file.previousTab");
    expect(at.calls.at(-1)).toBe("openFile sections/method.tex");
  });

  it("edit only a text file that is really in front", () => {
    const edits = ["file.save", "edit.undo", "edit.find", "edit.replace", "view.toggleVisual", "palette.headings", "palette.line"];
    const runnable = () => edits.filter((id) => canRun(find(id)));
    expect(runnable()).toEqual(edits);
    runCommand("edit.undo");
    expect(at.calls).toEqual(["focus", "edit undo"]);
    useAiTabs.setState({ tabs: ["settings"], active: "settings" });
    expect(runnable()).toEqual([]);
    useAiTabs.setState({ active: null });
    useLayout.setState({ layout: "pdf" });
    expect(runnable()).toEqual([]);
    useLayout.setState({ layout: "split" });
    at.ws.active = "fig.png";
    expect(runnable()).toEqual([]);
  });

  it("are all found in the palette", () => {
    const first = (text: string) => paletteItems(`>${text}`, { files: [], commands: allCommands(), headings: [], lineCount: 0 })[0];
    for (const [text, id] of Object.entries({ dark: "theme.dark", "word count": "document.wordCount", "pdf only": "view.pdfOnly", "close project": "file.closeProject" }))
      expect(first(text)).toMatchObject({ kind: "command", command: { id } });
  });
});

describe("the title bar", () => {
  it("has the way back, five menus, the project, Compile and three toggles", () => {
    const out = html(createElement(TitleBar, { name: "sparse", onBack: () => {}, sidebar: true, panel: false, chat: false }));
    expect(out).toContain('aria-label="Texo: back to your projects"');
    for (const m of ["File", "Edit", "View", "Document", "Help"]) expect(out).toMatch(new RegExp(`role="menuitem" aria-haspopup="menu"[^>]*>${m}</button>`));
    expect(out).toContain('aria-label="sparse: go to a file"');
    expect(out).toContain("Compile main.tex");
    expect(out).toContain('aria-label="The side bar" aria-pressed="true" title="Hide the side bar (Ctrl+Shift+B)"');
    expect(out).toContain('aria-label="The panel" aria-pressed="false" title="Show the panel"');
    expect(out).toContain('aria-label="The chat" aria-pressed="false" title="Show the chat (Ctrl+Alt+B)"');
  });

  it("turns Compile into Stop while it works, and keeps its menu", () => {
    at.compile.compiling = true;
    const out = html(createElement(CompileControls));
    expect(out).toContain('title="Stop compiling"');
    expect(out).toContain('aria-label="Compile settings"');
    at.compile.compiling = false;
    at.ws.project = { mainDocument: null, engine: "pdflatex" };
    expect(html(createElement(CompileControls))).toContain(">Compile</span>");
  });

  it("names the document the open file belongs to, and says when it is pinned", () => {
    at.compile.target = { document: "posters/a.tex", pinned: null, engine: "pdflatex", engineRequired: false };
    expect(html(createElement(CompileControls))).toContain(">Compile a.tex</span>");
    expect(html(createElement(CompileControls))).toContain('title="Compile posters/a.tex (');
    expect(html(createElement(CompileControls))).not.toContain("always build");
    at.compile.target = { document: "posters/a.tex", pinned: "posters/a.tex", engine: "xelatex", engineRequired: true };
    const out = html(createElement(CompileControls));
    expect(out).toContain("You chose to always build it.");
    expect(out).toContain('title="XeLaTeX, Automatic"');
  });

  it("has menus with one tab stop, their keys, ticks, and what can't run now greyed out", () => {
    expect(html(createElement(MenuBar)).match(/tabindex="0"/gi)).toHaveLength(1);
    useLayout.setState({ layout: "code" });
    const lines = menuLines(MENUS.find((m) => m.title === "View")!).filter((l) => l !== "divider");
    expect(lines.find((l) => l.id === "view.editorOnly")).toMatchObject({ checked: true, enabled: true });
    expect(lines.find((l) => l.id === "view.split")).toMatchObject({ checked: false, keys: "Ctrl+\\" });
    expect(lines.find((l) => l.id === "view.explorer")).toMatchObject({ title: "Explorer", keys: "Ctrl+Shift+E", checked: undefined });
    useAiTabs.setState({ tabs: ["chat"], active: "chat" });
    const edit = html(createElement(MenuList, { menu: MENUS.find((m) => m.title === "Edit")!, onPick: () => {} }));
    expect(edit).toMatch(/role="menuitem" aria-disabled="true"(?:(?!<button).)*Undo/);
    expect(edit).toMatch(/role="menuitemcheckbox" aria-checked="(?:true|false)"(?:(?!<button).)*Word wrap/);
    expect(edit).toContain("Find in all files");
  });

  it("moves round the menus with the arrows, and opens one with Alt and its letter", () => {
    expect(menuBeside("ArrowRight", 4)).toBe(0);
    expect(menuBeside("ArrowLeft", 0)).toBe(4);
    expect(menuBeside("ArrowDown", 0)).toBeNull();
    expect(menuForLetter(press("Alt+v"))).toBe(2);
    expect(menuForLetter(press("Alt+z"))).toBe(-1);
    expect(menuForLetter(press("Ctrl+Alt+v"))).toBe(-1);
    expect(menuForLetter(press("v"))).toBe(-1);
  });
});

describe("the activity bar", () => {
  const bar = (over = {}) => html(createElement(ActivityBar, { shown: "search", onView: () => {}, tasks: 0, ...over }));

  it("names every view, then Write a paper, Support and Settings, and marks the one that shows", () => {
    const names = [...bar().matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(["Explorer", "Search", "History", "Papers", "Background tasks", "Extensions", "Write a paper", "Support Texo", "Settings"]);
    expect(bar()).toMatch(/aria-label="Search" aria-current="page"/);
    expect(bar().match(/aria-current/g)).toHaveLength(1);
    expect(bar({ shown: null })).not.toContain("aria-current");
  });

  it("counts tasks on their button, for the eye and the ear", () => {
    expect(bar()).not.toContain("rounded-full");
    expect(bar({ tasks: 3 })).toMatch(/aria-label="Background tasks, 3"(?:(?!<button).)*rounded-full[^>]*>3</);
    expect(bar({ tasks: 120 })).toContain(">99+<");
  });

  it("moves with the arrow keys, Home and End", () => {
    const keys = [activityKey("ArrowDown", 6, 7), activityKey("ArrowUp", 0, 7), activityKey("Home", 3, 7), activityKey("End", 3, 7), activityKey("a", 3, 7)];
    expect(keys).toEqual([0, 6, 0, 6, null]);
  });
});

describe("the splitter", () => {
  const base = { orientation: "vertical", value: 300, min: 200, max: 520 } as const;

  it("moves the way the arrow points, and stops at the ends", () => {
    expect(splitterKey("ArrowRight", base)).toBe(320);
    expect(splitterKey("ArrowLeft", base)).toBe(280);
    expect(splitterKey("ArrowLeft", { ...base, after: true })).toBe(320);
    expect(splitterKey("ArrowUp", { ...base, orientation: "horizontal", after: true })).toBe(320);
    expect(splitterKey("ArrowLeft", { ...base, value: 205 })).toBe(200);
    expect([splitterKey("Home", base), splitterKey("End", base)]).toEqual([200, 520]);
    expect(splitterKey("ArrowUp", base)).toBeNull();
  });

  it("says what it sizes, and how big that is", () => {
    const out = html(createElement(Splitter, { ...base, label: "Side bar width", onResize: () => {}, onReset: () => {}, style: {} }));
    for (const attr of ['role="separator"', 'aria-label="Side bar width"', 'aria-valuenow="300"', 'aria-valuemin="200"', 'aria-valuemax="520"']) expect(out).toContain(attr);
    expect(out).toMatch(/tabindex="0"/i);
  });
});

describe("the status bar", () => {
  const bar = () => html(createElement(StatusBar, { project: "C:/p" }));

  it("says nothing aloud about saving, which changes at every pause in typing", () => {
    at.ws.status = { "sections/method.tex": { dirty: true } };
    expect(bar()).not.toMatch(/role="status"|aria-live/);
  });
  const issue = (severity: string) => ({ severity, message: "x" });

  it("counts problems and says how the compile went", () => {
    expect(bar()).toContain('aria-label="Problems: 0 errors, 0 warnings"');
    expect(bar()).not.toContain("Compiled");
    at.compile.result = { status: "success", issues: [issue("warning")], durationMs: 900, pdfPath: "a.pdf" };
    expect(bar()).toContain('aria-label="Problems: 0 errors, 1 warning"');
    expect(bar()).toContain("Compiled");
    at.compile.result = { status: "failed", issues: [issue("error"), issue("error")], durationMs: 900, pdfPath: null };
    expect(bar()).toContain('aria-label="Problems: 2 errors, 0 warnings"');
    expect(bar()).toContain("Compile failed");
    at.compile.compiling = true;
    expect(bar()).toContain("Compiling");
  });

  it("says whether the work is saved", () => {
    expect(bar()).toContain(">Saved<");
    at.ws.status = { "main.tex": { dirty: true } };
    expect(bar()).toContain("Unsaved changes");
    at.ws.saving = 1;
    expect(bar()).toContain("Saving…");
    at.ws.status = { "sections/method.tex": { conflict: true } };
    expect(bar()).toContain("Changed on disk");
  });

  it("shows the file's place and language only while a text file is in front, and always the engine", () => {
    expect(bar()).toContain("Ln 7, Col 3");
    expect(bar()).toContain(">LaTeX<");
    at.ws.active = "fig.png";
    expect(bar()).not.toContain("Ln 7");
    expect(bar()).toContain("pdfLaTeX");
  });

  it("puts tasks that wait on you before tasks at work", () => {
    expect(tasksText({ running: 0, needsYou: 0 })).toBe("");
    expect(tasksText({ running: 1, needsYou: 0 })).toBe("1 task");
    expect(tasksText({ running: 2, needsYou: 0 })).toBe("2 tasks");
    expect(tasksText({ running: 2, needsYou: 1 })).toBe("1 task needs you");
    expect(tasksText({ running: 0, needsYou: 3 })).toBe("3 tasks need you");
  });

  it("names the language, and the Visual editor", () => {
    expect(languageText("a.tex", false)).toBe("LaTeX");
    expect(languageText("a.tex", true)).toBe("LaTeX, Visual");
    expect(languageText("r.bib", false)).toBe("BibTeX");
    expect(languageText("n.md", true)).toBe("Markdown, Visual");
    expect(languageText("x.csv", false)).toBe("Plain text");
    expect(languageText(null, false)).toBe("");
  });
});

describe("the Code and Visual switch", () => {
  it("says where it goes, with its key, and isn't there for a file with one editor", () => {
    expect(html(createElement(ModeSwitch, { path: "a.tex" }))).toMatch(/title="[^"]*Ctrl\+Shift\+Y[^"]*".*Open in Visual/);
    expect(html(createElement(ModeSwitch, { path: "visual.tex" }))).toContain("Open in Code");
    expect(html(createElement(ModeSwitch, { path: "refs.bib" }))).toBe("");
  });
});

describe("the palette's rows", () => {
  const row = (item: Parameters<typeof PaletteRow>[0]["item"]) => html(createElement(PaletteRow, { item, id: "r", selected: true, onPick: () => {}, onPoint: () => {} }));

  it("mark what matched, in the name and in the folder", () => {
    const out = row({ kind: "file", path: "sections/method.tex", positions: [0, 9, 10] });
    expect(out).toContain("<b>me</b><span>thod.tex</span>");
    expect(out).toContain("<b>s</b><span>ections</span>");
    expect(out).toMatch(/role="option" aria-selected="true"/);
  });

  it("show a command's keys", () => {
    expect(row({ kind: "command", command: find("view.explorer"), label: "View: Explorer", positions: [], recent: false })).toMatch(/<kbd[^>]*>Ctrl\+Shift\+E<\/kbd>/);
  });
});
