// Static markup of the paper's steps: what they say and offer in each state.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("../agents/actions", () => ({ errorText: String, retryRun: vi.fn(), startRun: vi.fn(), startFixerRun: vi.fn(), continueRun: vi.fn() }));

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RunSummary } from "../../lib/agentsApi";
import { ResultActions } from "../agents/progress/ResultSummary";
import { FactsStep } from "./FactsStep";
import { OutlineStep } from "./OutlineStep";
import { paperState } from "./paperLogic";
import { PaperReportView } from "./PaperReportView";
import { usePaper } from "./paperStore";
import { ReviewStep } from "./ReviewStep";
import { WritingStep } from "./WritingStep";

const html = (e: ReactElement) => renderToStaticMarkup(e);
const run = (over: Partial<RunSummary> = {}) =>
  ({
    id: "r1",
    project: "C:/p",
    kind: "paper",
    title: "Write a paper",
    status: "running",
    pendingFiles: 0,
    changedFiles: 0,
    conflictFiles: 0,
    hasReport: false,
    needsAttention: false,
    error: null,
    awaiting: null,
    progress: { phases: [], plan: [], activity: null, counts: {} },
    ...over,
  }) as RunSummary;

const fact = (id: string, over = {}) => ({ id, label: `Temperature ${id}`, value: "81.5", unit: "°C", source: { type: "cell", file: "cups.csv", line: 2, column: "temp" }, use: true, ...over });
const outline = {
  title: "How cups cool",
  sections: [
    { id: "results", title: "Results", kind: "results", purpose: "What was found", claims: [{ text: "Steel stays warm", facts: ["F1"] }, { text: "Lids help", facts: [] }], figures: ["plot"], words: 0, use: true },
  ],
  figures: [{ id: "plot", kind: "line", caption: "Cooling", file: "cups.csv", x: "minute", y: ["temp"], group: "", logX: false, logY: false, shows: "", use: true }],
  searches: [],
};
const state = (over = {}) => paperState({ checkpoint: { material: { idea: "Cups" }, facts: [fact("F1"), fact("F2", { value: "warm", use: false })], factsFound: true, ...over } });

const factsPause = run({ status: "awaiting_input", awaiting: { type: "paperFacts", count: 2, message: "Check the facts." } });
const outlinePause = run({ status: "awaiting_input", awaiting: { type: "paperOutline", message: "Check the outline.", targets: ["paper.tex", "main.tex"], mainHasText: true } });

beforeEach(() => usePaper.setState({ facts: {}, outlines: {} }));

describe("the facts", () => {
  it("can be changed while the paper waits, and only read afterwards", () => {
    const open = html(createElement(FactsStep, { run: factsPause, state: state() }));
    expect(open).toContain("1 of 2 ticked");
    expect(open).toContain("Use these facts");
    expect(open).toContain('aria-label="Value of Temperature F2" aria-invalid="true"');
    expect(open).toContain("cups.csv, line 2, temp");
    const closed = html(createElement(FactsStep, { run: run(), state: state({ factsConfirmed: true }) }));
    expect(closed).not.toContain("Use these facts");
    expect(closed.match(/<input[^>]*disabled=""/g)!.length).toBe(8);
  });

  it("say what is going on while the files are read", () => {
    const h = html(createElement(FactsStep, { run: run(), state: state({ factsFound: false }) }));
    expect(h).toContain("2 numbers so far");
    expect(h).not.toContain("<input");
    expect(html(createElement(FactsStep, { run: run({ status: "failed" }), state: null }))).toContain("read to the end");
  });

  it("can be nothing at all", () => {
    const h = html(createElement(FactsStep, { run: factsPause, state: state({ facts: [] }) }));
    expect(h).toContain("Add a fact");
    expect(h).toContain("Use these facts");
  });
});

describe("the outline", () => {
  it("shows sections, claims with their facts, figures and where it goes", () => {
    const h = html(createElement(OutlineStep, { run: outlinePause, state: state({ factsConfirmed: true, outline }) }));
    expect(h).toContain("From Temperature F1: 81.5 °C");
    expect(h).toContain("No fact stands behind it");
    expect(h).toContain("Line chart. Drawn by Texo from cups.csv, columns minute, temp.");
    expect(h).toContain("The draft replaces the text in it, once you accept the changes.");
    expect(h).toContain("Approve and write");
  });

  it("waits for the planner, and is fixed once approved", () => {
    expect(html(createElement(OutlineStep, { run: run(), state: state({ factsConfirmed: true }) }))).toContain("An agent plans");
    const h = html(createElement(OutlineStep, { run: run(), state: state({ outline, outlineApproved: true, target: "paper.tex" }) }));
    expect(h).toContain("The paper goes to paper.tex.");
    expect(h).not.toContain("Approve and write");
    expect(h).not.toContain("Move Results up");
  });
});

describe("the writing and the review", () => {
  it("names who works and what was taken out", () => {
    const plan = [
      { n: 1, task: "Results", status: "active" as const },
      { n: 2, task: "Abstract", status: "pending" as const },
    ];
    const s = state({ outline, outlineApproved: true, drafts: { results: { latex: "x", taken: [{ what: "number", text: "93.7", near: "" }] } }, references: [{ key: "a" }] });
    const h = html(createElement(WritingStep, { run: run({ progress: { phases: [], plan, activity: null, counts: {} } }), state: s, steps: [] }));
    expect(h).toContain('aria-label="Who works on what"');
    expect(h).toContain("Results: a number that isn&#x27;t on the facts sheet: 93.7");
    expect(h).toContain("1 related paper was added.");
  });

  it("asks for the review before anything is saved", () => {
    const report = { kind: "paper", title: "T", summary: "Texo wrote 6 of 6 sections.", tbd: [{ section: "Results", text: "TBD: rerun" }], compile: { ok: true, rounds: 1, text: "" } };
    const h = html(createElement(ReviewStep, { run: run({ status: "awaiting_review", pendingFiles: 2, changedFiles: 2, hasReport: true }), report }));
    expect(h).toContain("isn&#x27;t in your project yet");
    expect(h).toContain("Review the changes");
    expect(h).toContain("Results: TBD: rerun");
    // A report of a run that was stopped has little in it.
    expect(html(createElement(PaperReportView, { r: { kind: "paper", title: "", summary: "You stopped." } }))).toContain("You stopped.");
  });

  it("leads from the task list to the page", () => {
    const actions = (r: RunSummary) => html(createElement(ResultActions, { run: r, onRetry: () => {} }));
    expect(actions(factsPause)).toContain("Check the facts");
    expect(actions(outlinePause)).toContain("Check the outline");
    expect(actions(outlinePause)).not.toContain("can&#x27;t show yet");
    expect(actions(run({ status: "failed", canContinue: true }))).toContain(">Continue<");
    expect(actions(run({ kind: "task", status: "failed" }))).toContain(">Retry<");
  });
});
