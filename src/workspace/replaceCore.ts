// Replacing what the project search found: what each match becomes, the edits
// for a file, and the words that report how it went. Pure; replaceFiles.ts
// does the writing.
import type { SearchHit } from "./searchCore";

/** One change to a text: the characters from `start` to `end` become `text`. */
export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/**
 * What a match becomes. With a regular expression, $1 to $99 and $<name> are
 * its groups, $& (or $0) the whole match and $$ a dollar sign; anything else
 * stays as typed, so `\textbf{$1}` and `$x$` mean what they say.
 */
export function expandReplacement(template: string, hit: Pick<SearchHit, "text" | "groups" | "names">, regex: boolean): string {
  if (!regex) return template;
  const { text, groups, names } = hit;
  return template.replace(/\$(?:([$&])|(\d\d?)|<([^>]*)>)/g, (whole, sign: string | undefined, digits: string | undefined, name: string | undefined) => {
    if (sign) return sign === "$" ? "$" : text;
    if (name !== undefined) return names ? (names[name] ?? "") : whole;
    if (digits === "0") return text;
    // "$12" is group 12, or group 1 and a "2" when there are fewer groups.
    const all = Number(digits);
    if (all >= 1 && all <= groups.length) return groups[all - 1] ?? "";
    const first = Number(digits![0]);
    if (digits!.length === 2 && first >= 1 && first <= groups.length) return (groups[first - 1] ?? "") + digits![1];
    return whole;
  });
}

export function editsFor(hits: SearchHit[], template: string, regex: boolean): TextEdit[] {
  return hits.map((h) => ({ start: h.offset, end: h.offset + h.text.length, text: expandReplacement(template, h, regex) }));
}

/** The text with every edit made. The edits are in order and don't overlap. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  let out = "";
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.start) + e.text;
    at = e.end;
  }
  return out + text.slice(at);
}

/** The one edit that turns `from` into `to`, leaving the same start and end alone; null when they are equal. */
export function minimalEdit(from: string, to: string): TextEdit | null {
  if (from === to) return null;
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let tail = 0;
  while (tail < max - start && from.charCodeAt(from.length - 1 - tail) === to.charCodeAt(to.length - 1 - tail)) tail++;
  return { start, end: from.length - tail, text: to.slice(start, to.length - tail) };
}

/** Why a file was left as it is. */
export type SkipReason = "changed" | "conflict" | "notText";

export type ReplaceOutcome = { kind: "done"; after: string } | { kind: "skipped"; why: SkipReason } | { kind: "failed"; message: string };

export interface Skipped {
  path: string;
  why: string;
}

/** `since`: what the file was last seen at. */
export function skipText(outcome: Exclude<ReplaceOutcome, { kind: "done" }>, since = "the search"): string {
  if (outcome.kind === "failed") return outcome.message;
  switch (outcome.why) {
    case "changed":
      return `It changed since ${since}.`;
    case "conflict":
      return "It changed on disk while you had unsaved edits. Settle that first.";
    case "notText":
      return "It isn't saved as UTF-8 text.";
  }
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const matchCount = (n: number) => count(n, "match", "matches");

/** Long search and replace texts, shortened for a sentence. */
export const quoted = (text: string) => `“${text.length > 60 ? `${text.slice(0, 60)}…` : text}”`;
