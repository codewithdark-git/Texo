// Replace in all files: makes a plan from what the search saw, writes it file
// by file, and can put the old text back. Each file is written only if it
// still holds the text the plan was made from; the others are named.
import { editsFor, minimalEdit, skipText, type ReplaceOutcome, type Skipped, type TextEdit } from "./replaceCore";
import type { FileHits } from "./searchCore";

export interface FilePlan {
  path: string;
  /** The text the edits were made for. */
  text: string;
  edits: TextEdit[];
}

/** A file that was changed, with what it takes to change it back. */
export interface Changed {
  path: string;
  before: string;
  after: string;
}

export interface ReplaceReport {
  /** Matches replaced. */
  matches: number;
  changed: Changed[];
  skipped: Skipped[];
}

/** Writes one file's edits if it still holds `expected` (the workspace store's replaceText). */
export type ReplaceText = (path: string, expected: string, edits: TextEdit[]) => Promise<ReplaceOutcome>;

export function planReplace(files: FileHits[], texts: ReadonlyMap<string, string>, template: string, regex: boolean): FilePlan[] {
  return files.flatMap(({ path, hits }) => {
    const text = texts.get(path);
    return text === undefined ? [] : [{ path, text, edits: editsFor(hits, template, regex) }];
  });
}

export const plannedMatches = (plan: FilePlan[]) => plan.reduce((n, f) => n + f.edits.length, 0);

/** Replaces file after file; `live` turning false (another project opened) stops before the next one. */
export async function runReplace(plan: FilePlan[], replaceText: ReplaceText, live: () => boolean = () => true, since?: string): Promise<ReplaceReport> {
  const report: ReplaceReport = { matches: 0, changed: [], skipped: [] };
  for (const { path, text, edits } of plan) {
    if (!live()) break;
    const outcome = await replaceText(path, text, edits);
    if (outcome.kind === "done") {
      report.matches += edits.length;
      report.changed.push({ path, before: text, after: outcome.after });
    } else report.skipped.push({ path, why: skipText(outcome, since) });
  }
  return report;
}

/** Puts the old text back in every file nobody has changed since. */
export function undoReplace(changed: Changed[], replaceText: ReplaceText, live?: () => boolean): Promise<ReplaceReport> {
  const plan = changed.flatMap(({ path, before, after }) => {
    const edit = minimalEdit(after, before);
    return edit ? [{ path, text: after, edits: [edit] }] : [];
  });
  return runReplace(plan, replaceText, live, "the replacement");
}
