import { describe, expect, it } from "vitest";
import { parseOutline } from "../workspace/outlineParser";
import { emptyText, fuzzyScore, paletteItems, parseInput, parseLine, rankCommands, rankFiles, rankHeadings, type PaletteItem } from "./palette";
import type { Command } from "./registry";

const files = (items: PaletteItem[]) => items.map((i) => (i.kind === "file" ? i.path : "?"));
const names = (items: PaletteItem[]) => items.map((i) => (i.kind === "command" ? i.label : "?"));
const picked = (text: string, positions: number[]) => positions.map((p) => text[p]).join("");

describe("parseInput", () => {
  it("picks the list by the first character", () => {
    expect(parseInput("main")).toEqual({ mode: "files", query: "main" });
    expect(parseInput("")).toEqual({ mode: "files", query: "" });
    expect(parseInput("> compile ")).toEqual({ mode: "commands", query: "compile" });
    expect(parseInput("  @intro")).toEqual({ mode: "headings", query: "intro" });
    expect(parseInput(":12")).toEqual({ mode: "line", query: "12" });
    expect(parseInput("?")).toEqual({ mode: "help", query: "" });
    expect(parseInput("a>b")).toEqual({ mode: "files", query: "a>b" });
  });
});

describe("fuzzyScore", () => {
  const score = (q: string, t: string) => fuzzyScore(q, t)?.score ?? -Infinity;

  it("needs every character, in order", () => {
    expect(fuzzyScore("cmp", "Compile")).not.toBeNull();
    expect(fuzzyScore("pmc", "Compile")).toBeNull();
    expect(fuzzyScore("compiles", "Compile")).toBeNull();
    expect(fuzzyScore("a", "")).toBeNull();
    expect(fuzzyScore("", "anything")).toEqual({ score: 0, positions: [] });
  });

  it("takes words in any order", () => {
    expect(fuzzyScore("pdf show", "Show PDF")?.positions).toEqual([0, 1, 2, 3, 5, 6, 7]);
    expect(fuzzyScore("pdf hide", "Show PDF")).toBeNull();
  });

  it("finds the best place, not the first one", () => {
    // The "s" of "Show" comes first, but "search" is whole further on.
    expect(fuzzyScore("search", "Show Search")?.positions).toEqual([5, 6, 7, 8, 9, 10]);
    expect(fuzzyScore("sb", "Toggle Side Bar")?.positions).toEqual([7, 12]);
  });

  it("puts runs and starts of words first", () => {
    expect(score("out", "Outline")).toBeGreaterThan(score("out", "Open a cut"));
    expect(score("gl", "Go to Line")).toBeGreaterThan(score("gl", "Toggling"));
    expect(score("cv", "codeVisual")).toBeGreaterThan(score("cv", "recover"));
    expect(score("main", "main.tex")).toBeGreaterThan(score("main", "main-supplement.tex"));
  });

  it("ignores case and accents, and keeps positions right", () => {
    expect(fuzzyScore("resume", "Résumé")?.positions).toEqual([0, 1, 2, 3, 4, 5]);
    expect(fuzzyScore("É", "etude")?.positions).toEqual([0]);
    expect(fuzzyScore("x", "İİx")?.positions).toEqual([2]);
    expect(fuzzyScore("数学", "第一 数学")?.positions).toEqual([3, 4]);
  });
});

describe("files", () => {
  const paths = ["main.tex", "sections/introduction.tex", "sections/method.tex", "figures/main/plot.pdf", "refs.bib", "thesis/domain.tex"];

  it("lists every file, the recent ones first, until something is typed", () => {
    expect(files(rankFiles("", paths))).toEqual(paths);
    expect(files(rankFiles(" ", paths, ["refs.bib", "gone.tex", "main.tex", "refs.bib"])).slice(0, 3)).toEqual(["refs.bib", "main.tex", "sections/introduction.tex"]);
  });

  it("puts a match in the name above one in the folders", () => {
    const found = files(rankFiles("main", paths));
    expect(found[0]).toBe("main.tex");
    expect(found.indexOf("thesis/domain.tex")).toBeLessThan(found.indexOf("figures/main/plot.pdf"));
    expect(files(rankFiles("secmeth", paths))).toEqual(["sections/method.tex"]);
    expect(files(rankFiles("zzz", paths))).toEqual([]);
  });

  it("marks the matched characters in the whole path", () => {
    const [item] = rankFiles("method", paths);
    expect(item.kind === "file" && picked(item.path, item.positions)).toBe("method");
    expect(item.kind === "file" && item.positions[0]).toBe(9);
  });

  it("stays quick and short in a large project", () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `chapters/part-${i % 40}/section-${i}/draft-${i}.tex`);
    const start = performance.now();
    expect(rankFiles("chapsecdraft99", many)).toHaveLength(50);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("commands", () => {
  const make = (id: string, title: string, category?: string, when?: () => boolean): Command => ({ id, title, category, when, run: () => {} });
  const list = [
    make("view.explorer", "Show Explorer", "View"),
    make("compile.run", "Compile", "Document"),
    make("view.output", "Show Output", "View"),
    make("app.settings", "Open Settings"),
    make("file.new", "New File", "File", () => false),
  ];

  it("lists the recently used first, then the rest by name, without those that can't run", () => {
    const items = rankCommands("", list, ["app.settings", "gone", "view.output"]);
    expect(names(items)).toEqual(["Open Settings", "View: Show Output", "Document: Compile", "View: Show Explorer"]);
    expect(items.map((i) => i.kind === "command" && i.recent)).toEqual([true, true, false, false]);
  });

  it("searches the category and the title together", () => {
    expect(names(rankCommands("view", list)).sort()).toEqual(["View: Show Explorer", "View: Show Output"]);
    const [best] = rankCommands("settings", list);
    expect(best.kind === "command" && picked(best.label, best.positions)).toBe("Settings");
    expect(rankCommands("new file", list)).toEqual([]);
  });

  it("lets recent use settle a close call, not a clear one", () => {
    expect(names(rankCommands("show", list))[0]).toBe("View: Show Output");
    expect(names(rankCommands("show", list, ["view.explorer"]))[0]).toBe("View: Show Explorer");
    expect(names(rankCommands("comp", [...list, make("x", "Copy to my page")], ["x"]))[0]).toBe("Document: Compile");
  });
});

describe("headings", () => {
  const outline = parseOutline("\\section{Method}\n\\subsection{Data}\n\\section{Results}\n\\subsection{Method checks}\n");
  const titles = (q: string) => rankHeadings(q, outline).map((i) => (i.kind === "heading" ? `${i.index} ${i.heading.title}` : "?"));

  it("keeps the document's order until something is typed, and says which heading it is", () => {
    expect(titles("")).toEqual(["0 Method", "1 Data", "2 Results", "3 Method checks"]);
    expect(titles("meth")).toEqual(["0 Method", "3 Method checks"]);
  });
});

describe("parseLine", () => {
  it("reads a line, with a column after a colon or a comma", () => {
    expect(parseLine("12", 100)).toEqual({ line: 12, column: 1 });
    expect(parseLine("12:4", 100)).toEqual({ line: 12, column: 4 });
    expect(parseLine(" 12, 4 ", 100)).toEqual({ line: 12, column: 4 });
    expect(parseLine("12:", 100)).toEqual({ line: 12, column: 1 });
  });

  it("stays inside the file and refuses the rest", () => {
    expect(parseLine("900", 100)).toEqual({ line: 100, column: 1 });
    expect(parseLine("0:0", 100)).toEqual({ line: 1, column: 1 });
    for (const q of ["", "x", "-3", "1.5", "12:a"]) expect(parseLine(q, 100)).toBeNull();
  });
});

describe("paletteItems", () => {
  const from = {
    files: ["main.tex", "refs.bib"],
    recentFiles: ["refs.bib"],
    commands: [{ id: "compile.run", title: "Compile", run: () => {} }, { id: "app.settings", title: "Settings", run: () => {} }],
    recentCommands: ["app.settings"],
    headings: parseOutline("\\section{One}"),
    lineCount: 40,
  };

  it("lists what the prefix asks for", () => {
    expect(files(paletteItems("", from))).toEqual(["refs.bib", "main.tex"]);
    expect(names(paletteItems(">", from))).toEqual(["Settings", "Compile"]);
    expect(paletteItems("@one", from)).toMatchObject([{ kind: "heading", index: 0 }]);
    expect(paletteItems(":7", from)).toEqual([{ kind: "line", line: 7, column: 1 }]);
    expect(paletteItems(":", from)).toEqual([]);
    expect(paletteItems(":7", { ...from, lineCount: 0 })).toEqual([]);
    expect(paletteItems("?", from).map((i) => i.kind === "help" && i.prefix)).toEqual(["", ">", "@", ":"]);
  });

  it("says why a list is empty", () => {
    expect(emptyText("zz", from)).toBe("No matching files");
    expect(emptyText(">zz", from)).toBe("No matching commands");
    expect(emptyText("@zz", from)).toBe("No matching headings");
    expect(emptyText("@", { ...from, headings: [] })).toBe("No headings in this file");
    expect(emptyText(":", from)).toBe("Type a line number from 1 to 40");
    expect(emptyText(":x", from)).toBe("Type a line number");
    expect(emptyText(":4", { ...from, lineCount: 0 })).toBe("Open a text file to go to a line");
  });
});
