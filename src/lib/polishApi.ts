// "Polish the writing" (src-tauri/src/agents/kinds/polish.rs): the style
// guide and sections the run asks about, and its report.
import type { Report } from "./agentsApi";

export type PolishStatus = "open" | "polished" | "unchanged" | "kept";

export interface PolishSection {
  n: number;
  file: string;
  heading: string;
  words: number;
  polish: boolean;
  places: { quote: string; why: string }[];
  status: PolishStatus;
  note: string;
}

/** `run.awaiting` while a polish run waits for its style guide to be agreed. */
export interface PolishPlan {
  type: "polishPlan";
  /** One rule a line. */
  guide: string;
  sections: PolishSection[];
}

export interface PolishReport extends Report {
  kind: "polish";
  summary: string;
  guide: string;
  sections: PolishSection[];
  /** Null when Texo couldn't check it with a compile. */
  compiled: boolean | null;
}

export interface PolishAnswer {
  approved: boolean;
  guide?: string;
  /** The numbers of the sections to rewrite. */
  sections?: number[];
}

export function isPolishPlan(awaiting: unknown): awaiting is PolishPlan {
  const a = awaiting as Partial<PolishPlan> | null;
  return typeof a === "object" && a !== null && a.type === "polishPlan" && typeof a.guide === "string" && Array.isArray(a.sections);
}

export function isPolishReport(r: Report | null | undefined): r is PolishReport {
  return r?.kind === "polish" && Array.isArray((r as PolishReport).sections);
}

const STATUS_TEXT: Record<PolishStatus, string> = {
  open: "Not reached",
  polished: "Rewritten",
  unchanged: "Already reads well",
  kept: "Left as it was",
};

export const polishStatusText = (s: PolishSection): string => (s.polish ? (STATUS_TEXT[s.status] ?? STATUS_TEXT.open) : "Not chosen");

/** "3 sections, about 2,400 words". */
export function chosenText(sections: PolishSection[], chosen: ReadonlySet<number>): string {
  const on = sections.filter((s) => chosen.has(s.n));
  if (!on.length) return "Choose at least one section.";
  const words = on.reduce((sum, s) => sum + s.words, 0);
  return `${on.length === 1 ? "1 section" : `${on.length} sections`}, about ${words.toLocaleString("en-US")} words`;
}
