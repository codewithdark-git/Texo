import { describe, expect, it, vi } from "vitest";
import type { Issue } from "../lib/api";

vi.mock("./mathHover", () => ({ crossesBlankLine: vi.fn(), findMathAt: vi.fn(), scanStartLine: vi.fn() }));
const { lineErrors } = await import("./liveLens");

const issue = (over: Partial<Issue>): Issue => ({ severity: "error", message: "m", file: "main.tex", line: 1, context: null, ...over });

describe("the notes under lines with an error", () => {
  it("shows one for each line of this file, the first error first", () => {
    const first = issue({ line: 4, message: "Undefined control sequence" });
    const other = issue({ line: 9 });
    expect(lineErrors([first, issue({ line: 4, message: "Missing $ inserted" }), other], "main.tex")).toEqual([first, other]);
  });

  it("leaves out warnings, other files, errors without a line, and what only follows from another error", () => {
    const list = [issue({ severity: "warning" }), issue({ file: "intro.tex" }), issue({ file: null }), issue({ line: null }), issue({ consequence: true })];
    expect(lineErrors(list, "main.tex")).toEqual([]);
  });

  it("a skipped error doesn't use up the line for the real one", () => {
    const real = issue({ line: 4 });
    expect(lineErrors([issue({ line: 4, consequence: true }), real], "main.tex")).toEqual([real]);
  });
});
