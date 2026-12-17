import { beforeEach, describe, expect, it, vi } from "vitest";

const ws = vi.hoisted(() => ({ active: null as string | null, project: { mainDocument: "main.tex" } }));
vi.mock("./store", () => ({ useWorkspace: { getState: () => ws } }));

import { documentName, forgetDocuments, lookupFolders, noteDocument, ownDocument } from "./documents";

describe("a file's document", () => {
  beforeEach(() => {
    forgetDocuments();
    ws.active = "b/main.tex";
  });

  it("is the main document until it is worked out", () => {
    expect(ownDocument("b/main.tex")).toBe("main.tex");
    // Same-named figures: the one beside the file comes first.
    expect(lookupFolders("b/main.tex")).toEqual(["b", ""]);
  });

  it("also counts for files shown inside the open one", () => {
    noteDocument("b/main.tex", "b/main.tex");
    expect(ownDocument("b/parts/one.tex")).toBe("b/main.tex");
    expect(lookupFolders("b/parts/one.tex")).toEqual(["b", "b/parts"]);
    noteDocument("b/main.tex", null);
    expect(ownDocument("b/main.tex")).toBe("main.tex");
  });

  it("is named with its folder only when the name alone isn't enough", () => {
    const files = ["main.tex", "b/main.tex", "poster.tex"].map((path) => ({ path, isDir: false, size: 1 }));
    expect(documentName("b/main.tex", files)).toBe("b/main.tex");
    expect(documentName("poster.tex", files)).toBe("poster.tex");
    expect(documentName("b/main.tex", undefined)).toBe("main.tex");
  });
});
