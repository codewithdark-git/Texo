// The thinking behind the "Write a paper" page, without React: reading the
// saved state, which step is on, the edits of the facts sheet and of the
// outline, and which files can be used.

import { isActive, type PlanItem, type RunSummary, type Step } from "../../lib/agentsApi";
import type { Fact, FactEdit, FactSource, FactsPause, Material, Outline, OutlineFigure, OutlinePause, OutlineSection, PaperReport, PaperState } from "./paperTypes";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const dict = <T>(v: unknown): Record<string, T> => (isObj(v) ? (v as Record<string, T>) : {});

export const EMPTY_MATERIAL: Material = { idea: "", files: [], pictures: [], venue: "", length: "" };

/** Material from storage or an earlier run, with anything unexpected left out. */
export function readMaterial(v: unknown): Material {
  if (!isObj(v)) return EMPTY_MATERIAL;
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    idea: text(v.idea),
    files: list(v.files).filter((f): f is string => typeof f === "string"),
    pictures: list<unknown>(v.pictures)
      .filter(isObj)
      .filter((p) => typeof p.path === "string")
      .map((p) => ({ path: p.path as string, caption: text(p.caption) })),
    venue: text(v.venue),
    length: text(v.length),
  };
}

/** The state a paper run saved, or null when it has none yet. */
export function paperState(run: { checkpoint?: unknown } | null | undefined): PaperState | null {
  const c = run?.checkpoint;
  if (!isObj(c)) return null;
  const o = c.outline;
  return {
    material: readMaterial(c.material),
    facts: list(c.facts),
    factsFound: c.factsFound === true,
    factsConfirmed: c.factsConfirmed === true,
    fileNotes: list(c.fileNotes),
    outline: isObj(o) ? { title: String(o.title ?? ""), sections: list(o.sections), figures: list(o.figures), searches: list(o.searches) } : null,
    outlineApproved: c.outlineApproved === true,
    target: typeof c.target === "string" ? c.target : "",
    references: list(c.references),
    drafts: dict(c.drafts),
    figures: dict(c.figures),
    compile: isObj(c.compile) ? (c.compile as unknown as PaperState["compile"]) : null,
    skipped: list(c.skipped),
    warnings: list(c.warnings),
  };
}

export const isFactsPause = (v: unknown): v is FactsPause => isObj(v) && v.type === "paperFacts";
export const isOutlinePause = (v: unknown): v is OutlinePause => isObj(v) && v.type === "paperOutline" && Array.isArray(v.targets);
export const isPaperReport = (v: unknown): v is PaperReport => isObj(v) && v.kind === "paper";

// --------------------------------------------------------------- steps --

export type StepId = "material" | "facts" | "outline" | "writing" | "review";
export const STEPS: [StepId, string][] = [
  ["material", "Material"],
  ["facts", "Facts"],
  ["outline", "Outline"],
  ["writing", "Writing"],
  ["review", "Review"],
];

/** The step a paper is at. */
export function currentStep(run: Pick<RunSummary, "status" | "awaiting" | "hasReport" | "changedFiles"> | null, state: PaperState | null): StepId {
  if (!run) return "material";
  if (run.status === "awaiting_input") {
    if (isFactsPause(run.awaiting)) return "facts";
    if (isOutlinePause(run.awaiting)) return "outline";
  }
  if (!isActive(run.status) && run.hasReport && run.changedFiles > 0) return "review";
  if (!state?.factsConfirmed) return "facts";
  return state.outlineApproved ? "writing" : "outline";
}

export const stepIndex = (id: StepId) => STEPS.findIndex(([s]) => s === id);

/** A paper run that ended before the paper was there can go on. */
export function canGoOn(run: Pick<RunSummary, "status" | "hasReport" | "changedFiles">): boolean {
  return !isActive(run.status) && !(run.hasReport && run.changedFiles > 0) && run.status !== "awaiting_review";
}

// --------------------------------------------------------------- facts --

const NUMBER = /^[+\-−]?(\d[\d\s,.']*|[.,]\d+)(\s*[eE][+-]?\d+)?\s*%?(\s*(±|\+\/-)\s*\d[\d.,]*)?$/;
/** Something Texo can put in as a number. */
export const looksLikeNumber = (value: string) => NUMBER.test(value.trim());

export function sourceText(s: FactSource): string {
  switch (s.type) {
    case "cell":
      return `${s.file}, line ${s.line}, ${s.column}`;
    case "text":
      return `${s.file}, line ${s.line}`;
    case "calc":
      return s.formula;
    case "user":
      return "entered by you";
  }
}

/** The file a fact comes from, or what stands for one. */
export function sourceGroup(s: FactSource): string {
  return s.type === "calc" ? "Calculated" : s.type === "user" ? "Entered by you" : s.file;
}

export type FactShow = "all" | "ticked" | "unticked" | "changed";

/** The fact with the user's edits on it. */
export function withEdit(f: Fact, e: FactEdit | undefined): Fact {
  if (!e) return f;
  return { ...f, use: e.use ?? f.use, label: e.label ?? f.label, value: e.value ?? f.value, unit: e.unit ?? f.unit, note: e.note ?? f.note };
}

/** The facts that match the search, the file and the filter. */
export function filterFacts(facts: Fact[], edits: Record<string, FactEdit>, query: string, group: string, show: FactShow): Fact[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return facts.filter((f) => {
    if (group && sourceGroup(f.source) !== group) return false;
    const now = withEdit(f, edits[f.id]);
    if (show === "ticked" && !now.use) return false;
    if (show === "unticked" && now.use) return false;
    if (show === "changed" && !f.edited && !edits[f.id]) return false;
    if (!words.length) return true;
    const text = `${f.id} ${now.label} ${now.value} ${now.unit} ${sourceText(f.source)} ${now.note ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Puts one change on the edits; a field back at what it was is no change. */
export function editFact(edits: Record<string, FactEdit>, f: Fact, patch: FactEdit): Record<string, FactEdit> {
  const next: FactEdit = { ...edits[f.id], ...patch };
  const was: FactEdit = { use: f.use, label: f.label, value: f.value, unit: f.unit, note: f.note ?? "" };
  for (const k of ["use", "label", "value", "unit", "note"] as const) if (next[k] === was[k]) delete next[k];
  const out = { ...edits };
  if (Object.keys(next).length) out[f.id] = next;
  else delete out[f.id];
  return out;
}

/** The answer to the facts pause. */
export function factsAnswer(edits: Record<string, FactEdit>, added: FactEdit[], note: string) {
  return {
    approved: true,
    facts: Object.entries(edits).map(([id, e]) => ({ ...e, id })),
    added: added.filter((a) => a.label?.trim() && a.value?.trim()).map(({ label, value, unit, note: n }) => ({ label: label!.trim(), value: value!.trim(), unit: unit?.trim() ?? "", ...(n?.trim() ? { note: n.trim() } : {}) })),
    ...(note.trim() ? { note: note.trim() } : {}),
  };
}

// ------------------------------------------------------------- outline --

/** Moves the item at `from` by `by` places; the same list when it can't. */
export function move<T>(items: T[], from: number, by: number): T[] {
  const to = from + by;
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const out = items.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

export function patchSection(o: Outline, id: string, patch: Partial<OutlineSection>): Outline {
  return { ...o, sections: o.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

export function patchFigure(o: Outline, id: string, patch: Partial<OutlineFigure>): Outline {
  return { ...o, figures: o.figures.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

/** The section a figure stands in. */
export const figureHome = (o: Outline, figureId: string): string => o.sections.find((s) => s.figures.includes(figureId))?.id ?? "";

/** Puts a figure in another section. */
export function placeFigure(o: Outline, figureId: string, sectionId: string): Outline {
  return {
    ...o,
    sections: o.sections.map((s) => {
      const rest = s.figures.filter((f) => f !== figureId);
      return s.id === sectionId ? { ...s, figures: [...rest, figureId] } : rest.length === s.figures.length ? s : { ...s, figures: rest };
    }),
  };
}

/** Adds an empty section before the conclusion, or at the end. */
export function addSection(o: Outline): Outline {
  let n = o.sections.length + 1;
  while (o.sections.some((s) => s.id === `section-${n}`)) n++;
  const at = o.sections.findIndex((s) => s.kind === "conclusion");
  const fresh: OutlineSection = { id: `section-${n}`, title: "", kind: "other", purpose: "", claims: [], figures: [], words: 0, use: true };
  const sections = o.sections.slice();
  sections.splice(at < 0 ? sections.length : at, 0, fresh);
  return { ...o, sections };
}

/** Why an outline can't be approved yet, or null. */
export function outlineProblem(o: Outline): string | null {
  const used = o.sections.filter((s) => s.use);
  if (!o.title.trim()) return "Give the paper a title.";
  if (!used.length) return "Tick at least one section.";
  if (used.some((s) => !s.title.trim())) return "Give every section a title.";
  return null;
}

const FIGURE_WORDS: Record<OutlineFigure["kind"], string> = {
  line: "Line chart",
  bar: "Bar chart",
  groupedBar: "Grouped bar chart",
  scatter: "Scatter plot",
  heatmap: "Heat map",
  table: "Table",
  diagram: "Diagram",
  picture: "Your picture",
};
export const figureWord = (f: OutlineFigure) => FIGURE_WORDS[f.kind] ?? "Figure";

/** Where a figure comes from, in words. */
export function figureFrom(f: OutlineFigure): string {
  if (f.kind === "diagram") return f.shows ? `Drawn by the AI: ${f.shows}` : "Drawn by the AI";
  if (f.kind === "picture") return f.file;
  const cols = [f.x, ...(f.y ?? [])].filter(Boolean).join(", ");
  return `Drawn by Texo from ${f.file}${cols ? `, columns ${cols}` : ""}`;
}

/** The facts a claim rests on, in words. */
export function claimFrom(c: OutlineSection["claims"][number], facts: Fact[]): string {
  if (!c.facts.length) return "No fact stands behind it, so it is marked as still to be shown.";
  const words = c.facts.map((id) => {
    const f = facts.find((x) => x.id === id);
    return f ? `${f.label}: ${f.value}${f.unit ? ` ${f.unit}` : ""}` : id;
  });
  return `From ${words.join("; ")}`;
}

// ------------------------------------------------------------- writing --

export interface LaneNow {
  /** The sub-run's name, as its steps carry it. */
  lane: string;
  steps: number;
  last: string;
}

/** The parts being worked on now, with the last thing each did. */
export function lanesNow(plan: PlanItem[], steps: Step[]): LaneNow[] {
  return plan
    .filter((p) => p.status === "active" && p.task !== "Compile")
    .map((p) => {
      const own = steps.filter((s) => s.sub === p.task);
      return { lane: p.task, steps: own.length, last: own.length ? own[own.length - 1].resultSummary : "" };
    });
}

/** What the checks took out of the drafts so far. */
export function takenOut(state: PaperState): { section: string; text: string }[] {
  const words: Record<string, string> = {
    citation: "a citation that isn't in the references",
    reference: "a reference to something that isn't there",
    fact: "a fact that isn't on the sheet",
  };
  const titles = new Map(state.outline?.sections.map((s) => [s.id, s.title]));
  return Object.entries(state.drafts).flatMap(([id, d]) => (d.taken ?? []).map((t) => ({ section: titles.get(id) ?? id, text: `${words[t.what] ?? "a number that isn't on the facts sheet"}: ${t.text}` })));
}

// --------------------------------------------------------------- files --

const DATA = /\.(csv|tsv|tab|dat|json|jsonl|ndjson|txt|log|out|md|markdown)$/i;
const PICTURE = /\.(png|jpe?g|pdf)$/i;
export const DATA_EXTENSIONS = ["csv", "tsv", "tab", "dat", "json", "jsonl", "txt", "log", "out", "md"];
export const PICTURE_EXTENSIONS = ["png", "jpg", "jpeg", "pdf"];

export function fileUse(path: string): "data" | "picture" | null {
  return DATA.test(path) ? "data" : PICTURE.test(path) ? "picture" : null;
}

/** Project files that could be results or pictures: not Texo's own, not the paper's PDF. */
export function candidates(files: { path: string; isDir: boolean }[], main: string | null): { data: string[]; pictures: string[] } {
  const pdf = main?.replace(/\.[^./]+$/, ".pdf");
  const own = files.filter((f) => !f.isDir && !f.path.split("/").some((p) => p.startsWith(".")) && f.path !== pdf).map((f) => f.path);
  const tex = new Set(own.filter((f) => /\.tex$/i.test(f)).map((f) => f.replace(/\.tex$/i, "")));
  return {
    data: own.filter((f) => fileUse(f) === "data" && !(/\.(log|out)$/i.test(f) && tex.has(f.replace(/\.[^.]+$/, ""))) && !/(^|\/)(readme|license)[^/]*$/i.test(f)),
    pictures: own.filter((f) => fileUse(f) === "picture" && !(/\.pdf$/i.test(f) && tex.has(f.replace(/\.pdf$/i, "")))),
  };
}

/** Splits paths by what they are good for. */
export function sortPaths(paths: string[]): { data: string[]; pictures: string[]; other: string[] } {
  const out = { data: [] as string[], pictures: [] as string[], other: [] as string[] };
  for (const p of paths) {
    const use = fileUse(p);
    (use === "data" ? out.data : use === "picture" ? out.pictures : out.other).push(p);
  }
  return out;
}

/** Why the paper can't be started yet, or null. */
export function materialProblem(m: Material): string | null {
  if (!m.idea.trim()) return "Describe what the paper is about first.";
  return null;
}
