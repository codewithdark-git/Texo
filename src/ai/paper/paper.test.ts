import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanItem, Step } from "../../lib/agentsApi";
import {
  addSection,
  candidates,
  canGoOn,
  claimFrom,
  currentStep,
  editFact,
  EMPTY_MATERIAL,
  factsAnswer,
  figureFrom,
  figureHome,
  fileUse,
  filterFacts,
  isFactsPause,
  isOutlinePause,
  isPaperReport,
  lanesNow,
  looksLikeNumber,
  materialProblem,
  move,
  outlineProblem,
  paperState,
  placeFigure,
  readMaterial,
  sortPaths,
  sourceText,
  takenOut,
} from "./paperLogic";
import { paperKey, readSaved, usePaper } from "./paperStore";
import type { Fact, Outline, OutlineFigure, OutlineSection } from "./paperTypes";

const fact = (n: number, p: Partial<Fact> = {}): Fact => ({
  id: `F${n}`,
  label: `Temperature ${n}`,
  value: String(60 + n),
  unit: "°C",
  source: { type: "cell", file: "data/cups.csv", line: n + 1, column: "temp" },
  use: true,
  ...p,
});
const section = (id: string, p: Partial<OutlineSection> = {}): OutlineSection => ({ id, title: id, kind: "other", purpose: "", claims: [], figures: [], words: 0, use: true, ...p });
const figure = (id: string, p: Partial<OutlineFigure> = {}): OutlineFigure => ({ id, kind: "line", caption: id, file: "data/cups.csv", x: "minute", y: ["temp"], group: "", logX: false, logY: false, shows: "", use: true, ...p });
const outline = (): Outline => ({ title: "Cups", sections: [section("method"), section("results", { figures: ["plot"] }), section("conclusion", { kind: "conclusion" })], figures: [figure("plot")], searches: [] });

const run = (p: object) => ({ status: "running" as const, awaiting: null, hasReport: false, changedFiles: 0, ...p });

describe("the steps", () => {
  it("follow the run and what it saved", () => {
    const saved = (p: object) => paperState({ checkpoint: { material: { idea: "x" }, ...p } });
    expect(currentStep(null, null)).toBe("material");
    expect(currentStep(run({}), null)).toBe("facts");
    expect(currentStep(run({ status: "awaiting_input", awaiting: { type: "paperFacts", count: 3, message: "" } }), saved({}))).toBe("facts");
    expect(currentStep(run({}), saved({ factsConfirmed: true }))).toBe("outline");
    // The pause counts, also before the new state is read.
    expect(currentStep(run({ status: "awaiting_input", awaiting: { type: "paperOutline", message: "", targets: ["main.tex"] } }), saved({}))).toBe("outline");
    expect(currentStep(run({}), saved({ factsConfirmed: true, outlineApproved: true }))).toBe("writing");
    expect(currentStep(run({ status: "failed" }), saved({ factsConfirmed: true, outlineApproved: true }))).toBe("writing");
    expect(currentStep(run({ status: "awaiting_review", hasReport: true, changedFiles: 2 }), saved({}))).toBe("review");
    // Stopped at a pause: a report, but no paper.
    expect(currentStep(run({ status: "done", hasReport: true }), saved({}))).toBe("facts");
  });

  it("a paper that isn't there yet can go on", () => {
    expect(canGoOn(run({}))).toBe(false);
    expect(canGoOn(run({ status: "awaiting_input" }))).toBe(false);
    for (const status of ["failed", "cancelled", "interrupted", "done"] as const) expect(canGoOn(run({ status }))).toBe(true);
    expect(canGoOn(run({ status: "done", hasReport: true, changedFiles: 1 }))).toBe(false);
    expect(canGoOn(run({ status: "awaiting_review", changedFiles: 1 }))).toBe(false);
  });

  it("knows the payloads", () => {
    expect(isFactsPause({ type: "paperFacts" })).toBe(true);
    expect(isOutlinePause({ type: "paperOutline" })).toBe(false);
    expect(isOutlinePause({ type: "paperOutline", targets: [] })).toBe(true);
    expect(isPaperReport({ kind: "paper" })).toBe(true);
    expect(isPaperReport(null)).toBe(false);
  });

  it("reads a broken state without falling over", () => {
    expect(paperState(null)).toBeNull();
    expect(paperState({ checkpoint: "x" })).toBeNull();
    const s = paperState({ checkpoint: { facts: "no", outline: 3, drafts: [], material: { files: [1, "a.csv"], pictures: [{}, { path: "p.png" }] } } })!;
    expect(s).toMatchObject({ facts: [], outline: null, drafts: {}, factsConfirmed: false });
    expect(s.material).toEqual({ ...EMPTY_MATERIAL, files: ["a.csv"], pictures: [{ path: "p.png", caption: "" }] });
  });
});

describe("the facts sheet", () => {
  const facts = [
    fact(1),
    fact(2, { label: "Steel cup", use: false }),
    fact(3, { source: { type: "text", file: "notes.txt", line: 4, quote: "room 21.5" }, label: "Room" }),
    fact(4, { source: { type: "calc", formula: "F1 - F3" }, label: "Difference" }),
  ];

  it("filters by words, source and state, with the edits on", () => {
    const ids = (q = "", g = "", s: Parameters<typeof filterFacts>[4] = "all", e = {}) => filterFacts(facts, e, q, g, s).map((f) => f.id);
    expect(ids()).toEqual(["F1", "F2", "F3", "F4"]);
    expect(ids("STEEL cup")).toEqual(["F2"]);
    expect(ids("line 4")).toEqual(["F3"]);
    expect(ids("", "Calculated")).toEqual(["F4"]);
    expect(ids("", "data/cups.csv", "unticked")).toEqual(["F2"]);
    expect(ids("", "", "ticked", { F1: { use: false } })).toEqual(["F3", "F4"]);
    expect(ids("glass", "", "changed", { F1: { label: "Glass cup" } })).toEqual(["F1"]);
  });

  it("keeps only real changes", () => {
    let e = editFact({}, facts[0], { value: "70" });
    e = editFact(e, facts[0], { use: false });
    expect(e).toEqual({ F1: { value: "70", use: false } });
    e = editFact(e, facts[0], { value: "61", use: true });
    expect(e).toEqual({});
    expect(editFact({}, facts[0], { note: "" })).toEqual({});
  });

  it("sends the edits, and added facts with a name and a value", () => {
    expect(factsAnswer({ F2: { use: true } }, [{}, { label: " Volume ", value: " 250 ", unit: "mL" }, { label: "No value" }], "  winter ")).toEqual({
      approved: true,
      facts: [{ id: "F2", use: true }],
      added: [{ label: "Volume", value: "250", unit: "mL" }],
      note: "winter",
    });
    expect(factsAnswer({}, [], "")).toEqual({ approved: true, facts: [], added: [] });
  });

  it("tells numbers from words", () => {
    for (const v of ["12", "-0.5", "−3", "1,234.5", "81,5", "1 200", "3.2e-4", "45%", "1.2 ± 0.1", "1.2 +/- 0.1", ".5"]) expect(looksLikeNumber(v), v).toBe(true);
    for (const v of ["", "n/a", "about 5", "12 cups", "-"]) expect(looksLikeNumber(v), v).toBe(false);
  });

  it("says where a fact stands", () => {
    expect(facts.map((f) => sourceText(f.source))).toEqual(["data/cups.csv, line 2, temp", "data/cups.csv, line 3, temp", "notes.txt, line 4", "F1 - F3"]);
  });

  it("stays quick with many rows", () => {
    const many = Array.from({ length: 800 }, (_, i) => fact(i));
    const edits = many.reduce((e, f) => editFact(e, f, { use: false }), {});
    expect(filterFacts(many, edits, "temperature 7", "", "unticked").length).toBeGreaterThan(100);
  });
});

describe("the outline", () => {
  it("moves, adds and places", () => {
    expect(move(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    const same = ["a"];
    expect(move(same, 0, -1)).toBe(same);
    const o = addSection(outline());
    expect(o.sections.map((s) => s.id)).toEqual(["method", "results", "section-4", "conclusion"]);
    expect(outlineProblem(o)).toBe("Give every section a title.");
    const placed = placeFigure(outline(), "plot", "method");
    expect(figureHome(placed, "plot")).toBe("method");
    expect(placed.sections[1].figures).toEqual([]);
    expect(figureHome(placeFigure(outline(), "plot", ""), "plot")).toBe("");
  });

  it("says what is missing", () => {
    expect(outlineProblem(outline())).toBeNull();
    expect(outlineProblem({ ...outline(), title: " " })).toMatch(/title/);
    expect(outlineProblem({ ...outline(), sections: [section("a", { use: false, title: "" })] })).toMatch(/at least one/);
  });

  it("names what stands behind a claim and a figure", () => {
    expect(claimFrom({ text: "x", facts: ["F1", "F9"] }, [fact(1)])).toBe("From Temperature 1: 61 °C; F9");
    expect(claimFrom({ text: "x", facts: [] }, [])).toMatch(/No fact/);
    expect(figureFrom(figure("a"))).toBe("Drawn by Texo from data/cups.csv, columns minute, temp");
    expect(figureFrom(figure("a", { kind: "diagram", shows: "pour, wait" }))).toBe("Drawn by the AI: pour, wait");
  });
});

describe("the writing", () => {
  it("shows who works now", () => {
    const item = (n: number, task: string, status: PlanItem["status"]): PlanItem => ({ n, task, status });
    const step = (n: number, sub: string, resultSummary: string) => ({ n, sub, resultSummary }) as Step;
    const lanes = lanesNow([item(1, "Results", "active"), item(2, "Method", "done"), item(3, "Introduction", "active"), item(4, "Compile", "active")], [step(1, "Results", "Read facts"), step(2, "Method", "x"), step(3, "Results", "Handed in")]);
    expect(lanes).toEqual([
      { lane: "Results", steps: 2, last: "Handed in" },
      { lane: "Introduction", steps: 0, last: "" },
    ]);
  });

  it("lists what the checks took out", () => {
    const s = paperState({ checkpoint: { outline: outline(), drafts: { results: { latex: "", taken: [{ what: "number", text: "93.7", near: "" }, { what: "citation", text: "smith", near: "" }] }, gone: { latex: "" } } } })!;
    expect(takenOut(s)).toEqual([
      { section: "results", text: "a number that isn't on the facts sheet: 93.7" },
      { section: "results", text: "a citation that isn't in the references: smith" },
    ]);
  });
});

describe("the files", () => {
  it("offers results and pictures, not the paper's own output", () => {
    const f = (path: string, isDir = false) => ({ path, isDir });
    const got = candidates([f("data", true), f("data/cups.csv"), f("main.tex"), f("main.pdf"), f("main.log"), f("run.log"), f(".texo/x.json"), f("README.md"), f("figures/cup.PNG"), f("ch/one.tex"), f("ch/one.pdf"), f("plot.pdf")], "main.tex");
    expect(got).toEqual({ data: ["data/cups.csv", "run.log"], pictures: ["figures/cup.PNG", "plot.pdf"] });
  });

  it("sorts what is dropped", () => {
    expect(sortPaths(["C:\\a\\x.CSV", "C:\\a\\p.jpeg", "C:\\a\\tool.exe"])).toEqual({ data: ["C:\\a\\x.CSV"], pictures: ["C:\\a\\p.jpeg"], other: ["C:\\a\\tool.exe"] });
    expect(fileUse("a.docx")).toBeNull();
  });

  it("needs only the idea", () => {
    expect(materialProblem(EMPTY_MATERIAL)).toMatch(/Describe/);
    expect(materialProblem({ ...EMPTY_MATERIAL, idea: "Cups" })).toBeNull();
    expect(readMaterial(undefined)).toEqual(EMPTY_MATERIAL);
  });
});

describe("what the page remembers", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.useFakeTimers();
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    usePaper.setState({ project: null });
  });

  it("comes back per project, with unsent edits", () => {
    usePaper.getState().load("P1");
    usePaper.getState().setMaterial({ idea: "Cups" });
    usePaper.getState().setFacts("r1", { edits: { F1: { use: false } } });
    expect(store.size).toBe(0);
    // Another project: what was typed a moment ago isn't lost.
    usePaper.getState().load("P2");
    expect(usePaper.getState().material.idea).toBe("");
    expect(readSaved(store.get(paperKey("P1"))!).material.idea).toBe("Cups");
    usePaper.getState().load("P1");
    expect(usePaper.getState().facts.r1.edits).toEqual({ F1: { use: false } });
    vi.useRealTimers();
  });

  it("takes the edits along when a paper goes on, and drops them once sent", () => {
    usePaper.getState().load("P1");
    usePaper.getState().setFacts("r1", { note: "n" });
    usePaper.getState().carry("r1", "r2");
    expect(usePaper.getState()).toMatchObject({ shown: "r2", facts: { r2: { note: "n" } } });
    expect(usePaper.getState().facts.r1).toBeUndefined();
    usePaper.getState().sent("r2");
    expect(usePaper.getState().facts).toEqual({});
    expect(readSaved("{broken")).toMatchObject({ shown: null, facts: {} });
    vi.useRealTimers();
  });
});
