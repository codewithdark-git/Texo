import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny stand-in for Monaco's text model: one long "line", offsets as columns.
const h = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  writes: [] as { path: string; text: string }[],
  /** Files that can't be written. */
  locked: new Set<string>(),
  /** Marks around the steps Ctrl+Z takes. */
  marks: 0,
  mayCloseTab: vi.fn(async (_unsaved: unknown, _save: (ms: number) => Promise<unknown>) => false),
}));

vi.mock("../editor/monaco", () => {
  class FakeModel {
    private version = 1;
    private listeners: (() => void)[] = [];
    constructor(private text: string) {}
    getValue() {
      return this.text;
    }
    setValue(text: string) {
      this.text = text;
      this.version++;
      this.listeners.forEach((fn) => fn());
    }
    setEOL() {}
    getAlternativeVersionId() {
      return this.version;
    }
    onDidChangeContent(fn: () => void) {
      this.listeners.push(fn);
      return { dispose() {} };
    }
    getPositionAt(offset: number) {
      return { lineNumber: 1, column: offset + 1 };
    }
    pushEditOperations(_sel: unknown, edits: { range: { startColumn: number; endColumn: number }; text: string }[]) {
      // Later ones first, so they don't move the others.
      for (const e of [...edits].reverse()) this.text = this.text.slice(0, e.range.startColumn - 1) + e.text + this.text.slice(e.range.endColumn - 1);
      this.version++;
      this.listeners.forEach((fn) => fn());
      return null;
    }
    pushStackElement() {
      h.marks++;
    }
    dispose() {}
  }
  return {
    languageFor: () => "latex",
    monaco: {
      editor: { createModel: (text: string) => new FakeModel(text), EndOfLineSequence: { LF: 0 } },
      Uri: { from: (x: unknown) => x },
    },
  };
});

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../editor/completions", () => ({ completionSource: { symbols: {}, files: [] } }));
vi.mock("../visual/view/macroText", () => ({ setTextMacros: () => {} }));
vi.mock("../lib/editorPrefs", () => ({ getEditorPrefs: () => ({}) }));
vi.mock("../lib/taskApi", () => ({
  replaceFile: vi.fn(async (_p: string, path: string, expected: string, content: string) => {
    if (h.locked.has(path)) throw "The file is in use.";
    if (h.disk.get(path) !== expected) return "changed";
    h.disk.set(path, content);
    return "written";
  }),
}));
// Closing a tab over unsaved text asks; each test answers.
vi.mock("../closing/closeGuard", () => ({ mayCloseTab: h.mayCloseTab }));
vi.mock("../ui", () => ({ toast: () => {}, trashName: () => "Recycle Bin" }));
vi.mock("../lib/api", () => ({
  FS_CHANGED_EVENT: "fs-changed",
  SHOW_PDF_EVENT: "show-pdf",
  errorText: (e: unknown) => String(e),
  api: {
    listProjectFiles: vi.fn(async () => [...h.disk.keys()].map((path) => ({ path, isDir: false, size: 1 }))),
    readFile: vi.fn(async (_p: string, path: string) => {
      const content = h.disk.get(path);
      if (content === undefined) throw new Error("gone");
      return { kind: "text", content };
    }),
    writeFile: vi.fn(async (_p: string, path: string, text: string) => {
      if (h.locked.has(path)) throw "The file is in use.";
      h.disk.set(path, text);
      h.writes.push({ path, text });
    }),
    projectSymbols: vi.fn(async () => ({ labels: [], citations: [], commands: [] })),
    watchProject: vi.fn(async () => {}),
    unwatchProject: vi.fn(async () => {}),
    setMainDocument: vi.fn(),
    deletePath: vi.fn(async (_p: string, path: string) => {
      if (h.locked.has(path)) throw "The file is in use.";
      h.disk.delete(path);
    }),
  },
}));

import { getModel, onOpenFile, useWorkspace } from "./store";
import { api } from "../lib/api";
import { showFileInFront, useAiTabs } from "../ai/tabs/aiTabsStore";

const project = { id: "p1", path: "C:/papers/one", name: "One", mainDocument: "main.tex", outputPdf: null } as never;

beforeEach(async () => {
  h.locked.clear();
  h.disk.clear();
  h.writes = [];
  h.marks = 0;
  await useWorkspace.getState().teardown();
});

describe("files rewritten outside the editor", () => {
  it("shows a restore back to the last-saved text, and doesn't save the AI text again (DS-1)", async () => {
    h.disk.set("main.tex", "start");
    await useWorkspace.getState().init(project);
    const model = getModel("main.tex") as unknown as { getValue(): string; setValue(t: string): void };
    expect(model.getValue()).toBe("start");

    // You type and it is saved: text A.
    model.setValue("A");
    await useWorkspace.getState().save("main.tex");
    expect(h.disk.get("main.tex")).toBe("A");

    // An agent's change is applied: B on disk, reloaded into the editor.
    h.disk.set("main.tex", "B");
    await useWorkspace.getState().reloadFromDisk(["main.tex"]);
    expect(model.getValue()).toBe("B");

    // "Undo this AI run" writes A back: the editor must follow.
    h.disk.set("main.tex", "A");
    await useWorkspace.getState().reloadFromDisk(["main.tex"]);
    expect(model.getValue()).toBe("A");
    expect(useWorkspace.getState().status["main.tex"]?.dirty).toBe(false);

    // Nothing to save, so B never comes back.
    await useWorkspace.getState().saveAll();
    expect(h.disk.get("main.tex")).toBe("A");
  });
});

describe("an AI tab in front of the editor", () => {
  it("makes way for a file asked to show, while the listener is on", async () => {
    h.disk.set("main.tex", "x");
    h.disk.set("refs.bib", "y");
    await useWorkspace.getState().init(project);
    const off = onOpenFile(showFileInFront);
    useAiTabs.getState().open("chat");
    await useWorkspace.getState().openFile("refs.bib");
    expect(useAiTabs.getState().active).toBeNull();
    expect(useAiTabs.getState().tabs).toEqual(["chat"]);
    expect(useWorkspace.getState().active).toBe("refs.bib");

    // Even the file already in front comes forward again.
    useAiTabs.getState().activate("chat");
    await useWorkspace.getState().openFile("refs.bib");
    expect(useAiTabs.getState().active).toBeNull();

    off();
    useAiTabs.getState().activate("chat");
    await useWorkspace.getState().openFile("main.tex");
    expect(useAiTabs.getState().active).toBe("chat");
    useAiTabs.getState().reset();
  });
});

const type = (path: string, text: string) => (getModel(path) as unknown as { setValue(t: string): void }).setValue(text);

describe("saving before closing", () => {
  it("saves everything, and names what it can't save and why", async () => {
    h.disk.set("main.tex", "a");
    h.disk.set("refs.bib", "b");
    await useWorkspace.getState().init(project);
    await useWorkspace.getState().openFile("refs.bib");
    type("main.tex", "a2");
    type("refs.bib", "b2");
    h.locked.add("refs.bib");
    expect(await useWorkspace.getState().saveBeforeClose()).toEqual([{ path: "refs.bib", reason: "The file is in use." }]);
    expect(h.disk.get("main.tex")).toBe("a2");
    expect(useWorkspace.getState().error).toBe("refs.bib couldn't be saved. The file is in use.");
    h.locked.clear();
    expect(await useWorkspace.getState().saveBeforeClose()).toEqual([]);
    expect(useWorkspace.getState().error).toBeNull();
    expect(h.disk.get("refs.bib")).toBe("b2");
  });

  it("never writes over a file in conflict, and says so", async () => {
    h.disk.set("main.tex", "a");
    await useWorkspace.getState().init(project);
    type("main.tex", "mine");
    h.disk.set("main.tex", "theirs");
    await useWorkspace.getState().reloadFromDisk(["main.tex"]);
    expect(useWorkspace.getState().status["main.tex"]?.conflict).toBe(true);
    expect(await useWorkspace.getState().saveBeforeClose()).toEqual([{ path: "main.tex", reason: "It changed on disk while you had unsaved edits here." }]);
    expect(h.disk.get("main.tex")).toBe("theirs");
    useWorkspace.getState().discardUnsaved();
  });

  it("gives up after its time when a save hangs", async () => {
    h.disk.set("main.tex", "a");
    await useWorkspace.getState().init(project);
    type("main.tex", "b");
    vi.mocked(api.writeFile).mockImplementationOnce(() => new Promise(() => {}));
    expect(await useWorkspace.getState().saveBeforeClose(20)).toEqual([{ path: "main.tex", reason: "Saving it takes too long." }]);
    useWorkspace.getState().discardUnsaved();
  });

  it("keeps text that couldn't be saved for when the project opens again, unless it was given up", async () => {
    h.disk.set("main.tex", "a");
    await useWorkspace.getState().init(project);
    type("main.tex", "typed");
    h.locked.add("main.tex");
    await useWorkspace.getState().teardown();
    expect(getModel("main.tex")).toBeUndefined();
    h.locked.clear();
    await useWorkspace.getState().init(project);
    expect(getModel("main.tex")?.getValue()).toBe("typed");
    expect(useWorkspace.getState().status["main.tex"]?.dirty).toBe(true);

    h.locked.add("main.tex");
    useWorkspace.getState().discardUnsaved();
    await useWorkspace.getState().teardown();
    h.locked.clear();
    await useWorkspace.getState().init(project);
    expect(getModel("main.tex")?.getValue()).toBe("a");
    expect(h.disk.get("main.tex")).toBe("a");
  });
});

describe("closing a tab", () => {
  const ws = () => useWorkspace.getState();
  beforeEach(async () => {
    h.mayCloseTab.mockReset();
    h.disk.set("main.tex", "a");
    await ws().init(project);
  });

  it("saves and closes without asking", async () => {
    type("main.tex", "b");
    await ws().closeTab("main.tex");
    expect(h.disk.get("main.tex")).toBe("b");
    expect(ws().tabs).toEqual([]);
    expect(h.mayCloseTab).not.toHaveBeenCalled();
  });

  it("keeps the tab and its text when it can't be saved and you stay", async () => {
    type("main.tex", "typed");
    h.locked.add("main.tex");
    h.mayCloseTab.mockResolvedValueOnce(false);
    await ws().closeTab("main.tex");
    expect(h.mayCloseTab).toHaveBeenCalledWith([{ path: "main.tex", reason: "The file is in use." }], expect.any(Function));
    expect(ws().tabs).toEqual(["main.tex"]);
    expect(getModel("main.tex")?.getValue()).toBe("typed");
    ws().discardUnsaved();
  });

  it("asks about a file in conflict too, and closes it when told to give it up", async () => {
    type("main.tex", "mine");
    h.disk.set("main.tex", "theirs");
    await ws().reloadFromDisk(["main.tex"]);
    h.mayCloseTab.mockResolvedValueOnce(true);
    await ws().closeTab("main.tex");
    expect(h.mayCloseTab).toHaveBeenCalledTimes(1);
    expect(ws().tabs).toEqual([]);
    expect(h.disk.get("main.tex")).toBe("theirs");
  });

  it("keeps a file's text when it couldn't be deleted", async () => {
    type("main.tex", "typed");
    h.locked.add("main.tex");
    await ws().deletePath("main.tex");
    expect(getModel("main.tex")?.getValue()).toBe("typed");
    h.locked.clear();
    await ws().deletePath("main.tex");
    expect(getModel("main.tex")).toBeUndefined();
    expect(h.disk.has("main.tex")).toBe(false);
  });
});

describe("answers that come after another project opened", () => {
  const ws = () => useWorkspace.getState();
  const other = { id: "p2", path: "C:/papers/two", name: "Two", mainDocument: "main.tex", outputPdf: null } as never;
  /** Holds the next call back until told to go on. */
  const hold = (fn: unknown, answer: () => unknown) => {
    let go = () => {};
    vi.mocked(fn as () => Promise<unknown>).mockImplementationOnce(() => new Promise((r) => (go = () => r(answer()))));
    return () => go();
  };
  const settled = () => new Promise((r) => setTimeout(r));
  const openOther = async () => {
    h.disk.set("main.tex", "project two");
    await ws().init(other);
    expect(getModel("main.tex")?.getValue()).toBe("project two");
  };

  it("never put one project's text in the other's file", async () => {
    h.disk.set("main.tex", "project one");
    h.disk.set("refs.bib", "bib of one");
    await ws().init(project);
    const reload = hold(api.readFile, () => ({ kind: "text", content: "project one, changed" }));
    const reloading = ws().reloadFromDisk(["main.tex"]);
    const opened = hold(api.readFile, () => ({ kind: "text", content: "bib of one" }));
    const opening = ws().openFile("refs.bib");
    await ws().teardown();
    await openOther();
    reload();
    opened();
    await Promise.all([reloading, opening]);
    expect(getModel("main.tex")?.getValue()).toBe("project two");
    expect(getModel("refs.bib")).toBeUndefined();
    expect(ws().tabs).toEqual(["main.tex"]);
    await ws().saveAll();
    expect(h.disk.get("main.tex")).toBe("project two");
  });

  it("don't bring the first project or its files back", async () => {
    h.disk.set("main.tex", "project one");
    await ws().init(project);
    const main = hold(api.setMainDocument, () => ({ ...(project as object), mainDocument: "b.tex" }));
    const setting = ws().setMainDocument("b.tex");
    const listed = hold(api.listProjectFiles, () => []);
    const listing = ws().refreshFiles();
    await ws().teardown();
    await openOther();
    main();
    listed();
    await Promise.all([setting, listing]);
    expect(ws().project?.path).toBe("C:/papers/two");
    expect(ws().files.map((f) => f.path)).toEqual(["main.tex"]);
    expect(ws().tabs).toEqual(["main.tex"]);
  });

  it("don't call a file saved that has been opened anew since", async () => {
    h.disk.set("main.tex", "project one");
    await ws().init(project);
    type("main.tex", "one, typed");
    const written = hold(api.writeFile, () => undefined);
    const saving = ws().save("main.tex");
    ws().discardUnsaved();
    await ws().teardown();
    await openOther();
    type("main.tex", "two, typed");
    written();
    await saving;
    expect(ws().status["main.tex"]?.dirty).toBe(true);
    ws().discardUnsaved();
  });

  it("closes a project once when two ask for it, and keeps what is typed in the next one", async () => {
    h.disk.set("main.tex", "project one");
    await ws().init(project);
    vi.mocked(api.unwatchProject).mockClear();
    const unwatched = hold(api.unwatchProject, () => undefined);
    // Leaving the workspace and opening the next project both close this one.
    const left = ws().teardown();
    h.disk.set("main.tex", "project two");
    const opened = ws().init(other);
    await settled();
    unwatched();
    await Promise.all([left, opened]);
    type("main.tex", "two, typed");
    await settled();
    expect(api.unwatchProject).toHaveBeenCalledTimes(1);
    expect(getModel("main.tex")?.getValue()).toBe("two, typed");
    expect(ws().project?.path).toBe("C:/papers/two");
  });

  it("counts text kept from another project when the window closes", async () => {
    h.disk.set("main.tex", "project one");
    await ws().init(project);
    type("main.tex", "one, typed");
    h.locked.add("main.tex");
    await ws().teardown();
    h.locked.clear();
    await openOther();
    expect(await ws().saveBeforeClose(50)).toEqual([]);
    expect(await ws().saveBeforeClose(50, true)).toEqual([{ path: "main.tex", reason: expect.stringContaining("“one”") }]);
    // Opening it again brings the text back, and then it is an ordinary file to save.
    await ws().init(project);
    expect(getModel("main.tex")?.getValue()).toBe("one, typed");
    expect(await ws().saveBeforeClose(50, true)).toEqual([]);
  });
});

describe("replacing in a file", () => {
  const edits = [
    { start: 0, end: 3, text: "lion" },
    { start: 4, end: 7, text: "ox" },
  ];
  const replace = (path: string, expected: string) => useWorkspace.getState().replaceText(path, expected, edits);

  beforeEach(async () => {
    h.disk.set("main.tex", "cat cat");
    h.disk.set("other.tex", "cat cat");
    await useWorkspace.getState().init(project);
  });

  it("changes an open file in its editor, as one step to undo, and leaves the disk to the next save", async () => {
    expect(await replace("main.tex", "cat cat")).toEqual({ kind: "done", after: "lion ox" });
    expect(getModel("main.tex")?.getValue()).toBe("lion ox");
    expect(h.marks).toBe(2);
    expect(h.disk.get("main.tex")).toBe("cat cat");
    await useWorkspace.getState().saveAll();
    expect(h.disk.get("main.tex")).toBe("lion ox");
  });

  it("writes a closed one, if it still holds what the search saw", async () => {
    expect(await replace("other.tex", "cat cat")).toEqual({ kind: "done", after: "lion ox" });
    expect(h.disk.get("other.tex")).toBe("lion ox");
    expect(getModel("other.tex")).toBeUndefined();
    expect(await replace("other.tex", "cat cat")).toEqual({ kind: "skipped", why: "changed" });
    h.locked.add("other.tex");
    expect(await replace("other.tex", "lion ox")).toEqual({ kind: "failed", message: "The file is in use." });
  });

  it("skips an open file that was edited since, or is in conflict", async () => {
    type("main.tex", "a cat");
    expect(await replace("main.tex", "cat cat")).toEqual({ kind: "skipped", why: "changed" });
    h.disk.set("main.tex", "theirs");
    await useWorkspace.getState().reloadFromDisk(["main.tex"]);
    expect(await replace("main.tex", "a cat")).toEqual({ kind: "skipped", why: "conflict" });
    expect(getModel("main.tex")?.getValue()).toBe("a cat");
    useWorkspace.getState().discardUnsaved();
  });
});
