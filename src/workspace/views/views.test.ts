import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RunSummary } from "../../lib/agentsApi";
import type { CompileResult, Issue } from "../../lib/api";
import type { LibraryPaper } from "../../lib/libraryApi";

// These load Monaco or pdf.js, which need a browser. The stores are stood in
// for by plain ones, so each test sets what the views see.
const stores = vi.hoisted(() => ({ compile: {} as Record<string, unknown>, workspace: {} as Record<string, unknown> }));
vi.mock("../compileStore", () => ({
  useCompile: Object.assign((pick: (s: unknown) => unknown) => pick(stores.compile), { getState: () => stores.compile }),
  shownDocument: (s: { result: { document: string | null } | null; earlier: { document: string } | null }) => (s.result ? s.result.document : (s.earlier?.document ?? null)),
}));
vi.mock("../store", () => ({
  useWorkspace: Object.assign((pick: (s: unknown) => unknown) => pick(stores.workspace), { getState: () => stores.workspace }),
  getModel: () => undefined,
  onOpenFile: () => () => {},
}));
vi.mock("../EditorPane", () => ({ revealSource: async () => {} }));
vi.mock("../PdfViewer", () => ({ PdfViewer: ({ status }: { status: string }) => createElement("i", null, `viewer:${status}`) }));
vi.mock("../CompileControls", () => ({ ENGINE_NAMES: { pdflatex: "pdfLaTeX" } }));
vi.mock("../InstallPackageFix", () => ({ InstallPackageFix: ({ pkg }: { pkg: string }) => createElement("i", null, `install ${pkg}`) }));
vi.mock("../../ai/AiButtons", () => ({ ExplainIssueButton: () => createElement("i", null, "explain"), FixIssuesButton: () => createElement("i", null, "fix issues") }));
// Rendered to a string, a store's hook reads its first state; this one reads what it holds now.
vi.mock("../../ai/tabs/aiTabsStore", async (original) => {
  const real = await original<typeof import("../../ai/tabs/aiTabsStore")>();
  const now = (pick: (s: unknown) => unknown) => pick(real.useAiTabs.getState());
  return { ...real, useAiTabs: Object.assign(now, real.useAiTabs) };
});
vi.mock("../../ai/tabs/AiTabView", () => ({ closeAiTab: () => {} }));
vi.mock("../../ai/chat/ChatTab", () => ({ ChatBody: () => createElement("i", null, "chat and box") }));
vi.mock("../../ai/agents/newTask", () => ({ AccessNote: () => null, RunAnnouncer: () => null, useNewTaskItems: () => [], usePhaseAnnouncer: () => "" }));
vi.mock("../../ai/agents/RunCard", () => ({ RunStateIcon: ({ status }: { status: string }) => createElement("i", null, `state:${status}`), stopRun: async () => {}, useNow: () => 600_000 }));
vi.mock("../../ai/agents/actions", () => ({ retryRun: async () => {} }));
vi.mock("../../ai/aiAccess", () => ({ useAccess: () => [{ state: "ready" }, () => {}] }));

import { useAiTabs } from "../../ai/tabs/aiTabsStore";
import { ChatSideBar } from "./ChatSideBar";
import { CompileAnnouncer } from "./compileNotices";
import { compileBlock, compileNews, compileOutcome, compileSummary, pdfName, problemsByFile } from "./compileState";
import { DEFAULT_EXPLORER, parseExplorer } from "./explorerPrefs";
import { OutputPanel } from "./OutputPanel";
import { paperSections } from "./PapersView";
import { pdfAge, PdfGroup } from "./PdfGroup";
import { ProblemsPanel } from "./ProblemsPanel";
import { shortElapsed, taskCounts, taskLine, taskSections } from "./taskList";
import { findTasks, TaskRow, taskMenu } from "./TasksView";

const issue = (over: Partial<Issue> = {}): Issue => ({ severity: "error", message: "Undefined control sequence", file: "main.tex", line: 6, ...over }) as Issue;
const result = (over: Partial<CompileResult> = {}): CompileResult =>
  ({ status: "success", document: "paper/main.tex", pdfPath: "C:/p/main.pdf", issues: [], hints: [], rcIgnored: false, durationMs: 2100, log: "FULL LOG", output: "console", ...over }) as CompileResult;
const run = (over: Partial<RunSummary> = {}): RunSummary =>
  ({ id: "r1", kind: "task", title: "Tidy the intro", status: "running", createdAt: 0, startedAt: 0, finishedAt: null, stepCount: 3, lastStep: "Reading main.tex", pendingFiles: 0, conflictFiles: 0, needsAttention: false, hasReport: false, error: null, awaiting: null, ...over }) as unknown as RunSummary;
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

beforeEach(() => {
  stores.compile = { compiling: false, building: null, target: null, kept: {}, earlier: null, result: null, finishedAt: null, output: [], toolchains: { pdflatex: true }, error: null, trust: () => {}, refreshToolchains: () => {} };
  stores.workspace = { project: { mainDocument: "paper/main.tex", engine: "pdflatex" } };
  useAiTabs.setState({ tabs: [], active: null });
});

describe("what a compile means", () => {
  it("says why nothing can compile", () => {
    const none = { pdflatex: null, xelatex: null, lualatex: null, tectonic: null } as never;
    expect(compileBlock({ result: null, toolchains: none, compiling: false })).toBe("noEngine");
    expect(compileBlock({ result: null, toolchains: none, compiling: true })).toBeNull();
    expect(compileBlock({ result: result({ status: "noMainDocument" }), toolchains: null, compiling: false })).toBe("noMainDocument");
    expect(compileBlock({ result: result(), toolchains: null, compiling: false })).toBeNull();
  });

  it("opens Problems when TeX stopped, even with an old PDF around, but not when the user stopped it", () => {
    expect(compileOutcome(result({ status: "failed", issues: [issue({ fatal: true })] }))).toBe("failed");
    expect(compileOutcome(result({ status: "failed", pdfPath: null }))).toBe("failed");
    expect(compileOutcome(result({ status: "failed", issues: [issue()] }))).toBeNull();
    expect(compileOutcome(result({ status: "aborted", pdfPath: null }))).toBeNull();
    expect(compileOutcome(result())).toBe("success");
  });

  it("sums a compile up", () => {
    expect(compileSummary(result())).toBe("Compiled in 2.1 s");
    expect(compileSummary(result(), "main.tex")).toBe("Compiled main.tex in 2.1 s");
    expect(compileSummary(result({ status: "failed", pdfPath: null }), "main.tex")).toBe("main.tex failed with no PDF after 2.1 s");
    expect(compileSummary(result({ status: "failed", issues: [issue()], durationMs: 900 }))).toBe("Failed with 1 error after 900 ms");
  });

  it("is told once to a screen reader, if somebody asked for it", () => {
    const said = () => html(createElement(CompileAnnouncer)).replace(/<[^>]*>/g, "");
    stores.compile = { ...stores.compile, result: result(), asked: true };
    expect(html(createElement(CompileAnnouncer))).toMatch(/role="status"/);
    expect(said()).toBe("Compiled");
    expect(compileNews(result({ status: "failed", issues: [issue(), issue(), issue({ severity: "warning" })] }))).toBe("Compile failed, 2 errors");
    expect(compileNews(result({ status: "failed", issues: [issue()] }))).toBe("Compile failed, 1 error");
    expect(compileNews(result({ status: "aborted" }))).toBe("Compile stopped");
    stores.compile = { ...stores.compile, compiling: true };
    expect(said()).toBe("");
    stores.compile = { ...stores.compile, compiling: false, asked: false };
    expect(said()).toBe("");
    // The Output panel doesn't say it a second time.
    stores.compile = { ...stores.compile, asked: true };
    expect(html(createElement(OutputPanel))).not.toContain('role="status"');
  });

  it("groups problems by file in TeX's order", () => {
    const groups = problemsByFile([issue({ file: "b.tex" }), issue({ file: undefined }), issue({ file: "a.tex" }), issue({ file: "b.tex", line: 9 })]);
    expect(groups.map((g) => [g.file, g.issues.length])).toEqual([["b.tex", 2], [null, 1], ["a.tex", 1]]);
  });
});

describe("ProblemsPanel", () => {
  const show = () => html(createElement(ProblemsPanel, { project: "p" }));

  it("shows filters, the fix button, and errors with their explanation", () => {
    stores.compile.result = result({ status: "failed", issues: [issue({ fatal: true, explanation: "A typo in a command.", context: "\\foo" }), issue({ severity: "badbox", message: "Overfull" })] });
    const out = show();
    for (const text of ["All 2", "Errors 1", "Warnings 0", "Layout 1", "fix issues", "explain", "TeX stopped here", "A typo in a command.", "\\foo", "[Ln ", "main.tex"]) expect(out).toContain(text);
  });

  it("shows hints with their fix, and the latexmkrc notice", () => {
    stores.compile.result = result({ rcIgnored: true, hints: ["[fix:install-package:siunitx] siunitx is missing."] });
    const out = show();
    expect(out).toContain("install siunitx");
    expect(out).toContain("Trust this project");
    expect(out).toContain("No errors or warnings.");
  });

  it("offers a way out when there is no LaTeX", () => {
    stores.compile.result = result({ status: "noEngine", pdfPath: null });
    expect(show()).toContain("Get MiKTeX");
    expect(show()).toContain("Check again");
  });

  it("says which engine a document is missing", () => {
    stores.compile.result = result({ status: "noEngine", pdfPath: null, hints: ["talk.tex needs LuaLaTeX, which isn't installed on this computer."] });
    const out = show();
    expect(out).toContain("talk.tex needs LuaLaTeX");
    expect(out).toContain("Compile again");
    expect(out).not.toContain("No LaTeX installation found");
  });

  it("says when the problems are another document's", () => {
    stores.compile.result = result({ document: "poster.tex" });
    stores.compile.target = { document: "paper/main.tex", built: null };
    expect(show()).toContain("This is from poster.tex. The open file builds main.tex.");
    stores.compile.target = { document: "paper/main.tex", pinned: "paper/main.tex", built: null };
    expect(show()).toContain("This is from poster.tex. Compile builds main.tex.");
    stores.compile.target = { document: "poster.tex", built: null };
    expect(show()).not.toContain("This is from");
  });

  it("says what to do before the first compile", () => {
    expect(show()).toContain("Press Compile (Ctrl+Enter)");
  });
});

describe("OutputPanel", () => {
  it("shows live output over the last run's, and how it went", () => {
    stores.compile.result = result();
    expect(html(createElement(OutputPanel))).toContain("console");
    stores.compile.output = ["line one", "line two"];
    stores.compile.compiling = true;
    const out = html(createElement(OutputPanel));
    expect(out).toContain("line one\nline two");
    expect(out).toContain("Compiling with pdfLaTeX…");
  });
});

describe("PdfGroup", () => {
  const show = () => html(createElement(PdfGroup, { project: "p" }));

  it("names the PDF after the document that was built", () => {
    expect(pdfName("main.tex")).toBe("main.pdf");
    expect(pdfName("notes.v2/main.tex")).toBe("notes.v2/main.pdf");
    stores.compile.result = result({ document: "poster.tex" });
    stores.compile.finishedAt = Date.now();
    const out = show();
    expect(out).toContain('title="poster.pdf"');
    expect(out).toContain("poster.tex, ");
    // Two files called main.tex are told apart by their folder.
    stores.workspace.files = [{ path: "a/main.tex", isDir: false }, { path: "b/main.tex", isDir: false }];
    stores.compile.result = result({ document: "b/main.tex" });
    expect(show()).toContain('title="b/main.pdf"');
  });

  it("offers the open document's PDF, or a compile when it has none", () => {
    stores.compile.result = result({ document: "poster.tex" });
    stores.compile.target = { document: "paper/main.tex", built: null };
    expect(show()).toContain("Compile main.tex</button>");
    stores.compile.kept = { "paper/main.tex": { result: result() } };
    expect(show()).toContain("Show main.pdf</button>");
    stores.compile.kept = {};
    stores.compile.target = { document: "paper/main.tex", built: { path: "x.pdf", at: 1 } };
    expect(show()).toContain("Show main.pdf</button>");
    // Also before anything was compiled.
    stores.compile.result = null;
    expect(show()).toContain("main.tex has a PDF from before.");
    // While the right one is on its way there is nothing to offer.
    stores.compile.compiling = true;
    expect(show()).not.toContain("from before");
  });

  it("never calls a failed compile's PDF fresh", () => {
    const at = Date.now() - 125_000;
    expect(pdfAge("paper/main.tex", { compiling: false, status: "success", finishedAt: at })).toBe("main.tex, 2 min ago");
    expect(pdfAge("main.tex", { compiling: false, status: "failed", finishedAt: at })).toBe("The last compile failed");
    expect(pdfAge("main.tex", { compiling: true, status: "success", finishedAt: at })).toBe("Compiling…");
    expect(pdfAge("main.tex", { compiling: true, building: "poster.tex", finishedAt: at })).toBe("Compiling poster.tex…");
  });

  it("keeps the viewer mounted under a notice", () => {
    stores.compile.result = result({ status: "noMainDocument", pdfPath: null });
    const out = html(createElement(PdfGroup, { project: "p" }));
    expect(out).toContain("Set as main document");
    expect(out).toContain("viewer:");
  });
});

describe("tasks", () => {
  it("counts what works, what waits, and what finished unseen without counting one twice", () => {
    const runs = [run({ id: "a" }), run({ id: "b", status: "awaiting_input" }), run({ id: "c", status: "done" }), run({ id: "d", status: "failed" })];
    expect(taskCounts(runs, ["b", "c", "gone"])).toEqual({ running: 1, needsYou: 1, unseen: 1 });
    expect(taskCounts([], ["c"])).toEqual({ running: 0, needsYou: 0, unseen: 0 });
  });

  it("puts each task in one section", () => {
    const list = [run(), run({ id: "r2", status: "awaiting_input" }), run({ id: "r3", status: "done" }), run({ id: "r4", status: "queued" })];
    const s = taskSections(list);
    expect(s.running.map((r) => r.id)).toEqual(["r1", "r4"]);
    expect(s.needsYou.map((r) => r.id)).toEqual(["r2"]);
    expect(s.finished.map((r) => r.id)).toEqual(["r3"]);
  });

  it("finds tasks by title, kind or agent", () => {
    const list = [run(), run({ id: "r2", title: "Check the proofs", profileName: "Careful reader" })];
    const ids = (q: string) => findTasks(list, q).map((r) => r.id);
    expect(ids("")).toEqual(["r1", "r2"]);
    expect(ids("INTRO tidy")).toEqual(["r1"]);
    expect(ids("careful")).toEqual(["r2"]);
    expect(ids("appendix")).toEqual([]);
  });

  it("says the current step, or why it failed", () => {
    expect(taskLine(run())).toBe("Reading main.tex");
    expect(taskLine(run({ status: "failed", error: "The key was refused." }))).toBe("The key was refused.");
    expect([12, 1100, 7300].map(shortElapsed)).toEqual(["12 s", "18 min", "2 h"]);
  });

  it("draws a bar only when the run can say how far it is", () => {
    const steps = html(createElement(TaskRow, { run: run({ maxSteps: 40 }) }));
    expect(steps).toContain("Tidy the intro");
    expect(steps).not.toContain("progressbar");
    const plan = [{ n: 1, task: "a", status: "done" }, { n: 2, task: "b", status: "active" }];
    expect(html(createElement(TaskRow, { run: run({ progress: { phases: [], plan, counts: {} } as never }) }))).toContain('role="progressbar"');
  });

  it("offers what fits the task's state", () => {
    const labels = (r: RunSummary) => taskMenu("p", r).map((i) => (i === "divider" ? "-" : i.label));
    expect(labels(run())).toEqual(["Open", "Stop", "-", "Delete"]);
    expect(labels(run({ status: "awaiting_review", pendingFiles: 2, hasReport: true }))).toEqual(["Open", "Review changes", "Open report", "-", "Delete"]);
  });
});

describe("papers", () => {
  it("lists each paper once, cited first", () => {
    const paper = (uid: string, cited = false) => ({ uid, title: uid, inProject: cited ? { inBib: true, citeKey: uid } : null }) as unknown as LibraryPaper;
    const a = paper("a", true);
    const b = paper("b");
    const c = paper("c");
    const ids = (s: ReturnType<typeof paperSections>) => s.map((x) => [x.title, x.papers.map((p) => p.uid)]);
    expect(ids(paperSections([a], [a, b], []))).toEqual([["Cited here", ["a"]], ["Saved, not cited", ["b"]]]);
    expect(ids(paperSections([a], [b], [a, b, c]))[2]).toEqual(["Also in your library", ["c"]]);
  });
});

describe("ChatSideBar", () => {
  const show = () => html(createElement(ChatSideBar, { project: "p" }));

  it("has the chat and its box", () => {
    const out = show();
    expect(out).toContain("chat and box");
    for (const label of ["New chat", "Your chats in this project", "Open as a tab"]) expect(out).toContain(`aria-label="${label}"`);
  });

  it("gives the box up while the Chat tab is in front, and takes it back behind a file", () => {
    useAiTabs.setState({ tabs: ["chat"], active: "chat" });
    expect(show()).not.toContain("chat and box");
    expect(show()).toContain("Show it here");
    useAiTabs.setState({ tabs: ["chat"], active: null });
    expect(show()).toContain("chat and box");
  });
});

describe("the Explorer's saved state", () => {
  it("falls back to the defaults on anything unexpected", () => {
    expect(parseExplorer(null)).toEqual(DEFAULT_EXPLORER);
    expect(parseExplorer("not json")).toEqual(DEFAULT_EXPLORER);
  });
});
