// Replace in all files, without the files: what matches become, the plan, the
// search's time limit, and what the panel says.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./EditorPane", () => ({ revealSource: () => {} }));
vi.mock("./store", () => ({ useWorkspace: Object.assign(() => undefined, { getState: () => ({}) }), getModel: () => undefined }));
// A server render has no document; the dialog's frame isn't what is tested here.
vi.mock("../components/Dialog", () => ({
  ConfirmDialog: ({ title, message, confirmLabel }: { title: string; message: unknown; confirmLabel: string }) => createElement("div", null, title, message as never, confirmLabel),
}));

import { applyEdits, editsFor, expandReplacement, minimalEdit, skipText, type ReplaceOutcome, type TextEdit } from "./replaceCore";
import { plannedMatches, planReplace, runReplace, undoReplace } from "./replaceFiles";
import { compileQuery, searchText, type SearchOptions } from "./searchCore";
import { ConfirmReplace, HitText, ReplaceNote } from "./SearchPanel";
import { createFinder, searchProject, SLOW_PATTERN, type WorkerLike } from "./searchRunner";
import { putBackText, replacedText, searchable } from "./searchState";

const plain: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false };
const regex = { ...plain, regex: true };
const hits = (text: string, query: string, options: SearchOptions) => searchText(text, compileQuery(query, options) as RegExp);
const replaced = (text: string, query: string, to: string, options = plain) => applyEdits(text, editsFor(hits(text, query, options), to, options.regex));

describe("what a match becomes", () => {
  it("is the text as typed for a plain search, dollars and all", () => {
    expect(replaced("cost and Cost", "cost", "$1 $& $$")).toBe("$1 $& $$ and $1 $& $$");
    expect(replaced("a-b a-b", "a-b", "")).toBe(" ");
  });

  it("keeps to match case and whole word", () => {
    expect(replaced("Cat cat catalogue", "cat", "dog", { ...plain, caseSensitive: true })).toBe("Cat dog dogalogue");
    expect(replaced("Cat cat catalogue", "cat", "dog", { ...plain, wholeWord: true })).toBe("dog dog catalogue");
  });

  it("puts in the groups of a regular expression", () => {
    expect(replaced("\\textbf{one} \\textbf{two}", "\\\\textbf\\{(\\w+)\\}", "\\emph{$1}", regex)).toBe("\\emph{one} \\emph{two}");
    expect(replaced("ab", "(?<first>a)(b)", "$2$<first>[$&][$0]$$1", regex)).toBe("ba[ab][ab]$1");
    // A group that took no part is empty; one that doesn't exist stays as typed.
    expect(replaced("b", "(a)?(b)", "<$1$2$3>", regex)).toBe("<b$3>");
    // LaTeX maths in the replacement means what it says.
    expect(replaced("x", "x", "$x$ \\n", regex)).toBe("$x$ \\n");
  });

  it("reads $12 as group 12, or as group 1 and a 2", () => {
    const hit = { text: "", groups: ["one"] };
    expect(expandReplacement("$12", hit, true)).toBe("one2");
    expect(expandReplacement("$12", { text: "", groups: Array.from({ length: 12 }, (_, i) => `g${i + 1}`) }, true)).toBe("g12");
    expect(expandReplacement("$01", hit, true)).toBe("one");
  });

  it("knows where each match is in the file, with either kind of line ending", () => {
    for (const text of ["a x\nx b\n\n x", "a x\r\nx b\r\n\r\n x"]) {
      for (const h of hits(text, "x", plain)) expect(text.slice(h.offset, h.offset + h.text.length)).toBe("x");
      expect(replaced(text, "x", "long")).toBe(text.replace(/x/g, "long"));
    }
  });
});

describe("minimalEdit", () => {
  it("is the smallest change from one text to another", () => {
    expect(minimalEdit("same", "same")).toBeNull();
    const pairs: [string, string][] = [["abc", "abXc"], ["aaa", "aa"], ["", "x"], ["x", ""], ["abcabc", "abc"]];
    for (const [a, b] of pairs) expect(applyEdits(a, [minimalEdit(a, b)!])).toBe(b);
    expect(minimalEdit("one two three", "one 2 three")).toEqual({ start: 4, end: 7, text: "2" });
  });
});

/** Files in memory behind the same check the store and the backend make. */
function disk(files: Record<string, string>) {
  const replaceText = async (path: string, expected: string, edits: TextEdit[]): Promise<ReplaceOutcome> => {
    if (path === "locked.tex") return { kind: "failed", message: "The file is in use." };
    if (files[path] !== expected) return { kind: "skipped", why: "changed" };
    return { kind: "done", after: (files[path] = applyEdits(expected, edits)) };
  };
  return { files, replaceText };
}
const planFor = (files: Record<string, string>, query: string, to: string) =>
  planReplace(
    Object.entries(files).map(([path, text]) => ({ path, hits: hits(text, query, plain) })),
    new Map(Object.entries(files)),
    to,
    false,
  );

describe("replacing in files", () => {
  it("changes every file, and puts them all back", async () => {
    const before = { "main.tex": "cat and cat", "a.tex": "cat" };
    const { files, replaceText } = disk({ ...before });
    const plan = planFor(files, "cat", "dog");
    expect(plannedMatches(plan)).toBe(3);
    const report = await runReplace(plan, replaceText);
    expect(files).toEqual({ "main.tex": "dog and dog", "a.tex": "dog" });
    expect(replacedText(report)).toBe("Replaced 3 matches in 2 files.");
    const back = await undoReplace(report.changed, replaceText);
    expect(files).toEqual(before);
    expect(putBackText(back)).toBe("Put back 2 files.");
  });

  it("leaves out and names a file that changed since, or can't be written", async () => {
    const { files, replaceText } = disk({ "main.tex": "cat", "a.tex": "cat", "locked.tex": "cat" });
    const plan = planFor(files, "cat", "dog");
    files["a.tex"] = "a cat";
    const report = await runReplace(plan, replaceText);
    expect(files).toEqual({ "main.tex": "dog", "a.tex": "a cat", "locked.tex": "cat" });
    expect(report.matches).toBe(1);
    expect(report.skipped).toEqual([
      { path: "a.tex", why: "It changed since the search." },
      { path: "locked.tex", why: "The file is in use." },
    ]);
  });

  it("doesn't undo a file edited after the replacement", async () => {
    const { files, replaceText } = disk({ "main.tex": "cat", "a.tex": "cat" });
    const { changed } = await runReplace(planFor(files, "cat", "dog"), replaceText);
    files["main.tex"] = "dog, and more";
    const back = await undoReplace(changed, replaceText);
    expect(files).toEqual({ "main.tex": "dog, and more", "a.tex": "cat" });
    expect(back.skipped).toEqual([{ path: "main.tex", why: "It changed since the replacement." }]);
  });

  it("stops when another project opens", async () => {
    const { files, replaceText } = disk({ "main.tex": "cat", "a.tex": "cat" });
    let left = 1;
    await runReplace(planFor(files, "cat", "dog"), replaceText, () => left-- > 0);
    expect(files).toEqual({ "main.tex": "dog", "a.tex": "cat" });
  });

  it("has a reason for every file it skips", () => {
    for (const why of ["changed", "conflict", "notText"] as const) expect(skipText({ kind: "skipped", why })).toMatch(/\.$/);
  });
});

describe("running a search", () => {
  const texts: Record<string, string> = { "a.tex": "x x", "b.tex": "none", "c.tex": "x" };
  const read = async (p: string) => texts[p] ?? null;
  const fakeWorker = (): WorkerLike => ({ postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null });

  it("reads every file, keeps the texts it found something in, and stops at the limit", async () => {
    const paths = [...Object.keys(texts), "gone.tex"];
    const all = await searchProject(paths, read, createFinder("x", plain), () => true);
    expect(all).toMatchObject({ total: 3, capped: false });
    expect([...all!.texts.keys()]).toEqual(["a.tex", "c.tex"]);
    expect(await searchProject(paths, read, createFinder("x", plain), () => true, 2)).toMatchObject({ total: 2, capped: true });
    expect(await searchProject(paths, read, createFinder("x", plain), () => false)).toBeNull();
  });

  it("runs a regular expression in a worker, and stops one that takes too long", async () => {
    vi.useFakeTimers();
    const worker = fakeWorker();
    const finder = createFinder("(x+)+y", regex, () => worker, 1000);
    const asked = finder.find([{ path: "a.tex", text: "xxx" }], 10);
    expect(worker.postMessage).toHaveBeenCalledWith({ files: [{ path: "a.tex", text: "xxx" }], query: "(x+)+y", options: regex, limit: 10 });
    const outcome = expect(asked).rejects.toThrow(SLOW_PATTERN);
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("passes on what the worker found, and a new search ends the old one", async () => {
    const worker = fakeWorker();
    const finder = createFinder("x", regex, () => worker);
    const first = finder.find([], 10);
    const found = { files: [], total: 0, capped: false };
    worker.onmessage!({ data: found } as unknown as MessageEvent);
    expect(await first).toBe(found);
    const second = finder.find([], 10);
    finder.stop();
    await expect(second).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("never reads Texo's own files, figures or huge files", () => {
    const file = (path: string, size = 10) => searchable({ path, size, isDir: false } as never);
    expect([file("main.tex"), file("refs.bib"), file("notes.md")]).toEqual([true, true, true]);
    expect([file(".texo/ai/notes.md"), file("fig.png"), file("paper.pdf"), file("big.tex", 3 * 1024 * 1024)]).toEqual([false, false, false, false]);
  });
});

describe("the search panel", () => {
  const html = renderToStaticMarkup;
  const [hit] = hits("see the cat here", "cat", plain);

  it("shows a match, or what it becomes", () => {
    expect(html(createElement(HitText, { hit, to: null }))).toMatch(/see the <mark[^>]*>cat<\/mark> here/);
    expect(html(createElement(HitText, { hit, to: "dog" }))).toMatch(/see the <del[^>]*>cat<\/del><ins[^>]*>dog<\/ins> here/);
    // Less of the line comes first then, so the new text fits in a narrow side bar.
    const [far] = hits("a long way into the line a cat", "cat", plain);
    expect(html(createElement(HitText, { hit: far, to: "dog" }))).toMatch(/>…[^<]{6,12}<del/);
    expect(html(createElement(HitText, { hit, to: "" }))).not.toContain("<ins");
  });

  it("asks with exact counts", () => {
    const at = (start: number) => ({ start, end: start, text: "" });
    const plan = [
      { path: "a.tex", text: "", edits: [at(0), at(1)] },
      { path: "b.tex", text: "", edits: [at(0)] },
    ];
    const ask = (replacement: string) => html(createElement(ConfirmReplace, { plan, query: "cat", replacement, onConfirm: () => {}, onClose: () => {} }));
    expect(ask("dog")).toContain("Replace 3 matches in 2 files?");
    expect(ask("dog")).toContain("Replaces “cat” with “dog”.");
    expect(ask("")).toContain("Removes “cat”.");
  });

  it("says how it went, names the files left alone, and offers Undo only while there is something to undo", () => {
    const changed = [{ path: "a.tex", before: "a", after: "b" }];
    const note = (over: object) =>
      html(createElement(ReplaceNote, { last: { project: "p", text: "Replaced 1 match in 1 file.", skipped: [], changed, ...over }, busy: false, onUndo: () => {} }));
    expect(note({})).toContain(">Undo</button>");
    expect(note({ changed: [] })).not.toContain("Undo");
    const skipped = Array.from({ length: 7 }, (_, i) => ({ path: `f${i}.tex`, why: "It changed since the search." }));
    expect(note({ skipped: skipped.slice(0, 1) })).toMatch(/1 file was left as it is:.*f0\.tex.*It changed since the search\./s);
    expect(note({ skipped })).toMatch(/7 files were left as they are:.*f4\.tex.*and 2 more/s);
  });
});
