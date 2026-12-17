import { describe, expect, it, vi } from "vitest";

// The editor needs a browser; nothing here touches it.
vi.mock("monaco-editor", () => ({}));
vi.mock("./actions", () => ({ errorText: String, startRun: async () => null }));

import { kitProgressText, packageList } from "../../lib/agentEnvApi";
import type { Estimate, RunSummary } from "../../lib/agentsApi";
import { chosenText, isPolishPlan, polishStatusText, type PolishSection } from "../../lib/polishApi";
import { keptText } from "./ContinueDialog";
import { estimateBasis, estimateText } from "./EstimateLine";
import { limitsOf } from "./LimitFields";

describe("limits", () => {
  it("leaves empty fields to the agent and refuses what can't be a limit", () => {
    expect(limitsOf({ steps: "", minutes: " " })).toEqual({});
    expect(limitsOf({ steps: "40", minutes: "20" })).toEqual({ maxSteps: 40, timeoutSecs: 1200 });
    for (const steps of ["0", "-3", "201", "ten"]) expect(limitsOf({ steps, minutes: "" })).toBeNull();
  });
});

describe("the estimate", () => {
  const e: Estimate = { words: 3120, sections: 6, calls: [10, 30], tokens: [100_000, 1_300_000], minutes: [5, 15], basedOn: 2, maxSteps: 60, maxMinutes: 45 };
  it("says requests, tokens and time, never a price", () => {
    expect(estimateText(e)).toBe("About 10 to 30 requests to the model and 100k to 1.3 million tokens, in 5 to 15 minutes.");
    expect(estimateBasis(e)).toBe("Your document has about 3,120 words. Based on 2 earlier tasks here.");
  });
  it("gives no time before a first task", () => {
    const first = { ...e, calls: [1, 1], tokens: [420, 440], minutes: null, basedOn: 0, words: 0 } as Estimate;
    expect(estimateText(first)).toBe("About 1 request to the model and 400 tokens.");
    expect(estimateBasis(first)).toBe("Texo can tell the time after a first task here.");
  });
});

describe("the environment's texts", () => {
  it("reads package names as people type them", () => {
    expect(packageList("numpy, pandas >= 2, <3\nscipy;  matplotlib")).toEqual(["numpy", "pandas>=2,<3", "scipy", "matplotlib"]);
    expect(packageList("  ")).toEqual([]);
  });
  it("says how far a download is", () => {
    const p = { kit: "node" as const, received: 12_000_000, total: 35_000_000, unpacking: false };
    expect(kitProgressText(p)).toBe("12 of 35 MB");
    expect(kitProgressText({ ...p, total: null })).toBe("12 MB");
    expect(kitProgressText({ ...p, unpacking: true })).toBe("Checking and unpacking…");
  });
});

describe("going on with a task", () => {
  it("says what is kept", () => {
    const item = (n: number, status: string) => ({ n, task: `T${n}`, status });
    const run = { pendingFiles: 1, progress: { phases: [], plan: [item(1, "done"), item(2, "partly")], activity: null, counts: {} } } as unknown as RunSummary;
    expect(keptText(run)).toBe("1 of 2 tasks are settled and won't be done again. Its changes to 1 file are kept, and it goes on from them.");
    expect(keptText({ ...run, pendingFiles: 0, progress: undefined } as unknown as RunSummary)).toBe("It goes on from what it had finished.");
  });
});

describe("polishing", () => {
  const s = (n: number, words: number): PolishSection => ({ n, file: "a.tex", heading: `S${n}`, words, polish: true, places: [], status: "open", note: "" });
  it("counts what is chosen", () => {
    expect(chosenText([s(1, 1200), s(2, 900)], new Set([1, 2]))).toBe("2 sections, about 2,100 words");
    expect(chosenText([s(1, 1200), s(2, 900)], new Set([2]))).toBe("1 section, about 900 words");
    expect(chosenText([s(1, 1200)], new Set())).toBe("Choose at least one section.");
  });
  it("knows its plan and says what became of a section", () => {
    expect(isPolishPlan({ type: "polishPlan", guide: "", sections: [] })).toBe(true);
    expect(isPolishPlan({ type: "rebuttalPlan", concerns: [] })).toBe(false);
    expect(isPolishPlan(null)).toBe(false);
    expect(polishStatusText({ ...s(1, 1), status: "kept" })).toBe("Left as it was");
    expect(polishStatusText({ ...s(1, 1), polish: false })).toBe("Not chosen");
  });
});
