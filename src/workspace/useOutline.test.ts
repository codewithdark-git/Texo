import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({ getModel: () => undefined, useWorkspace: () => null }));
const { headingAt, sectionTotals } = await import("./useOutline");

const item = (level: number, line: number) => ({ level, line, title: `h${line}`, starred: false });

describe("the outline's word counts", () => {
  it("a heading counts its own words and those of the headings inside it", () => {
    const items = [item(1, 1), item(2, 5), item(3, 8), item(2, 12), item(1, 20)];
    expect(sectionTotals(items, [10, 20, 5, 7, 40])).toEqual([42, 25, 5, 7, 40]);
  });

  it("works for a file that starts deep, and for one without headings", () => {
    expect(sectionTotals([item(3, 1), item(1, 4)], [3, 6])).toEqual([3, 6]);
    expect(sectionTotals([], [])).toEqual([]);
  });

  it("finds the heading a line is under", () => {
    const items = [item(1, 3), item(2, 7)];
    expect([headingAt(items, 1), headingAt(items, 3), headingAt(items, 9)]).toEqual([-1, 0, 1]);
  });
});
