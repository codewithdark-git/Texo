// What the palette lists for what was typed. The first character picks the
// list: files by default, ">" commands, "@" headings, ":" a line, "?" help.

import type { OutlineItem } from "../workspace/outlineParser";
import { canRun, type Command } from "./registry";

export type PaletteMode = "files" | "commands" | "headings" | "line" | "help";

export const PREFIXES: readonly { prefix: string; mode: PaletteMode; title: string }[] = [
  { prefix: "", mode: "files", title: "Go to file" },
  { prefix: ">", mode: "commands", title: "Run a command" },
  { prefix: "@", mode: "headings", title: "Go to heading" },
  { prefix: ":", mode: "line", title: "Go to line" },
  { prefix: "?", mode: "help", title: "Show what you can type here" },
];

export function parseInput(text: string): { mode: PaletteMode; query: string } {
  const trimmed = text.trimStart();
  const hit = PREFIXES.find((p) => p.prefix !== "" && trimmed.startsWith(p.prefix));
  return hit ? { mode: hit.mode, query: trimmed.slice(hit.prefix.length).trim() } : { mode: "files", query: trimmed.trim() };
}

// ---- Fuzzy matching ---------------------------------------------------------

export interface Match {
  score: number;
  /** Indexes into the text of the matched characters, in order, for highlighting. */
  positions: number[];
}

// A run outweighs the same letters found at the starts of separate words.
const RUN = 8;
const WORD_START = 8;
const JUMP = -3;
const SEPARATORS = new Set("/\\-_.:, ()[]".split(""));

/** Lower case without accents, one character for each in `text`, so positions stay right. */
function fold(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    out += c < "\x80" ? c.toLowerCase() : (c.normalize("NFD")[0].toLowerCase()[0] ?? c);
  }
  return out;
}

function startsWord(text: string, i: number): boolean {
  if (i === 0 || SEPARATORS.has(text[i - 1])) return true;
  return /[a-z]/.test(text[i - 1]) && /[A-Z]/.test(text[i]);
}

/** The best way to find one word's characters, in order, in the text. */
function matchWord(word: string, text: string, folded: string): Match | null {
  for (let i = 0, at = 0; i < word.length; i++, at++) {
    at = folded.indexOf(word[i], at);
    if (at === -1) return null;
  }
  const n = text.length;
  const back: Int32Array[] = [];
  // row[j]: the best score with the latest character of the word matched at j.
  let row = new Float64Array(n).fill(-Infinity);
  for (let i = 0; i < word.length; i++) {
    const next = new Float64Array(n).fill(-Infinity);
    const from = new Int32Array(n).fill(-1);
    let before = -1; // the best place for the previous character, anywhere before j
    for (let j = i; j < n; j++) {
      if (i > 0 && j > 0 && row[j - 1] > -Infinity && (before === -1 || row[j - 1] > row[before])) before = j - 1;
      if (folded[j] !== word[i]) continue;
      const own = 1 + (startsWord(text, j) ? WORD_START : 0);
      if (i === 0) {
        next[j] = own;
        continue;
      }
      if (before === -1) continue;
      const jump = row[before] + JUMP;
      const run = row[j - 1] + RUN;
      next[j] = own + Math.max(jump, run);
      from[j] = run >= jump ? j - 1 : before;
    }
    back.push(from);
    row = next;
  }
  let end = -1;
  for (let j = 0; j < n; j++) if (row[j] > -Infinity && (end === -1 || row[j] > row[end])) end = j;
  if (end === -1) return null;
  const positions = [end];
  for (let i = word.length - 1; i > 0; i--) positions.unshift(back[i][positions[0]]);
  return { score: row[end], positions };
}

/**
 * How well `text` matches what was typed, or null when it doesn't. Each word
 * typed must be there with its characters in order; the words can come in any
 * order. Runs of characters and starts of words count most, and a shorter text
 * wins a tie.
 */
export function fuzzyScore(query: string, text: string): Match | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const folded = fold(text);
  let score = 0;
  const hits = new Set<number>();
  for (const word of words) {
    const match = matchWord(word, text, folded);
    if (!match) return null;
    score += match.score;
    for (const p of match.positions) hits.add(p);
  }
  if (words.length === 0) return { score: 0, positions: [] };
  const positions = [...hits].sort((a, b) => a - b);
  return { score: score - text.length * 0.05 - positions[0] * 0.05, positions };
}

// ---- The lists --------------------------------------------------------------

export type PaletteItem =
  | { kind: "file"; path: string; positions: number[] }
  /** `positions` index into `label`. */
  | { kind: "command"; command: Command; label: string; positions: number[]; recent: boolean }
  /** `index` is the heading's place in the outline. */
  | { kind: "heading"; heading: OutlineItem; index: number; positions: number[] }
  | { kind: "line"; line: number; column: number }
  | { kind: "help"; prefix: string; title: string };

const FILE_LIMIT = 50;
const IN_NAME = 2;
/** Enough to settle a close call, not to put a poor match above a good one. */
const RECENT_BONUS = 4;

const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;

/** Paths, best first: a match in the file's name beats one in its folders. Nothing typed lists `recent` first. */
export function rankFiles(query: string, paths: readonly string[], recent: readonly string[] = []): PaletteItem[] {
  if (!query.trim()) {
    const known = new Set(paths);
    const first = [...new Set(recent)].filter((p) => known.has(p));
    const taken = new Set(first);
    return [...first, ...paths.filter((p) => !taken.has(p))].slice(0, FILE_LIMIT).map((path) => ({ kind: "file", path, positions: [] }));
  }
  const found: { path: string; score: number; positions: number[] }[] = [];
  for (const path of paths) {
    const nameStart = path.lastIndexOf("/") + 1;
    const name = fuzzyScore(query, path.slice(nameStart));
    const positions = name?.positions.map((p) => p + nameStart);
    const whole = fuzzyScore(query, path);
    if (name && positions) found.push({ path, score: name.score + IN_NAME * positions.length - nameStart * 0.05, positions });
    else if (whole) found.push({ path, ...whole });
  }
  return found
    .sort((a, b) => byScore(a, b) || a.path.localeCompare(b.path))
    .slice(0, FILE_LIMIT)
    .map(({ path, positions }) => ({ kind: "file", path, positions }));
}

export const commandLabel = (c: Pick<Command, "title" | "category">) => (c.category ? `${c.category}: ${c.title}` : c.title);

/** The commands that can run now. Nothing typed lists the ones used last first, then the rest by name. */
export function rankCommands(query: string, commands: readonly Command[], recent: readonly string[] = []): PaletteItem[] {
  const typed = query.trim() !== "";
  const found: { item: PaletteItem; label: string; score: number }[] = [];
  for (const command of commands) {
    if (!canRun(command)) continue;
    const label = commandLabel(command);
    const match = fuzzyScore(query, label);
    if (!match) continue;
    const place = recent.indexOf(command.id);
    const used = place === -1 ? 0 : typed ? RECENT_BONUS : recent.length - place;
    found.push({ item: { kind: "command", command, label, positions: match.positions, recent: place !== -1 }, label, score: match.score + used });
  }
  return found.sort((a, b) => byScore(a, b) || a.label.localeCompare(b.label)).map((f) => f.item);
}

/** The file's headings: in the document's order until something is typed. */
export function rankHeadings(query: string, headings: readonly OutlineItem[]): PaletteItem[] {
  const found: { item: PaletteItem; score: number }[] = [];
  headings.forEach((heading, index) => {
    const match = fuzzyScore(query, heading.title);
    if (match) found.push({ item: { kind: "heading", heading, index, positions: match.positions }, score: match.score });
  });
  return found.sort(byScore).map((f) => f.item);
}

/** "12" or "12:4", with the line kept inside the file. Null when it isn't a line number. */
export function parseLine(query: string, lineCount: number): { line: number; column: number } | null {
  const m = /^(\d+)(?:\s*[:,]\s*(\d+)?)?$/.exec(query.trim());
  if (!m) return null;
  return { line: Math.min(Math.max(1, Number(m[1])), Math.max(1, lineCount)), column: Math.max(1, Number(m[2] ?? 1)) };
}

export interface PaletteSources {
  /** Project paths of the files to offer (hidden ones already left out). */
  files: readonly string[];
  /** Files to list first while nothing is typed, newest first. */
  recentFiles?: readonly string[];
  commands: readonly Command[];
  /** Ids from `recentCommands()`. */
  recentCommands?: readonly string[];
  /** The open file's outline. */
  headings: readonly OutlineItem[];
  /** The open file's length; 0 when no text file is in front. */
  lineCount: number;
}

/** The palette's rows for what was typed, best first. */
export function paletteItems(text: string, from: PaletteSources): PaletteItem[] {
  const { mode, query } = parseInput(text);
  switch (mode) {
    case "files":
      return rankFiles(query, from.files, from.recentFiles);
    case "commands":
      return rankCommands(query, from.commands, from.recentCommands);
    case "headings":
      return rankHeadings(query, from.headings);
    case "line": {
      const at = from.lineCount > 0 ? parseLine(query, from.lineCount) : null;
      return at ? [{ kind: "line", ...at }] : [];
    }
    case "help":
      return PREFIXES.filter((p) => p.mode !== "help").map(({ prefix, title }) => ({ kind: "help", prefix, title }));
  }
}

/** What the palette says when nothing is listed. */
export function emptyText(text: string, from: Pick<PaletteSources, "headings" | "lineCount">): string {
  const { mode, query } = parseInput(text);
  if (mode === "commands") return "No matching commands";
  if (mode === "headings") return from.headings.length === 0 ? "No headings in this file" : "No matching headings";
  if (mode !== "line") return "No matching files";
  if (from.lineCount <= 0) return "Open a text file to go to a line";
  return query ? "Type a line number" : `Type a line number from 1 to ${from.lineCount}`;
}
