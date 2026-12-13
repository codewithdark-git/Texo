// The workspace's layout: which view the side bar shows and how wide it is,
// the editor/PDF split, the bottom panel, and the chat side bar. Remembered
// across sessions under `texo.layout.v2`; a layout saved by 1.2 or 1.3 under
// the old key is read once as the starting point and never written.

import { create } from "zustand";

export type Layout = "split" | "code" | "pdf";

/** The activity bar's views, in order. */
export const VIEWS = ["explorer", "search", "history", "papers", "tasks", "extensions"] as const;
export type View = (typeof VIEWS)[number];

/** The views on offer; Extensions arrives with stage 4. */
export const VISIBLE_VIEWS: readonly View[] = VIEWS.filter((v) => v !== "extensions");

export const PANEL_TABS = ["problems", "output"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

export const LAYOUT_V2_KEY = "texo.layout.v2";
/** Where 1.2 and 1.3 kept the layout. Read only. */
export const LAYOUT_KEY = "texo.layout";

export const ACTIVITY_BAR_WIDTH = 52;
export const TITLE_BAR_HEIGHT = 46;
export const STATUS_BAR_HEIGHT = 28;

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 520;
export const SIDEBAR_DEFAULT = 272;
export const CHAT_MIN = 260;
export const CHAT_MAX = 640;
export const CHAT_DEFAULT = 320;
export const PANEL_MIN = 100;
export const PANEL_MAX = 600;
export const PANEL_DEFAULT = 172;
export const SPLIT_MIN = 0.2;
export const SPLIT_MAX = 0.8;
export const SPLIT_DEFAULT = 0.55;

/** The narrowest the editor and the PDF get before something else gives way. */
export const EDITOR_MIN = 320;
export const PDF_MIN = 280;
/** The editor rows that stay visible above the bottom panel. */
export const EDITOR_MIN_HEIGHT = 120;

export interface LayoutPrefs {
  layout: Layout;
  view: View;
  sidebar: number;
  /** The side bar is hidden; the activity bar always shows. */
  collapsed: boolean;
  split: number;
  panelOpen: boolean;
  panelHeight: number;
  panelTab: PanelTab;
  /** The chat is beside the editor instead of in its tab. */
  chatOpen: boolean;
  chatWidth: number;
}

export const DEFAULT_LAYOUT: LayoutPrefs = {
  layout: "split",
  view: "explorer",
  sidebar: SIDEBAR_DEFAULT,
  collapsed: false,
  split: SPLIT_DEFAULT,
  panelOpen: false,
  panelHeight: PANEL_DEFAULT,
  panelTab: "problems",
  chatOpen: false,
  chatWidth: CHAT_DEFAULT,
};

function clampPx(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)));
}

export const clampSidebar = (width: number) => clampPx(width, SIDEBAR_MIN, SIDEBAR_MAX, SIDEBAR_DEFAULT);
export const clampChat = (width: number) => clampPx(width, CHAT_MIN, CHAT_MAX, CHAT_DEFAULT);
export const clampPanel = (height: number) => clampPx(height, PANEL_MIN, PANEL_MAX, PANEL_DEFAULT);

export function clampSplit(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, ratio));
}

// ---- What fits --------------------------------------------------------------

/** A part that can be open in the prefs and still not fit on screen. */
export type SidePart = "sidebar" | "chat";

/** Each column's width in pixels; 0 means it isn't shown. They add up to the window. */
export interface Columns {
  activity: number;
  sidebar: number;
  editor: number;
  pdf: number;
  chat: number;
}

export type FitState = Pick<LayoutPrefs, "layout" | "sidebar" | "collapsed" | "split" | "chatOpen" | "chatWidth"> & {
  /** The part the user opened when there was no room for it: it gives way last. */
  asked?: SidePart | null;
};

/**
 * What fits in a window this wide. Too narrow for everything: the chat and then
 * the side bar shrink to their smallest, and after that parts go, the chat
 * first, then the side bar, then the PDF. The activity bar and the document
 * (the editor, or the PDF when only it shows) always stay. Splitters are drawn
 * over the column edges, so they take no width here.
 */
export function fitColumns(windowWidth: number, state: FitState): Columns {
  const room = Math.max(0, windowWidth - ACTIVITY_BAR_WIDTH);
  const main = state.layout === "pdf" ? "pdf" : "editor";
  const min = { editor: EDITOR_MIN, pdf: PDF_MIN, sidebar: SIDEBAR_MIN, chat: CHAT_MIN };
  const show = {
    editor: state.layout !== "pdf",
    pdf: state.layout !== "code",
    sidebar: !state.collapsed,
    chat: state.chatOpen,
  };
  const needed = () => (Object.keys(min) as (keyof typeof min)[]).reduce((sum, k) => sum + (show[k] ? min[k] : 0), 0);

  const givesWay: ("chat" | "sidebar" | "pdf")[] = ["chat", "sidebar", "pdf"];
  if (state.asked) givesWay.push(...givesWay.splice(givesWay.indexOf(state.asked), 1));
  for (const part of givesWay) {
    if (needed() <= room) break;
    if (part !== main) show[part] = false;
  }

  let sidebar = show.sidebar ? clampSidebar(state.sidebar) : 0;
  let chat = show.chat ? clampChat(state.chatWidth) : 0;
  const mainMin = (show.editor ? EDITOR_MIN : 0) + (show.pdf ? PDF_MIN : 0);
  let over = sidebar + chat + mainMin - room;
  if (over > 0 && show.chat) {
    const cut = Math.min(over, chat - CHAT_MIN);
    chat -= cut;
    over -= cut;
  }
  if (over > 0 && show.sidebar) sidebar -= Math.min(over, sidebar - SIDEBAR_MIN);

  const rest = room - sidebar - chat;
  let editor = show.editor ? rest : 0;
  if (show.editor && show.pdf) {
    editor = Math.min(rest - PDF_MIN, Math.max(EDITOR_MIN, Math.round(rest * clampSplit(state.split))));
  }
  return { activity: ACTIVITY_BAR_WIDTH, sidebar, editor, pdf: show.pdf ? rest - editor : 0, chat };
}

/** The bottom panel's height in a window this tall, with some of the editor left above it. */
export function fitPanel(windowHeight: number, panelHeight: number): number {
  const room = windowHeight - TITLE_BAR_HEIGHT - STATUS_BAR_HEIGHT - EDITOR_MIN_HEIGHT;
  return Math.max(PANEL_MIN, Math.min(clampPanel(panelHeight), room));
}

// ---- Saved layouts ----------------------------------------------------------

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
const isLayout = (v: unknown): v is Layout => oneOf(["split", "code", "pdf"], v);

/** The saved JSON's object, or null when there is none or it can't be read. */
function readObject(raw: string | null): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The fields every version has saved, with anything unexpected replaced by defaults. */
function readShared(o: Record<string, unknown>) {
  return {
    layout: isLayout(o.layout) ? o.layout : DEFAULT_LAYOUT.layout,
    sidebar: typeof o.sidebar === "number" ? clampSidebar(o.sidebar) : DEFAULT_LAYOUT.sidebar,
    collapsed: typeof o.collapsed === "boolean" ? o.collapsed : DEFAULT_LAYOUT.collapsed,
    split: typeof o.split === "number" ? clampSplit(o.split) : DEFAULT_LAYOUT.split,
  };
}

/** Where a tab of the 1.3 right panel lives now. The PDF is always in its own group. */
function fromRightTab(tab: unknown): Partial<Pick<LayoutPrefs, "view" | "panelOpen" | "panelTab">> {
  if (tab === "history") return { view: "history" };
  if (tab === "issues") return { panelOpen: true, panelTab: "problems" };
  if (tab === "log") return { panelOpen: true, panelTab: "output" };
  return {};
}

/**
 * A layout saved by 1.2 (`{layout, sidebar, split}`) or 1.3 (with `collapsed`,
 * `sidebarTab` and `rightTab`), as today's. A tab that became an editor tab
 * (Papers) falls back to the Explorer and the PDF.
 */
export function migrateLayout(raw: string | null): LayoutPrefs {
  const o = readObject(raw) ?? {};
  // History was a sidebar tab before it moved to the right panel.
  const wasHistory = o.sidebarTab === "history" && !["pdf", "issues", "log"].includes(o.rightTab as string);
  return {
    ...DEFAULT_LAYOUT,
    ...readShared(o),
    view: o.sidebarTab === "search" ? "search" : "explorer",
    ...fromRightTab(wasHistory ? "history" : o.rightTab),
  };
}

/** The layout to start with: the one saved under the new key, else the old one carried over. */
export function parseLayout(raw: string | null, oldRaw: string | null = null): LayoutPrefs {
  const o = readObject(raw);
  if (!o) return migrateLayout(oldRaw);
  return {
    ...readShared(o),
    view: oneOf(VISIBLE_VIEWS, o.view) ? o.view : DEFAULT_LAYOUT.view,
    panelOpen: typeof o.panelOpen === "boolean" ? o.panelOpen : DEFAULT_LAYOUT.panelOpen,
    panelTab: oneOf(PANEL_TABS, o.panelTab) ? o.panelTab : DEFAULT_LAYOUT.panelTab,
    panelHeight: typeof o.panelHeight === "number" ? clampPanel(o.panelHeight) : DEFAULT_LAYOUT.panelHeight,
    // Saved as `chatSide`: the chat opens in a tab now, so the column `chatOpen` left open is let go.
    chatOpen: typeof o.chatSide === "boolean" ? o.chatSide : DEFAULT_LAYOUT.chatOpen,
    chatWidth: typeof o.chatWidth === "number" ? clampChat(o.chatWidth) : DEFAULT_LAYOUT.chatWidth,
  };
}

function load(): LayoutPrefs {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_V2_KEY), localStorage.getItem(LAYOUT_KEY));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

function save(s: LayoutState) {
  const { layout, view, sidebar, collapsed, split, panelOpen, panelHeight, panelTab, chatOpen, chatWidth } = s;
  // A panel that only a failed compile opened isn't the user's choice, so it isn't remembered.
  const prefs = { layout, view, sidebar, collapsed, split, panelOpen: panelOpen && !s.openedByFailure, panelHeight, panelTab, chatSide: chatOpen, chatWidth };
  try {
    localStorage.setItem(LAYOUT_V2_KEY, JSON.stringify(prefs));
  } catch {
    // Remembered for this session only.
  }
}

// ---- Compile ----------------------------------------------------------------

/** What a finished compile asks the layout to show. */
export type CompileOutcome = "failed" | "success" | "other";

type PanelState = Pick<LayoutState, "panelOpen" | "panelTab" | "failing" | "openedByFailure">;

/**
 * The panel after a compile. The first failure in a row shows Problems; later
 * ones leave the panel as the user put it, since saving compiles again and
 * again. A success closes the panel only if a failure opened it.
 */
export function panelAfterCompile(p: PanelState, outcome: CompileOutcome): PanelState {
  if (outcome === "failed" && !p.failing) {
    return { panelOpen: true, panelTab: "problems", failing: true, openedByFailure: !p.panelOpen };
  }
  if (outcome === "success") {
    return { panelOpen: p.panelOpen && !p.openedByFailure, panelTab: p.panelTab, failing: false, openedByFailure: false };
  }
  return { panelOpen: p.panelOpen, panelTab: p.panelTab, failing: p.failing, openedByFailure: p.openedByFailure };
}

/** The prefs plus what only matters while the app runs. */
export interface LayoutState extends LayoutPrefs {
  /** See `FitState.asked`. */
  asked: SidePart | null;
  /** The last compile failed. */
  failing: boolean;
  /** The panel is open only because a compile failed. */
  openedByFailure: boolean;
}

interface LayoutStore extends LayoutState {
  setLayout: (layout: Layout) => void;
  /** Live while dragging (`persist` false), then saved on release. */
  setSidebarWidth: (width: number, persist?: boolean) => void;
  toggleSidebar: () => void;
  /** Shows a view, opening the side bar if needed. */
  showView: (view: View) => void;
  /** An activity bar click: the view already on screen hides the side bar, as in VS Code. */
  clickView: (view: View) => void;
  setSplit: (ratio: number, persist?: boolean) => void;
  togglePanel: () => void;
  openPanel: (tab: PanelTab) => void;
  setPanelHeight: (height: number, persist?: boolean) => void;
  toggleChat: () => void;
  setChatOpen: (open: boolean) => void;
  setChatWidth: (width: number, persist?: boolean) => void;
  /** Applies the compile's panel rule (see `panelAfterCompile`). Never moves focus. */
  afterCompile: (outcome: CompileOutcome) => void;
  /** Another project opened: its first failure counts as the first again. */
  resetCompileStreak: () => void;
}

const windowWidth = () => (typeof window === "undefined" ? Infinity : window.innerWidth || Infinity);

/** Whether a part is really on screen: open in the prefs, and the window has room for it. */
export function partOnScreen(part: SidePart, state: FitState, width = windowWidth()): boolean {
  return fitColumns(width, state)[part] > 0;
}

export const useLayout = create<LayoutStore>((set, get) => {
  const update = (patch: Partial<LayoutState>, persist = true) => {
    set(patch);
    if (persist) save(get());
  };
  /** Opens a part, and makes room for it if the window is too narrow for it as well. */
  const open = (part: SidePart, patch: Partial<LayoutState>) => {
    const fits = partOnScreen(part, { ...get(), ...patch, asked: null });
    update({ ...patch, asked: fits ? null : part });
  };
  const close = (part: SidePart, patch: Partial<LayoutState>) =>
    update({ ...patch, asked: get().asked === part ? null : get().asked });

  return {
    ...load(),
    asked: null,
    failing: false,
    openedByFailure: false,

    setLayout: (layout) => update({ layout, asked: null }),
    setSidebarWidth: (width, persist = true) => update({ sidebar: clampSidebar(width), collapsed: false }, persist),
    toggleSidebar: () => {
      if (partOnScreen("sidebar", get())) close("sidebar", { collapsed: true });
      else open("sidebar", { collapsed: false });
    },
    showView: (view) => {
      if (VISIBLE_VIEWS.includes(view)) open("sidebar", { view, collapsed: false });
    },
    clickView: (view) => {
      if (get().view === view && partOnScreen("sidebar", get())) close("sidebar", { collapsed: true });
      else get().showView(view);
    },
    setSplit: (ratio, persist = true) => update({ split: clampSplit(ratio) }, persist),
    togglePanel: () => update({ panelOpen: !get().panelOpen, openedByFailure: false }),
    openPanel: (panelTab) => update({ panelOpen: true, panelTab, openedByFailure: false }),
    setPanelHeight: (height, persist = true) => update({ panelHeight: clampPanel(height) }, persist),
    toggleChat: () => get().setChatOpen(!partOnScreen("chat", get())),
    setChatOpen: (chatOpen) => (chatOpen ? open("chat", { chatOpen }) : close("chat", { chatOpen })),
    setChatWidth: (width, persist = true) => update({ chatWidth: clampChat(width) }, persist),
    afterCompile: (outcome) => update(panelAfterCompile(get(), outcome), false),
    resetCompileStreak: () => {
      const { panelOpen, openedByFailure } = get();
      update({ failing: false, openedByFailure: false, panelOpen: panelOpen && !openedByFailure }, false);
    },
  };
});
