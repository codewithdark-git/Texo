// What the parts that follow background tasks and the chat share:
// `show("chat" | "agents")` opens that editor tab, how much each task shows
// (Summary or Detailed, remembered), and which tasks finished while you could
// see neither the task list nor the task's own tab. Seeing the list (the side
// bar's, or the tab) clears them all; a task's own tab clears that one.

import { create } from "zustand";
import { filesToReview, type RunStatus, type RunSummary } from "../../lib/agentsApi";
import { partOnScreen, useLayout } from "../../workspace/layoutStore";
import { openChatTab, runIdOf, runTabId, useAiTabs, type AiTabId } from "../tabs/aiTabsStore";
import { useRunFocus } from "../agents/focusStore";

export type AiTab = "chat" | "agents";
/** How much a run card shows: phases and the live line, or also the plan, steps and lanes. */
export type Density = "summary" | "detailed";

/** Kept from the old right-hand panel, so a saved density still reads. */
export const DENSITY_KEY = "texo.aiPanel.density";

/** A saved density, or Summary. */
export function parseDensity(raw: string | null): Density {
  return raw === "detailed" ? "detailed" : "summary";
}

function loadDensity(): Density {
  try {
    return parseDensity(localStorage.getItem(DENSITY_KEY));
  } catch {
    return "summary";
  }
}

/** Statuses after which a run needs nothing more from the agent (it finished, failed or wants the user). */
const SETTLED: RunStatus[] = ["awaiting_review", "awaiting_input", "done", "failed", "interrupted"];
const WORKING: RunStatus[] = ["queued", "running"];

/** True when a run just went from working to a state the user should look at (not when the user stopped it). */
export function justFinished(before: RunStatus | undefined, after: RunStatus): boolean {
  // A run first seen already settled (e.g. listed on start) isn't news.
  return before !== undefined && WORKING.includes(before) && SETTLED.includes(after);
}

/** Plain words for the finish toast. */
export function finishText(run: Pick<RunSummary, "title" | "status" | "pendingFiles">): string {
  const title = run.title.trim() || "The agent";
  switch (run.status) {
    case "awaiting_review":
      return `${title}: done. ${filesToReview(run.pendingFiles)}.`;
    case "awaiting_input":
      return `${title} is waiting for you.`;
    case "failed":
    case "interrupted":
      return `${title} didn't finish.`;
    default:
      return `${title}: done.`;
  }
}

/** True while the user can see this tab in the editor area. */
export function tabInView(tab: AiTabId): boolean {
  return useAiTabs.getState().active === tab && useLayout.getState().layout !== "pdf";
}

/** True while a list of tasks is on screen: the side bar's, or the tab. */
export function tasksInView(): boolean {
  const layout = useLayout.getState();
  return tabInView("agents") || (layout.view === "tasks" && partOnScreen("sidebar", layout));
}

interface AiPanelStore {
  density: Density;
  setDensity: (density: Density) => void;
  /** Background runs that finished since a list of tasks was last in view. */
  badge: number;
  /** The runs counted in the badge, oldest first; opening one's tab takes it off. */
  unseen: string[];
  /** Last status seen per run id, to notice transitions. */
  seen: Record<string, RunStatus>;
  /** Opens the Chat or Agents editor tab, or brings it forward. */
  show: (tab: AiTab) => void;
  /** Set when something asks for the list of chats; the chat on screen opens it and clears this. */
  chatListWanted: boolean;
  askForChatList: () => void;
  /** Feeds a run update; returns true when it counts as a background finish (badge raised). */
  noteRun: (run: Pick<RunSummary, "id" | "status"> & { kind?: string }) => boolean;
  clearBadge: () => void;
}

/** True while show("agents") opens the tab: the badge then waits to see whether a run tab takes its place. */
let openingAgents = false;

export const useAiPanel = create<AiPanelStore>((set, get) => ({
  density: loadDensity(),
  setDensity: (density) => {
    set({ density });
    try {
      localStorage.setItem(DENSITY_KEY, density);
    } catch {
      // Remembered for this session only.
    }
  },
  badge: 0,
  unseen: [],
  seen: {},
  show: (tab) => {
    if (tab === "agents") {
      // Many callers ask for a run's tab right after; that tab then takes the
      // Agents tab's place, and the finishes counted are still unseen. So the
      // badge clears once this task is over, if the Agents tab is in view.
      openingAgents = true;
      try {
        useAiTabs.getState().openAgents();
      } finally {
        openingAgents = false;
      }
      queueMicrotask(() => {
        if (tabInView("agents") && get().badge) get().clearBadge();
      });
    } else openChatTab();
  },
  chatListWanted: false,
  askForChatList: () => set({ chatListWanted: true }),
  noteRun: (run) => {
    const before = get().seen[run.id];
    const finished = justFinished(before, run.status);
    // A finish isn't news while the list or the run's own tab is on screen.
    const raise = finished && !tasksInView() && !tabInView(runTabId(run.id)) && !(run.kind === "paper" && tabInView("paper"));
    set((s) => {
      const seen = { ...s.seen, [run.id]: run.status };
      // Finishing again (say, after a reply) counts the run once.
      if (!raise || s.unseen.includes(run.id)) return { seen };
      return { seen, badge: s.badge + 1, unseen: [...s.unseen, run.id] };
    });
    return raise;
  },
  clearBadge: () => set({ badge: 0, unseen: [] }),
}));

// Bringing the Agents tab forward counts as seeing the finishes.
useAiTabs.subscribe((s, prev) => {
  if (openingAgents) return;
  if (s.active === "agents" && prev.active !== "agents" && useAiPanel.getState().badge) useAiPanel.getState().clearBadge();
  // Bringing a finished run's own tab forward counts as seeing that run.
  const runId = s.active && s.active !== prev.active ? runIdOf(s.active) : null;
  if (runId) seeRun(runId);
});

// So does opening the side bar's list.
useLayout.subscribe((s, prev) => {
  if ((s.view !== prev.view || s.collapsed !== prev.collapsed) && useAiPanel.getState().badge && tasksInView()) useAiPanel.getState().clearBadge();
});

/** Takes one run off the badge (its tab came forward). */
export function seeRun(runId: string) {
  const { unseen, badge } = useAiPanel.getState();
  if (!unseen.includes(runId)) return;
  useAiPanel.setState({ unseen: unseen.filter((id) => id !== runId), badge: Math.max(0, badge - 1) });
}

/** Opens a run's tab and counts the run as seen (its tab may already have been the active one, behind the PDF). */
export function openRunTab(runId: string) {
  useRunFocus.getState().focus(runId);
  seeRun(runId);
}
