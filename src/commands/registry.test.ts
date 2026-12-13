import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../ui";
import { allCommands, commandForKey, registerCommands, runCommand, useCommands, type Command } from "./registry";
import { recentCommands, rememberCommand, RECENT_KEY } from "./recent";

const command = (id: string, over: Partial<Command> = {}): Command => ({ id, title: id, run: () => {}, ...over });
const ids = () => allCommands().map((c) => c.id);
const undo: (() => void)[] = [];
const register = (...list: Command[]) => {
  const off = registerCommands(list);
  undo.push(off);
  return off;
};
afterEach(() => {
  for (const off of undo.splice(0)) off();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("registerCommands", () => {
  it("adds in order and takes out only its own", () => {
    const off = register(command("a"), command("b"));
    register(command("c"));
    expect(ids()).toEqual(["a", "b", "c"]);
    off();
    expect(ids()).toEqual(["c"]);
    // Registered again by a remount; the old cleanup running twice leaves it alone.
    register(command("a"));
    off();
    expect(ids()).toEqual(["c", "a"]);
  });

  it("throws on an id that is taken, and adds none of the list", () => {
    register(command("a"));
    expect(() => registerCommands([command("b"), command("a")])).toThrow(/"a" is already registered/);
    expect(() => registerCommands([command("d"), command("d")])).toThrow(/"d"/);
    expect(ids()).toEqual(["a"]);
  });

  it("keeps the first one in the app, and removing the second leaves it", () => {
    vi.stubEnv("MODE", "production");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = vi.fn();
    register(command("a", { run: first }));
    const off = register(command("a"), command("b"));
    expect(ids()).toEqual(["a", "b"]);
    expect(log).toHaveBeenCalledTimes(1);
    off();
    runCommand("a");
    expect(first).toHaveBeenCalledTimes(1);
  });
});

describe("runCommand", () => {
  it("runs it, and says when it can't", () => {
    const run = vi.fn();
    let ready = false;
    register(command("a", { run }), command("b", { run, when: () => ready }));
    expect(runCommand("a")).toBe(true);
    expect(runCommand("nope")).toBe(false);
    expect(runCommand("b")).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    ready = true;
    expect(runCommand("b")).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("says so when the action fails, at once or later", async () => {
    vi.useFakeTimers();
    const toast = vi.spyOn(useUi.getState(), "toast");
    register(
      command("now", { title: "Compile", run: () => { throw new Error("no file"); } }),
      command("later", { title: "Save", run: () => Promise.reject("disk full") }),
    );
    expect(runCommand("now")).toBe(true);
    runCommand("later");
    await vi.advanceTimersByTimeAsync(0);
    expect(toast.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ["Compile didn't work: no file", "error"],
      ["Save didn't work: disk full", "error"],
    ]);
    vi.useRealTimers();
  });
});

describe("commandForKey", () => {
  const e = { key: "B", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };

  it("finds the command that can run now", () => {
    let chapter = false;
    register(command("x", { keys: "Ctrl+Shift+B", when: () => chapter }), command("y", { keys: "Ctrl+Shift+B / F9" }), command("z"));
    expect(commandForKey(e)?.id).toBe("y");
    chapter = true;
    expect(commandForKey(e)?.id).toBe("x");
    expect(commandForKey({ ...e, shiftKey: false })).toBeUndefined();
  });

  it("leaves a key an editor has used", () => {
    register(command("x", { keys: "Ctrl+Shift+B" }));
    expect(commandForKey({ ...e, defaultPrevented: true })).toBeUndefined();
  });
});

describe("useCommands", () => {
  it("gives components the registered commands, and the same list until it changes", () => {
    register(command("a"), command("b"));
    const List = () => createElement("ul", null, useCommands().map((c) => createElement("li", { key: c.id }, c.title)));
    expect(renderToStaticMarkup(createElement(List))).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(allCommands()).toBe(allCommands());
  });
});

describe("recent commands", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });

  it("keeps the newest first, once each, up to twenty", () => {
    for (const id of ["a", "b", "a"]) rememberCommand(id);
    expect(recentCommands()).toEqual(["a", "b"]);
    for (let i = 0; i < 30; i++) rememberCommand(`c${i}`);
    expect(recentCommands()).toHaveLength(20);
    expect(recentCommands()[0]).toBe("c29");
  });

  it("copes with a broken or blocked store", () => {
    for (const raw of ["oops", "{}", "null"]) {
      store.set(RECENT_KEY, raw);
      expect(recentCommands()).toEqual([]);
    }
    store.set(RECENT_KEY, '["a",3,null]');
    expect(recentCommands()).toEqual(["a"]);
    vi.stubGlobal("localStorage", undefined);
    expect(() => rememberCommand("a")).not.toThrow();
    expect(recentCommands()).toEqual([]);
  });
});
