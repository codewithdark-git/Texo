// Which project shows, and which the app says is open, after the question
// about closing the first one.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ mayClose: vi.fn((_: string): Promise<boolean> => Promise.resolve(true)), openWanted: vi.fn(), forget: vi.fn() }));
vi.mock("./closeGuard", () => ({ mayClose: h.mayClose }));
vi.mock("../ai/panel/openTask", () => ({ openWantedTask: h.openWanted, forgetWantedTask: h.forget }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

import { useApp } from "../store";
import { switchProject } from "./switchProject";

const p = (name: string) => ({ path: `C:/${name}`, name }) as never;
const [a, b, c] = [p("a"), p("b"), p("c")];
const openProject = () => useApp.getState().openProject;
const show = vi.fn();
let answer: (yes: boolean) => void;

beforeEach(() => {
  vi.clearAllMocks();
  h.mayClose.mockImplementation(() => new Promise((r) => (answer = r)));
});
const ask = (project: never) => {
  useApp.setState({ openProject: project });
  return switchProject(a, project, show);
};

describe("switching projects", () => {
  it("shows the one asked for, or stays with both agreeing on the first", async () => {
    let done = ask(b);
    answer(true);
    await done;
    expect(show.mock.calls).toEqual([[b]]);
    expect(openProject()).toBe(b);

    show.mockClear();
    done = ask(b);
    answer(false);
    await done;
    expect(show).not.toHaveBeenCalled();
    expect(openProject()).toBe(a);
    expect(h.forget).toHaveBeenCalledTimes(1);
  });

  it("asks once when a second notification is clicked, and the answer is for the last one", async () => {
    for (const yes of [true, false]) {
      vi.clearAllMocks();
      const first = ask(b);
      const second = ask(c);
      await second;
      expect(h.mayClose).toHaveBeenCalledTimes(1);
      answer(yes);
      await first;
      expect(show.mock.calls).toEqual(yes ? [[c]] : []);
      expect(openProject()).toBe(yes ? c : a);
    }
  });

  it("stays, with the task shown, when the first project was asked for again", async () => {
    const done = ask(b);
    useApp.setState({ openProject: a });
    answer(false);
    await done;
    expect(openProject()).toBe(a);
    expect(h.openWanted).toHaveBeenCalledWith("C:/a");
    expect(h.forget).not.toHaveBeenCalled();
  });

  it("brings nothing back after the project was closed", async () => {
    const done = ask(b);
    useApp.setState({ openProject: null });
    answer(true);
    await done;
    expect(show).not.toHaveBeenCalled();
    expect(openProject()).toBeNull();
  });
});
