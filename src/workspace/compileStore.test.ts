import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The store's collaborators, replaced so the compile scheduling can run in Node.
const h = vi.hoisted(() => ({
  afterChange: null as ((path: string) => void) | null,
  compiles: [] as { file: string | null; resolve: (over?: object) => void }[],
  follow: null as ((s: unknown, prev: unknown) => void) | null,
  workspace: { project: { path: "/p", mainDocument: "main.tex", outputPdf: null as string | null }, active: "main.tex" as string | null, files: [] as { path: string }[] },
  /** What the backend says about each file. */
  targets: {} as Record<string, object>,
  pins: [] as (string | null)[],
  saveAll: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../ui", () => ({ toast: vi.fn() }));
vi.mock("../editor/monaco", () => ({
  monaco: {
    editor: { getModels: () => [], setModelMarkers: vi.fn(), onDidCreateModel: () => ({ dispose() {} }) },
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2 },
  },
}));
vi.mock("../lib/api", () => ({
  COMPILE_OUTPUT_EVENT: "compile-output",
  errorText: String,
  api: {
    getSettings: async () => ({ compiler: "auto" }),
    detectToolchains: async () => ({}),
    compileProject: (_: string, file: string | null) =>
      new Promise((resolve) => {
        h.compiles.push({ file, resolve: (over) => resolve({ status: "success", document: "main.tex", pdfPath: "main.pdf", issues: [], hints: [], savedPdf: null, ...over }) });
      }),
    resolveDocument: async (_: string, file: string | null) => ({ document: "main.tex", partOf: "main.tex", pinned: null, built: null, ...h.targets[file ?? ""] }),
    pinDocument: async (_: string, file: string | null) => void h.pins.push(file),
    abortCompile: async () => {},
  },
}));
vi.mock("./store", () => {
  const state = Object.assign(h.workspace, { saveAll: h.saveAll });
  return {
    useWorkspace: {
      getState: () => state,
      setState: (patch: object) => Object.assign(state, patch),
      subscribe: (fn: (s: unknown, prev: unknown) => void) => {
        h.follow = fn;
        return () => (h.follow = null);
      },
    },
    onProjectChanged: (fn: ((path: string) => void) | null) => {
      h.afterChange = fn;
    },
  };
});

const { savedFile, shownDocument, useCompile } = await import("./compileStore");
const { toast } = await import("../ui");

/** Brings a file to the front, as clicking its tab does. */
function openTab(path: string) {
  const prev = { ...h.workspace };
  h.workspace.active = path;
  h.follow!(h.workspace, prev);
}

/** Lets pending promise callbacks run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("compile scheduling", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    h.compiles.length = 0;
    h.pins.length = 0;
    h.targets = { "poster.tex": { document: "poster.tex", partOf: "poster.tex" }, "box.tex": { document: "poster.tex", partOf: "poster.tex" } };
    Object.assign(h.workspace, { active: "main.tex", files: [{ path: "main.tex" }, { path: "poster.tex" }, { path: "box.tex" }] });
    vi.mocked(toast).mockClear();
    useCompile.setState({ auto: true });
    await useCompile.getState().init();
    await flush();
    // init compiles once when auto-compile is on; finish that run.
    h.compiles.shift()?.resolve();
    await flush();
    h.compiles.length = 0;
  });

  afterEach(() => {
    useCompile.getState().reset();
    vi.useRealTimers();
  });

  it("compiles shortly after a saved edit (Visual mode's live preview)", async () => {
    h.afterChange!("main.tex");
    await vi.advanceTimersByTimeAsync(299);
    expect(h.compiles).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.compiles).toHaveLength(1);
  });

  it("queues exactly one follow-up for any number of requests while compiling", async () => {
    void useCompile.getState().compile();
    await flush();
    expect(h.compiles).toHaveLength(1);
    for (let i = 0; i < 4; i++) {
      h.afterChange!("main.tex");
      await vi.advanceTimersByTimeAsync(400);
    }
    void useCompile.getState().compile();
    expect(useCompile.getState().queued).toBe(true);
    expect(h.compiles).toHaveLength(1);
    h.compiles[0].resolve();
    await flush();
    expect(h.compiles).toHaveLength(2);
    h.compiles[1].resolve();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.compiles).toHaveLength(2);
    expect(useCompile.getState().compiling).toBe(false);
  });

  it("doesn't compile twice when its own save reports the files as changed", async () => {
    h.saveAll.mockImplementationOnce(async () => h.afterChange!("main.tex"));
    void useCompile.getState().compile();
    await flush();
    h.compiles[0].resolve();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.compiles).toHaveLength(1);
  });

  it("knows whether somebody asked for a compile or it just followed a save", async () => {
    expect(useCompile.getState().asked).toBe(false);
    h.afterChange!("main.tex");
    await vi.advanceTimersByTimeAsync(300);
    expect(useCompile.getState().asked).toBe(false);
    // Asked for while that one runs: the follow-up is the one to tell about.
    void useCompile.getState().compile();
    h.afterChange!("main.tex");
    await vi.advanceTimersByTimeAsync(300);
    h.compiles[0].resolve();
    await flush();
    expect(h.compiles).toHaveLength(2);
    expect(useCompile.getState().asked).toBe(true);
    h.compiles[1].resolve();
    await flush();
    h.afterChange!("main.tex");
    await vi.advanceTimersByTimeAsync(300);
    expect(useCompile.getState().asked).toBe(false);
  });

  it("follows the open tab without building anything", async () => {
    openTab("poster.tex");
    await vi.advanceTimersByTimeAsync(1000);
    expect(useCompile.getState().target?.document).toBe("poster.tex");
    expect(h.compiles).toHaveLength(0);
    expect(shownDocument(useCompile.getState())).toBe("main.tex");
    void useCompile.getState().compile();
    await flush();
    expect(h.compiles[0].file).toBe("poster.tex");
    expect(useCompile.getState().building).toBe("poster.tex");
  });

  it("builds for the file that was saved, not the one in front", async () => {
    h.afterChange!("box.tex");
    await vi.advanceTimersByTimeAsync(300);
    expect(h.compiles[0].file).toBe("box.tex");
    const all = () => true;
    expect(savedFile(["a.tex", "b.tex"], "a.tex", all)).toBe("a.tex");
    expect(savedFile(["a.tex", "b.tex"], "c.tex", all)).toBe("b.tex");
    expect(savedFile(["gone.tex"], "c.tex", (p) => p !== "gone.tex")).toBe("c.tex");
  });

  it("doesn't let a save take the place of a document someone asked for", async () => {
    void useCompile.getState().compile();
    await flush();
    void useCompile.getState().compile(false, "poster.tex");
    h.afterChange!("main.tex");
    await vi.advanceTimersByTimeAsync(400);
    h.compiles[0].resolve();
    await flush();
    expect(h.compiles[1].file).toBe("poster.tex");
  });

  it("goes back to another document's PDF without building", async () => {
    openTab("poster.tex");
    void useCompile.getState().compile();
    await flush();
    h.compiles[0].resolve({ document: "poster.tex", pdfPath: "poster.pdf", savedPdf: "poster.pdf" });
    await flush();
    expect(shownDocument(useCompile.getState())).toBe("poster.tex");
    // The badge in the file tree stays on the main document's PDF.
    expect(h.workspace.project.outputPdf).toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);
    openTab("main.tex");
    await flush();
    useCompile.getState().showTarget();
    expect(useCompile.getState().result?.pdfPath).toBe("main.pdf");
    expect(h.compiles).toHaveLength(1);
  });

  it("shows a PDF from an earlier day when asked", async () => {
    h.targets["old.tex"] = { document: "old.tex", built: { path: "old.pdf", at: 5 } };
    openTab("old.tex");
    await flush();
    useCompile.getState().showTarget();
    expect(useCompile.getState()).toMatchObject({ result: null, earlier: { document: "old.tex", path: "old.pdf", at: 5 } });
    expect(shownDocument(useCompile.getState())).toBe("old.tex");
  });

  it("pins and unpins without building", async () => {
    await useCompile.getState().pin("poster.tex");
    await useCompile.getState().pin(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.pins).toEqual(["poster.tex", null]);
    expect(h.compiles).toHaveLength(0);
  });

  it("ignores changes to files that aren't compile inputs", async () => {
    h.afterChange!("notes.txt");
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.compiles).toHaveLength(0);
  });
});
