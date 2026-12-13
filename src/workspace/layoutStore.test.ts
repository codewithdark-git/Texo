import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_MIN,
  clampChat,
  clampPanel,
  clampSidebar,
  clampSplit,
  DEFAULT_LAYOUT,
  EDITOR_MIN,
  fitColumns,
  fitPanel,
  LAYOUT_KEY,
  LAYOUT_V2_KEY,
  migrateLayout,
  PANEL_TABS,
  parseLayout,
  PDF_MIN,
  SIDEBAR_MIN,
  useLayout,
  VIEWS,
  VISIBLE_VIEWS,
  type Columns,
  type FitState,
  type Layout,
} from "./layoutStore";

const reset = () => useLayout.setState({ ...DEFAULT_LAYOUT, asked: null, failing: false, openedByFailure: false });
const state = () => useLayout.getState();

beforeEach(reset);
afterEach(() => vi.unstubAllGlobals());

describe("views and defaults", () => {
  it("has six views, with Extensions hidden until stage 4, and two panel tabs", () => {
    expect(VIEWS).toEqual(["explorer", "search", "history", "papers", "tasks", "extensions"]);
    expect(VISIBLE_VIEWS).toEqual(["explorer", "search", "history", "papers", "tasks"]);
    expect(PANEL_TABS).toEqual(["problems", "output"]);
  });

  it("starts with the Explorer, the editor and the PDF; panel and chat closed", () => {
    expect(DEFAULT_LAYOUT).toEqual({
      layout: "split",
      view: "explorer",
      sidebar: 272,
      collapsed: false,
      split: 0.55,
      panelOpen: false,
      panelHeight: 172,
      panelTab: "problems",
      chatOpen: false,
      chatWidth: 320,
    });
  });
});

describe("sizes", () => {
  it("keeps every size inside its limits and falls back on nonsense", () => {
    expect([clampSidebar(100), clampSidebar(900), clampSidebar(250.4), clampSidebar(Number.NaN)]).toEqual([200, 520, 250, 272]);
    expect([clampChat(100), clampChat(900), clampChat(300.6), clampChat(Infinity)]).toEqual([260, 640, 301, 320]);
    expect([clampPanel(10), clampPanel(900), clampPanel(200), clampPanel(Number.NaN)]).toEqual([100, 600, 200, 172]);
    expect([clampSplit(0), clampSplit(1), clampSplit(0.5), clampSplit(Number.NaN)]).toEqual([0.2, 0.8, 0.5, 0.55]);
  });
});

describe("migrateLayout", () => {
  it("carries over the 1.2 layout", () => {
    expect(migrateLayout('{"layout":"pdf","sidebar":300,"split":0.4}')).toEqual({ ...DEFAULT_LAYOUT, layout: "pdf", sidebar: 300, split: 0.4 });
  });

  const v13 = (over: object) =>
    migrateLayout(JSON.stringify({ layout: "split", sidebar: 240, collapsed: false, sidebarTab: "files", rightTab: "pdf", split: 0.55, ...over }));

  it("carries over the 1.3 layout", () => {
    expect(v13({ layout: "code", sidebar: 310, collapsed: true, split: 0.3 })).toEqual({ ...DEFAULT_LAYOUT, layout: "code", sidebar: 310, collapsed: true, split: 0.3 });
  });

  it("sends each 1.3 tab to where it lives now", () => {
    const closed = { panelOpen: false, panelTab: "problems" };
    expect(v13({ sidebarTab: "files" })).toMatchObject({ view: "explorer", ...closed });
    expect(v13({ sidebarTab: "outline" })).toMatchObject({ view: "explorer", ...closed });
    expect(v13({ sidebarTab: "search" })).toMatchObject({ view: "search", ...closed });
    expect(v13({ rightTab: "history" })).toMatchObject({ view: "history", ...closed });
    expect(v13({ rightTab: "issues" })).toMatchObject({ view: "explorer", panelOpen: true, panelTab: "problems" });
    expect(v13({ sidebarTab: "search", rightTab: "log" })).toMatchObject({ view: "search", panelOpen: true, panelTab: "output" });
  });

  it("sends the older History and Papers tabs somewhere sensible", () => {
    expect(migrateLayout('{"sidebarTab":"history"}')).toMatchObject({ view: "history" });
    expect(v13({ sidebarTab: "papers", rightTab: "papers" })).toEqual({ ...DEFAULT_LAYOUT, sidebar: 240 });
    expect(v13({ sidebarTab: "papers", rightTab: "history" })).toMatchObject({ view: "history" });
  });

  it("brings saved sizes inside today's limits", () => {
    expect(v13({ sidebar: 180, split: 0.99 })).toMatchObject({ sidebar: 200, split: 0.8 });
    expect(v13({ sidebar: 480 }).sidebar).toBe(480);
  });

  it("replaces anything unexpected with defaults", () => {
    for (const raw of [null, "", "not json", "[1,2]", "null", "7"]) expect(migrateLayout(raw)).toEqual(DEFAULT_LAYOUT);
    expect(migrateLayout(JSON.stringify({ layout: "wide", sidebar: "x", collapsed: 1, sidebarTab: "nope", rightTab: 3, split: null }))).toEqual(DEFAULT_LAYOUT);
  });
});

describe("parseLayout", () => {
  const saved = {
    layout: "code",
    view: "papers",
    sidebar: 400,
    collapsed: true,
    split: 0.3,
    panelOpen: true,
    panelHeight: 240,
    panelTab: "output",
    chatSide: true,
    chatWidth: 500,
  };

  it("reads back what was saved, whatever the old key holds", () => {
    const { chatSide: _, ...rest } = saved;
    expect(parseLayout(JSON.stringify(saved), '{"layout":"pdf","sidebar":300}')).toEqual({ ...rest, chatOpen: true });
  });

  it("lets go of the chat column an earlier version left open: the chat opens in a tab", () => {
    expect(parseLayout('{"chatOpen":true}').chatOpen).toBe(false);
    expect(parseLayout('{"chatSide":true}').chatOpen).toBe(true);
  });

  it("uses the old layout only when there is no new one", () => {
    expect(parseLayout(null, '{"layout":"pdf","sidebar":300}')).toMatchObject({ layout: "pdf", sidebar: 300 });
    expect(parseLayout("broken", '{"layout":"pdf"}')).toMatchObject({ layout: "pdf" });
    expect(parseLayout("{}", '{"layout":"pdf"}')).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
  });

  it("replaces bad fields one by one, and a view that isn't on offer", () => {
    const bad = { view: "outline", sidebar: "x", collapsed: 1, split: null, panelOpen: "yes", panelHeight: 5, panelTab: "log", chatSide: 1, chatWidth: 9999 };
    expect(parseLayout(JSON.stringify({ ...saved, ...bad }))).toMatchObject({ ...DEFAULT_LAYOUT, layout: "code", panelHeight: 100, chatWidth: 640 });
    expect(parseLayout(JSON.stringify({ ...saved, view: "extensions" })).view).toBe("explorer");
  });
});

describe("fitColumns", () => {
  const fit = (width: number, over: Partial<FitState> = {}) => fitColumns(width, { ...DEFAULT_LAYOUT, ...over });
  const all = { chatOpen: true };
  const total = (c: Columns) => c.activity + c.sidebar + c.editor + c.pdf + c.chat;

  it("gives everything its own width at 1920", () => {
    expect(fit(1920, all)).toEqual({ activity: 52, sidebar: 272, editor: 702, pdf: 574, chat: 320 });
    expect(fit(1920)).toEqual({ activity: 52, sidebar: 272, editor: 878, pdf: 718, chat: 0 });
  });

  it("shows everything at 1200, with the chat narrowed first and then the side bar", () => {
    expect(fit(1200)).toEqual({ activity: 52, sidebar: 272, editor: 482, pdf: 394, chat: 0 });
    expect(fit(1200, all)).toEqual({ activity: 52, sidebar: 272, editor: 320, pdf: 280, chat: 276 });
    expect(fit(1200, { ...all, sidebar: 400, chatWidth: 500 })).toEqual({ activity: 52, sidebar: 288, editor: 320, pdf: 280, chat: 260 });
  });

  it("drops only the chat at 860, the smallest window", () => {
    expect(fit(860, all)).toEqual({ activity: 52, sidebar: 208, editor: 320, pdf: 280, chat: 0 });
    expect(fit(860)).toEqual(fit(860, all));
  });

  it("keeps the chat at 860 when something else is closed", () => {
    expect(fit(860, { ...all, layout: "code" })).toEqual({ activity: 52, sidebar: 228, editor: 320, pdf: 0, chat: 260 });
    expect(fit(860, { ...all, layout: "pdf" })).toEqual({ activity: 52, sidebar: 268, editor: 0, pdf: 280, chat: 260 });
    expect(fit(860, { ...all, layout: "code", collapsed: true })).toEqual({ activity: 52, sidebar: 0, editor: 488, pdf: 0, chat: 320 });
  });

  it("gives way in order as the window narrows: chat, side bar, PDF", () => {
    const shown = (w: number) => (["chat", "sidebar", "pdf", "editor", "activity"] as const).filter((k) => fit(w, all)[k] > 0);
    expect(shown(1112)).toEqual(["chat", "sidebar", "pdf", "editor", "activity"]);
    expect(shown(1111)).toEqual(["sidebar", "pdf", "editor", "activity"]);
    expect(shown(852)).toEqual(["sidebar", "pdf", "editor", "activity"]);
    expect(shown(851)).toEqual(["pdf", "editor", "activity"]);
    expect(shown(652)).toEqual(["pdf", "editor", "activity"]);
    expect(shown(651)).toEqual(["editor", "activity"]);
  });

  it("keeps the part that was asked for and lets the others go", () => {
    // 52 + 320 + 280 + 260 is more than 860, so the PDF goes as well as the side bar.
    expect(fit(860, { ...all, asked: "chat" })).toEqual({ activity: 52, sidebar: 0, editor: 488, pdf: 0, chat: 320 });
    expect(fit(1000, { ...all, asked: "chat" })).toEqual({ activity: 52, sidebar: 0, editor: 345, pdf: 283, chat: 320 });
    expect(fit(800, { ...all, asked: "sidebar" })).toEqual({ activity: 52, sidebar: 272, editor: 476, pdf: 0, chat: 0 });
  });

  it("never lets the document or the activity bar go", () => {
    for (const asked of [null, "chat", "sidebar"] as const) {
      expect(fit(300, { ...all, asked })).toEqual({ activity: 52, sidebar: 0, editor: 248, pdf: 0, chat: 0 });
      expect(fit(300, { ...all, asked, layout: "pdf" })).toEqual({ activity: 52, sidebar: 0, editor: 0, pdf: 248, chat: 0 });
    }
  });

  it("fills the window exactly and keeps every column usable, at any width and with any prefs", () => {
    for (let width = 860; width <= 2600; width += 37) {
      for (const layout of ["split", "code", "pdf"] as Layout[]) {
        for (const sidebar of [200, 272, 520]) {
          for (const split of [0.2, 0.55, 0.8]) {
            for (const asked of [null, "chat", "sidebar"] as const) {
              const c = fit(width, { layout, sidebar, split, asked, chatOpen: true, chatWidth: 640 });
              expect(total(c)).toBe(width);
              expect(c.activity).toBe(52);
              expect(c.sidebar === 0 || c.sidebar >= SIDEBAR_MIN).toBe(true);
              expect(c.chat === 0 || c.chat >= CHAT_MIN).toBe(true);
              expect(c.editor === 0 || c.editor >= EDITOR_MIN).toBe(true);
              expect(c.pdf === 0 || c.pdf >= PDF_MIN).toBe(true);
              expect(c.editor > 0).toBe(layout !== "pdf");
            }
          }
        }
      }
    }
  });

  it("doesn't change the prefs it is given", () => {
    const prefs = Object.freeze({ ...DEFAULT_LAYOUT, chatOpen: true });
    fitColumns(860, prefs);
    expect(prefs).toMatchObject({ chatOpen: true, chatWidth: 320, sidebar: 272, layout: "split" });
  });
});

describe("fitPanel", () => {
  it("leaves some of the editor above the panel in a low window", () => {
    expect(fitPanel(540, 172)).toBe(172);
    expect(fitPanel(540, 600)).toBe(346);
    expect(fitPanel(1080, 600)).toBe(600);
    expect(fitPanel(200, 600)).toBe(100);
  });
});

describe("side bar", () => {
  it("clicking the view that shows hides the side bar; clicking any view brings it back", () => {
    state().clickView("search");
    expect(state()).toMatchObject({ view: "search", collapsed: false });
    state().clickView("search");
    expect(state()).toMatchObject({ view: "search", collapsed: true });
    state().clickView("history");
    expect(state()).toMatchObject({ view: "history", collapsed: false });
    state().toggleSidebar();
    state().clickView("history");
    expect(state()).toMatchObject({ view: "history", collapsed: false });
  });

  it("showView never hides it, and ignores a view that isn't on offer", () => {
    state().showView("tasks");
    state().showView("tasks");
    expect(state()).toMatchObject({ view: "tasks", collapsed: false });
    state().showView("extensions");
    state().clickView("extensions");
    expect(state()).toMatchObject({ view: "tasks", collapsed: false });
  });

  it("toggles, and resizing opens it", () => {
    state().toggleSidebar();
    expect(state().collapsed).toBe(true);
    state().toggleSidebar();
    expect(state().collapsed).toBe(false);
    state().toggleSidebar();
    state().setSidebarWidth(1000, false);
    expect(state()).toMatchObject({ collapsed: false, sidebar: 520 });
  });
});

describe("chat and the PDF", () => {
  it("opens, closes and resizes the chat", () => {
    state().toggleChat();
    expect(state().chatOpen).toBe(true);
    state().setChatOpen(true);
    expect(state().chatOpen).toBe(true);
    state().setChatWidth(10);
    expect(state().chatWidth).toBe(260);
    state().toggleChat();
    expect(state().chatOpen).toBe(false);
  });

  it("sets the layout and the split", () => {
    state().setLayout("pdf");
    state().setSplit(0.95);
    expect(state()).toMatchObject({ layout: "pdf", split: 0.8 });
  });
});

describe("opening a part in a window too narrow for it", () => {
  const columns = () => fitColumns(860, state());
  beforeEach(() => vi.stubGlobal("window", { innerWidth: 860 }));

  it("opening the chat really shows it, and closing it brings the rest back", () => {
    const before = columns();
    state().toggleChat();
    expect(columns()).toMatchObject({ sidebar: 0, pdf: 0 });
    expect(columns().chat).toBeGreaterThan(0);
    state().toggleChat();
    expect(state()).toMatchObject({ chatOpen: false, asked: null });
    expect(columns()).toEqual(before);
  });

  it("the last part asked for wins", () => {
    state().setChatOpen(true);
    state().clickView("explorer");
    expect(state()).toMatchObject({ collapsed: false, chatOpen: true, view: "explorer" });
    expect(columns().sidebar).toBeGreaterThan(0);
    expect(columns().chat).toBe(0);
    // Open in the prefs but not on screen: the button shows it rather than closing it.
    state().toggleChat();
    expect(state().chatOpen).toBe(true);
    expect(columns().chat).toBeGreaterThan(0);
    state().toggleSidebar();
    expect(state().collapsed).toBe(false);
    expect(columns().sidebar).toBeGreaterThan(0);
    state().toggleSidebar();
    expect(state().collapsed).toBe(true);
  });

  it("asking for the PDF puts the usual order back", () => {
    state().setChatOpen(true);
    expect(columns().pdf).toBe(0);
    state().setLayout("split");
    expect(columns()).toMatchObject({ chat: 0, pdf: 280 });
  });

  it("a wide window needs no favours", () => {
    vi.stubGlobal("window", { innerWidth: 1920 });
    state().toggleChat();
    state().showView("search");
    expect(state().asked).toBeNull();
  });
});

describe("panel", () => {
  it("toggles, opens on a tab and resizes", () => {
    state().openPanel("output");
    expect(state()).toMatchObject({ panelOpen: true, panelTab: "output" });
    state().togglePanel();
    expect(state()).toMatchObject({ panelOpen: false, panelTab: "output" });
    state().setPanelHeight(5000);
    expect(state().panelHeight).toBe(600);
  });

  it("opens Problems on the first failure in a row only", () => {
    state().openPanel("output");
    state().togglePanel();
    state().afterCompile("failed");
    expect(state()).toMatchObject({ panelOpen: true, panelTab: "problems" });
    state().togglePanel();
    state().afterCompile("failed");
    expect(state().panelOpen).toBe(false);
    state().afterCompile("success");
    state().afterCompile("failed");
    expect(state().panelOpen).toBe(true);
  });

  it("a later failure doesn't pull the reader away from Output", () => {
    state().openPanel("output");
    state().afterCompile("failed");
    expect(state().panelTab).toBe("problems");
    state().openPanel("output");
    state().afterCompile("failed");
    expect(state().panelTab).toBe("output");
  });

  it("success closes the panel only when the failure opened it", () => {
    state().afterCompile("failed");
    state().afterCompile("success");
    expect(state().panelOpen).toBe(false);

    state().openPanel("problems");
    state().afterCompile("failed");
    state().afterCompile("success");
    expect(state().panelOpen).toBe(true);
    state().togglePanel();

    // Opened by a failure, then used: it is the user's now.
    state().afterCompile("failed");
    state().openPanel("output");
    state().afterCompile("success");
    expect(state()).toMatchObject({ panelOpen: true, panelTab: "output" });
  });

  it("a stopped compile changes nothing and doesn't end the row of failures", () => {
    state().afterCompile("other");
    expect(state().panelOpen).toBe(false);
    state().afterCompile("failed");
    state().togglePanel();
    state().afterCompile("other");
    state().afterCompile("failed");
    expect(state().panelOpen).toBe(false);
  });

  it("another project starts a new row and leaves the last one's Problems behind", () => {
    state().afterCompile("failed");
    state().resetCompileStreak();
    expect(state().panelOpen).toBe(false);
    state().afterCompile("failed");
    expect(state().panelOpen).toBe(true);
    reset();
    state().openPanel("output");
    state().resetCompileStreak();
    expect(state().panelOpen).toBe(true);
  });
});

describe("saving", () => {
  const store = new Map<string, string>();
  const saved = () => JSON.parse(store.get(LAYOUT_V2_KEY)!);
  const OLD = JSON.stringify({ layout: "code", sidebar: 320, collapsed: true, sidebarTab: "search", rightTab: "log", split: 0.6 });
  const fresh = async () => (await import("./layoutStore")).useLayout;
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.resetModules();
  });

  it("starts from the old layout, saves under the new key and never touches the old one", async () => {
    store.set(LAYOUT_KEY, OLD);
    const layout = await fresh();
    expect(layout.getState()).toMatchObject({ layout: "code", sidebar: 320, collapsed: true, view: "search", panelOpen: true, panelTab: "output", split: 0.6 });
    expect(store.has(LAYOUT_V2_KEY)).toBe(false);
    const s = layout.getState();
    s.showView("papers");
    s.setLayout("split");
    s.openPanel("problems");
    expect(store.get(LAYOUT_KEY)).toBe(OLD);
    expect(Object.keys(saved()).sort()).toEqual(Object.keys(DEFAULT_LAYOUT).map((k) => (k === "chatOpen" ? "chatSide" : k)).sort());

    s.showView("papers");
    vi.resetModules();
    expect((await fresh()).getState()).toMatchObject({ view: "papers", layout: "split", sidebar: 320, collapsed: false });
  });

  it("writes a drag on release, not while it moves", async () => {
    const s = (await fresh()).getState();
    s.toggleChat();
    for (const persist of [false, true]) {
      s.setSidebarWidth(400, persist);
      s.setSplit(0.4, persist);
      s.setPanelHeight(300, persist);
      s.setChatWidth(500, persist);
      const sizes = { sidebar: 400, split: 0.4, panelHeight: 300, chatWidth: 500 };
      if (persist) expect(saved()).toMatchObject(sizes);
      else expect(saved()).toMatchObject({ sidebar: 272, split: 0.55, panelHeight: 172, chatWidth: 320 });
    }
  });

  it("doesn't remember a panel that only a failure opened, or what a narrow window hid", async () => {
    vi.stubGlobal("window", { innerWidth: 860 });
    const s = (await fresh()).getState();
    s.afterCompile("failed");
    s.setChatOpen(true);
    expect(saved()).toMatchObject({ panelOpen: false, chatSide: true, collapsed: false, layout: "split" });
    expect(saved()).not.toHaveProperty("asked");
    s.openPanel("problems");
    expect(saved().panelOpen).toBe(true);
  });

  it("works without storage", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    const layout = await fresh();
    layout.getState().showView("history");
    expect(layout.getState()).toMatchObject({ view: "history", sidebar: 272 });
  });
});
