// Where the news about background tasks goes: a toast, or a Windows
// notification while another window is in front.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  return { notify: vi.fn(async (_run: unknown, _state: string) => true), toast: vi.fn() };
});
vi.mock("../../lib/taskApi", () => ({ taskApi: { notify: h.notify, onNotificationClicked: async () => () => {} } }));
vi.mock("../../ui", async (original) => ({ ...(await original<object>()), toast: h.toast }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

import type { RunStatus, RunSummary } from "../../lib/agentsApi";
import { getTaskNotify, setTaskNotify } from "../../lib/taskNotify";
import { useApp } from "../../store";
import { DEFAULT_LAYOUT, useLayout } from "../../workspace/layoutStore";
import { useAiTabs } from "../tabs/aiTabsStore";
import { useAiPanel } from "./aiPanelStore";
import { forgetWantedTask, openTask, openWantedTask } from "./openTask";
import { SETTLE_MS, taskNews, taskState } from "./runWatcher";

const run = (status: RunStatus, over: Partial<RunSummary> = {}) => ({ id: "r1", project: "C:/a", title: "Fix errors", status, pendingFiles: 0, ...over }) as RunSummary;

let inFront: boolean;
let open: string | null;
const watch = () => taskNews({ project: () => open, inFront: () => inFront });
const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.notify.mockResolvedValue(true);
  setTaskNotify(true);
  inFront = false;
  open = "C:/a";
  useAiPanel.setState({ badge: 0, unseen: [], seen: {} });
  useAiTabs.getState().reset();
  useLayout.setState({ ...DEFAULT_LAYOUT, asked: null });
  useApp.setState({ openProject: null, projects: [{ path: "C:/a", name: "A" }, { path: "C:/b", name: "Thesis" }] as never });
});
afterEach(() => vi.useRealTimers());

describe("news of a task", () => {
  it("is a notification while Texo isn't in front, and no toast as well", async () => {
    const note = watch();
    note(run("running"));
    note(run("awaiting_review"));
    expect(h.notify).not.toHaveBeenCalled();
    await settle();
    expect(h.notify.mock.calls).toEqual([[run("awaiting_review"), "review"]]);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("is a toast while Texo is in front, with the setting off, or when Windows shows nothing", async () => {
    const finish = async () => {
      useAiPanel.setState({ seen: {} });
      const note = watch();
      note(run("running"));
      note(run("done"));
      await settle();
    };
    inFront = true;
    await finish();
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenLastCalledWith("Fix errors: done.", "info", expect.objectContaining({ label: "Open" }));
    inFront = false;
    setTaskNotify(false);
    await finish();
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledTimes(2);
    setTaskNotify(true);
    h.notify.mockRejectedValueOnce("no");
    await finish();
    h.notify.mockResolvedValueOnce(false);
    await finish();
    expect(h.toast).toHaveBeenCalledTimes(4);
  });

  it("comes once, for how the task really came out", async () => {
    const note = watch();
    note(run("running"));
    note(run("awaiting_review"));
    note(run("done"));
    await settle();
    expect(h.notify.mock.calls.map((c) => c[1])).toEqual(["finished"]);
  });

  it("says nothing of a task you stopped, one that was over already, or one that went on", async () => {
    const note = watch();
    note(run("running"));
    note(run("cancelled"));
    note(run("done", { id: "r2" }));
    note(run("running", { id: "r3" }));
    note(run("awaiting_input", { id: "r3" }));
    note(run("running", { id: "r3" }));
    await settle();
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("covers other projects, and the projects list", async () => {
    inFront = true;
    const note = watch();
    note(run("running", { project: "C:/b" }));
    note(run("failed", { project: "C:/b" }));
    open = null;
    note(run("running", { id: "r2" }));
    note(run("done", { id: "r2" }));
    await settle();
    expect(h.toast.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ["Fix errors didn't finish. (Thesis)", "error"],
      ["Fix errors: done. (A)", "info"],
    ]);
    // Another project's task is not counted on this one's activity bar.
    expect(useAiPanel.getState().badge).toBe(0);
  });

  it("opens the task in its own project, also when another one is open by the time Open is pressed", async () => {
    const show = vi.fn();
    const before = useApp.getState().open;
    useApp.setState({ openProject: { path: "C:/a" }, open: show } as never);
    inFront = true;
    const note = watch();
    note(run("running"));
    note(run("done"));
    await settle();
    useApp.setState({ openProject: { path: "C:/b" } } as never);
    h.toast.mock.calls[0][2].run();
    expect(useAiTabs.getState().tabs).toEqual([]);
    expect(show).toHaveBeenCalledWith({ path: "C:/a", name: "A" });
    useApp.setState({ open: before });
    forgetWantedTask();
  });

  it("has a state for every way a task can come to rest", () => {
    expect((["awaiting_input", "awaiting_review", "done", "failed", "interrupted"] as const).map(taskState)).toEqual(["needsYou", "review", "finished", "failed", "failed"]);
  });

  it("is on unless turned off", () => {
    setTaskNotify(false);
    expect(getTaskNotify()).toBe(false);
    setTaskNotify(true);
    expect(getTaskNotify()).toBe(true);
  });
});

describe("opening a task from outside", () => {
  beforeEach(() => forgetWantedTask());

  it("shows its tab when its project is open", () => {
    useApp.setState({ openProject: { path: "C:/a" } as never });
    useAiTabs.setState({ projectKey: "a" });
    openTask("C:\\a", "r1");
    expect(useAiTabs.getState().active).toBe("run:r1");
  });

  it("opens its project first, and the task once the tabs are back", () => {
    const opened = vi.fn();
    useApp.setState({ open: opened });
    openTask("C:/b", "r7");
    expect(opened).toHaveBeenCalledWith({ path: "C:/b", name: "Thesis" });
    expect(useAiTabs.getState().active).toBeNull();
    openWantedTask("C:/b");
    expect(useAiTabs.getState().active).toBe("run:r7");
    // Once only.
    useAiTabs.getState().reset();
    openWantedTask("C:/b");
    expect(useAiTabs.getState().active).toBeNull();
  });

  it("doesn't open it in another project, nor after the user stayed", () => {
    useApp.setState({ open: vi.fn() });
    openTask("C:/b", "r7");
    openWantedTask("C:/a");
    openTask("C:/b", "r7");
    forgetWantedTask();
    openWantedTask("C:/b");
    expect(useAiTabs.getState().active).toBeNull();
    openTask("C:/gone", "r7");
    expect(h.toast).toHaveBeenCalledWith("That task's project isn't in your list any more.", "info");
  });
});
