// What a paper run keeps (src-tauri/src/agents/paper): the state saved in
// `AgentRun.checkpoint`, the two pauses and the report.

export interface Material {
  idea: string;
  /** Project files with results, notes and logs. */
  files: string[];
  pictures: { path: string; caption: string }[];
  venue: string;
  length: string;
}

export type FactSource =
  | { type: "cell"; file: string; line: number; column: string }
  | { type: "text"; file: string; line: number; quote: string }
  | { type: "calc"; formula: string }
  | { type: "user" };

export interface Fact {
  id: string;
  label: string;
  value: string;
  /** As it stands in the file, when that differs. */
  written?: string;
  unit: string;
  source: FactSource;
  note?: string;
  use: boolean;
  edited?: boolean;
  was?: string;
}

/** A row the user changed or added; fields left out stay as they were. */
export interface FactEdit {
  id?: string;
  use?: boolean;
  label?: string;
  value?: string;
  unit?: string;
  note?: string;
}

export type SectionKind = "abstract" | "introduction" | "related" | "method" | "results" | "discussion" | "limitations" | "conclusion" | "other";

export interface OutlineSection {
  id: string;
  title: string;
  kind: SectionKind;
  purpose: string;
  claims: { text: string; facts: string[] }[];
  figures: string[];
  words: number;
  use: boolean;
}

export type FigureKind = "line" | "bar" | "groupedBar" | "scatter" | "heatmap" | "table" | "diagram" | "picture";

export interface OutlineFigure {
  id: string;
  kind: FigureKind;
  caption: string;
  file: string;
  x: string;
  y: string[];
  group: string;
  logX: boolean;
  logY: boolean;
  shows: string;
  use: boolean;
}

export interface Outline {
  title: string;
  sections: OutlineSection[];
  figures: OutlineFigure[];
  searches: string[];
}

export interface Draft {
  latex: string;
  taken: { what: string; text: string; near: string }[];
  problem?: string | null;
}

export interface PaperState {
  material: Material;
  facts: Fact[];
  factsFound: boolean;
  factsConfirmed: boolean;
  fileNotes: string[];
  outline: Outline | null;
  outlineApproved: boolean;
  target: string;
  references: { key: string; title: string; year: number | null; id: string; why: string }[];
  drafts: Record<string, Draft>;
  figures: Record<string, Draft>;
  compile: { ok: boolean | null; rounds: number; text: string } | null;
  skipped: string[];
  warnings: string[];
}

/** The pause for the facts sheet; the facts are in the saved state. */
export interface FactsPause {
  type: "paperFacts";
  count: number;
  message: string;
}

/** The pause for the outline. */
export interface OutlinePause {
  type: "paperOutline";
  message: string;
  /** Files the paper can go to; the first is what Texo suggests. */
  targets: string[];
  mainHasText: boolean;
}

export interface PaperReport {
  kind: "paper";
  title: string;
  summary: string;
  target?: string;
  sections?: { id: string; title: string; words: number; state: "done" | "gaps" | "missing" }[];
  facts?: { id: string; label: string; value: string; source: string; entered: boolean; places: string[] }[];
  figures?: { id: string; caption: string; table: boolean; source: string; placed: boolean }[];
  references?: { key: string; title: string; year: number | null; id: string; why: string; cited: boolean }[];
  tbd?: { section: string; text: string }[];
  unverified?: string[];
  skipped?: string[];
  warnings?: string[];
  editorNotes?: string;
  compile?: { ok: boolean | null; rounds: number; text: string } | null;
}
