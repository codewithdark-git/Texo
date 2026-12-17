import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async () => {} }));
vi.mock("../../../ui", () => ({ toast: () => {} }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { datasetFacts, DatasetStrip } from "./DatasetStrip";
import { groupSteps, stepDatasets } from "./progressModel";

const set = (id: string, over = {}) => ({
  id,
  source: "zenodo",
  sourceLabel: "Zenodo",
  title: `Set ${id}`,
  url: `https://zenodo.org/records/${id}`,
  licence: "cc-by-4.0",
  year: 2021,
  size: "12.0 MB",
  ...over,
});

describe("datasets a step found", () => {
  it("reads only well-formed datasets with a web address", () => {
    const bad = [null, "x", {}, set("2", { url: "javascript:alert(1)" }), set("3", { url: "file:///C:/x" }), set("4", { title: 5 })];
    expect(stepDatasets({ data: { datasets: [set("1"), ...bad] } }).map((d) => d.id)).toEqual(["1"]);
    expect(stepDatasets({ data: { datasets: "no" } })).toEqual([]);
    expect(stepDatasets({ data: { papers: [] } })).toEqual([]);
    expect(stepDatasets({})).toEqual([]);
  });

  it("says the source and the licence, also when there is none", () => {
    const [d] = stepDatasets({ data: { datasets: [set("1")] } });
    expect(datasetFacts(d)).toBe("Zenodo, licence cc-by-4.0, 2021, 12.0 MB");
    const [bare] = stepDatasets({ data: { datasets: [set("1", { licence: null, year: null, size: null })] } });
    expect(datasetFacts(bare)).toBe("Zenodo, licence not stated");
  });

  it("shows three, then offers the rest", () => {
    const html = renderToStaticMarkup(createElement(DatasetStrip, { datasets: ["1", "2", "3", "4", "5"].map((i) => set(i)) }));
    expect(html).toContain('aria-label="Datasets found"');
    expect(html).toContain("Set 3");
    expect(html).not.toContain("Set 4");
    expect(html).toContain("Show 2 more");
    expect(renderToStaticMarkup(createElement(DatasetStrip, { datasets: [set("1", { title: "<b>x</b>" })] }))).toContain("&lt;b&gt;");
    expect(renderToStaticMarkup(createElement(DatasetStrip, { datasets: [] }))).toBe("");
  });

  it("names a group of dataset searches in plain words", () => {
    const step = (n: number) => ({ n, kind: "toolCall" as const, tool: "search_datasets", resultSummary: 'Searched datasets for "x": 4 found', ok: true, ms: 1, at: 0 });
    const [g] = groupSteps([step(1), step(2)]);
    expect(g.summary).toContain("Ran 2 dataset searches");
    expect(g.summary).toContain("8 results");
  });
});
