// Closing the window or a project: what is asked, in which order, and that it
// always ends.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  active: vi.fn((): Promise<unknown> => Promise.resolve([])),
  stopAll: vi.fn((_: string | null): Promise<unknown> => Promise.resolve(0)),
  closeSeen: vi.fn(() => Promise.resolve()),
  destroy: vi.fn(() => Promise.resolve()),
  onClose: null as null | ((e: { preventDefault: () => void }) => Promise<void>),
}));
vi.mock("../lib/taskApi", () => ({ taskApi: h }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: async (cb: typeof h.onClose) => void (h.onClose = cb), destroy: h.destroy }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
// No document in a server render: the frame of a dialog is drawn as a plain box.
vi.mock("../components/Dialog", () => ({
  Modal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { title }, children as never),
  Button: ({ children, autoFocus, variant }: { children: unknown; autoFocus?: boolean; variant?: string }) =>
    createElement("button", { "data-focus": autoFocus ? "yes" : undefined, "data-variant": variant }, children as never),
}));

import { useRuns } from "../ai/agents/runsStore";
import type { RunSummary } from "../lib/agentsApi";
import { useApp } from "../store";
import { CloseQuestion } from "./CloseDialog";
import { ASK_TASKS_MS, guardWindowClose, mayClose, mayCloseTab, SAVE_MS, saveWith, STOP_MS, useClosing, type CloseChoice, type CloseView } from "./closeGuard";

const run = (id: string, project: string, status = "running") => ({ id, project, status, title: `Task ${id}` }) as RunSummary;
const save = vi.fn(async (_ms: number, _scope: string): Promise<{ path: string; reason: string }[]> => []);
const discard = vi.fn();
const view = () => useClosing.getState().view;
const choose = (c: CloseChoice) => useClosing.getState().choose(c);
const asked = (kind: CloseView["kind"]) => vi.waitFor(() => expect(view()?.kind).toBe(kind));
const never = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.resetAllMocks();
  save.mockResolvedValue([]);
  h.active.mockResolvedValue([]);
  h.stopAll.mockResolvedValue(0);
  h.closeSeen.mockResolvedValue(undefined);
  h.destroy.mockResolvedValue(undefined);
  saveWith({ save, discard });
  useRuns.setState({ runs: {} });
});
afterEach(() => vi.useRealTimers());

describe("closing", () => {
  it("saves and closes without a question when nothing is in the way", async () => {
    expect(await mayClose(null)).toBe(true);
    // Once more at the end: typing goes on while the tasks are looked up.
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]).toEqual([SAVE_MS, "app"]);
    expect(view()).toBeNull();
  });

  it("asks about what was typed while the tasks were looked up and couldn't be saved", async () => {
    let answer = (_: unknown) => {};
    h.active.mockReturnValue(new Promise((r) => (answer = r)));
    const closing = mayClose(null);
    await vi.waitFor(() => expect(h.active).toHaveBeenCalled());
    save.mockResolvedValueOnce([{ path: "late.tex", reason: "The disk is full." }]);
    answer([]);
    await asked("unsaved");
    expect(view()).toMatchObject({ files: [{ path: "late.tex" }] });
    choose("stay");
    expect(await closing).toBe(false);
  });

  it("asks before a tab closes over text that couldn't be saved, and only about that", async () => {
    const files = [{ path: "main.tex", reason: "The disk is full." }];
    const again = vi.fn(async () => files);
    let closing = mayCloseTab(files, again);
    expect(view()).toEqual({ kind: "unsaved", scope: "tab", files });
    expect(again).not.toHaveBeenCalled();
    choose("retry");
    await vi.waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    await asked("unsaved");
    // The window's cross opens no second question over it.
    expect(await mayClose(null)).toBe(false);
    choose("stay");
    expect(await closing).toBe(false);

    closing = mayCloseTab(files, again);
    choose("discard");
    expect(await closing).toBe(true);
    expect(save).not.toHaveBeenCalled();
    // Only the tab's file is given up, not the project's.
    expect(discard).not.toHaveBeenCalled();
    expect(view()).toBeNull();
  });

  it("names the files that couldn't be saved, and tries again", async () => {
    save.mockResolvedValueOnce([{ path: "main.tex", reason: "The disk is full." }]);
    const closing = mayClose(null);
    await asked("unsaved");
    expect(view()).toEqual({ kind: "unsaved", scope: "app", files: [{ path: "main.tex", reason: "The disk is full." }] });
    // The tasks are only asked about once the files are settled.
    expect(h.active).not.toHaveBeenCalled();
    choose("retry");
    expect(await closing).toBe(true);
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("stays, or closes without them, as told", async () => {
    save.mockResolvedValue([{ path: "main.tex", reason: "x" }]);
    let closing = mayClose("C:/a");
    await asked("unsaved");
    choose("stay");
    expect(await closing).toBe(false);
    expect(discard).not.toHaveBeenCalled();
    closing = mayClose("C:/a");
    await asked("unsaved");
    choose("discard");
    expect(await closing).toBe(true);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it("doesn't give files up before the tasks question is answered too", async () => {
    save.mockResolvedValue([{ path: "main.tex", reason: "x" }]);
    h.active.mockResolvedValue([run("1", "C:/a")]);
    const closing = mayClose("C:/a");
    await asked("unsaved");
    choose("discard");
    await asked("tasks");
    choose("stay");
    expect(await closing).toBe(false);
    expect(discard).not.toHaveBeenCalled();
  });

  it("the window asks about every project's tasks, a project about its own", async () => {
    h.active.mockResolvedValue([run("1", "C:\\a"), run("2", "C:/b", "queued")]);
    let closing = mayClose(null);
    await asked("tasks");
    expect(view()).toMatchObject({ scope: "app", tasks: [{ id: "1" }, { id: "2" }] });
    choose("stay");
    expect(await closing).toBe(false);
    expect(h.stopAll).not.toHaveBeenCalled();

    closing = mayClose("C:/a");
    await asked("tasks");
    expect(view()).toMatchObject({ scope: "project", tasks: [{ id: "1" }] });
    choose("stop");
    expect(await closing).toBe(true);
    expect(h.stopAll).toHaveBeenCalledWith("C:/a");
    // Saved again: the files may have changed while the question was open.
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("can close a project and let its tasks go on", async () => {
    h.active.mockResolvedValue([run("1", "C:/a")]);
    const closing = mayClose("C:/a");
    await asked("tasks");
    choose("letRun");
    expect(await closing).toBe(true);
    expect(h.stopAll).not.toHaveBeenCalled();
  });

  it("asks once: closing again while a question is open changes nothing", async () => {
    h.active.mockResolvedValue([run("1", "C:/a")]);
    const closing = mayClose(null);
    await asked("tasks");
    const before = view();
    expect(await mayClose(null)).toBe(false);
    expect(view()).toBe(before);
    choose("stay");
    expect(await closing).toBe(false);
    // And after the answer it can be asked anew.
    h.active.mockResolvedValue([]);
    expect(await mayClose(null)).toBe(true);
  });

  it("ends even if the backend never answers", async () => {
    vi.useFakeTimers();
    save.mockImplementation(never);
    h.active.mockImplementation(never);
    h.stopAll.mockImplementation(never);
    useRuns.setState({ runs: { "1": run("1", "C:/a"), "2": run("2", "C:/a", "done") } });
    const closing = mayClose(null);
    await vi.advanceTimersByTimeAsync(500);
    expect(view()).toMatchObject({ kind: "busy" });
    await vi.advanceTimersByTimeAsync(SAVE_MS + 1000);
    expect(view()?.kind).toBe("unsaved");
    choose("discard");
    await vi.advanceTimersByTimeAsync(ASK_TASKS_MS);
    // What the window knows itself stands in for the answer.
    expect(view()).toMatchObject({ kind: "tasks", tasks: [{ id: "1" }] });
    choose("stop");
    await vi.advanceTimersByTimeAsync(STOP_MS);
    expect(await closing).toBe(true);
    expect(view()).toBeNull();
  });

  it("holds the window until it may close, then closes it", async () => {
    guardWindowClose();
    const event = { preventDefault: vi.fn() };
    h.active.mockResolvedValue([run("1", "C:/a")]);
    const first = h.onClose!(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(h.closeSeen).toHaveBeenCalledTimes(1);
    await asked("tasks");
    // Pressing the cross again opens no second question.
    await h.onClose!(event);
    expect(h.closeSeen).toHaveBeenCalledTimes(2);
    expect(h.destroy).not.toHaveBeenCalled();
    choose("stop");
    await first;
    expect(h.stopAll).toHaveBeenCalledWith(null);
    expect(h.destroy).toHaveBeenCalledTimes(1);
  });
});

describe("the question", () => {
  const draw = (v: CloseView) => renderToStaticMarkup(createElement(CloseQuestion, { view: v })).replace(/&#x27;/g, "'");
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);

  it("for the window: what is running and where, and that it can't go on", () => {
    useApp.setState({ projects: [{ path: "C:/a", name: "Sparse routing" }] as never });
    const html = draw({ kind: "tasks", scope: "app", tasks: [run("1", "C:/a"), run("2", "C:/papers/thesis", "awaiting_input")] });
    expect(html).toContain("Close Texo while 2 tasks are running?");
    expect(html).toContain("Task 1</div>");
    expect(html).toContain("Working, Sparse routing");
    expect(html).toContain("Waiting for you, thesis");
    expect(html).toContain("If you close it, they stop, and they can't continue later. Changes they have made so far are kept for you to review.");
    expect(buttons(html)).toEqual(["Stop tasks and close", "Keep working"]);
    expect(html).toMatch(/data-focus="yes" data-variant="primary">Keep working/);
  });

  it("for a project: that its tasks go on unless you stop them", () => {
    const html = draw({ kind: "tasks", scope: "project", tasks: [run("1", "C:/a")] });
    expect(html).toContain("Close this project while a task is running?");
    expect(html).toContain("Closing the project doesn't stop it: tasks go on while Texo is open. If you stop it, it can't continue later. Changes it has made so far");
    expect(buttons(html)).toEqual(["Close project", "Stop task and close", "Keep working"]);
  });

  it("for unsaved files: which, why, and what is lost", () => {
    const html = draw({ kind: "unsaved", scope: "app", files: [{ path: "main.tex", reason: "The disk is full." }] });
    expect(html).toContain("A file couldn't be saved");
    expect(html).toMatch(/main\.tex<\/div><div[^>]*>The disk is full\./);
    expect(buttons(html)).toEqual(["Close without saving", "Try again", "Keep working"]);
    const many = draw({ kind: "unsaved", scope: "project", files: Array.from({ length: 8 }, (_, i) => ({ path: `${i}.tex`, reason: "x" })) });
    expect(many).toContain("8 files couldn't be saved");
    expect(many).toContain("and 2 more");
    const tab = draw({ kind: "unsaved", scope: "tab", files: [{ path: "main.tex", reason: "x" }] });
    expect(tab).toContain("If you close its tab now, your last changes to it are lost.");
  });
});
