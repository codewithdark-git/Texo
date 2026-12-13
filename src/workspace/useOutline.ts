// The headings of the file in front, kept up to date while it is edited. The
// Explorer's outline, the breadcrumbs and the palette's "@" all read them here.
import { useEffect, useMemo, useState } from "react";
import { countMarkdownWords, countWords } from "../lib/wordcount";
import { parseMarkdownOutline, parseOutline, type OutlineItem } from "./outlineParser";
import { getModel, useWorkspace } from "./store";

/** The outline parser for a file, or null if it has no outline. */
function parserFor(path: string | null): ((text: string) => OutlineItem[]) | null {
  if (!path) return null;
  if (/\.tex$/i.test(path)) return parseOutline;
  if (/\.(md|markdown)$/i.test(path)) return parseMarkdownOutline;
  return null;
}

export const hasOutline = (path: string | null) => parserFor(path) !== null;

const NONE: OutlineItem[] = [];

/** A file's headings right now, from its open model. */
export function outlineOf(path: string | null): OutlineItem[] {
  const parse = parserFor(path);
  const model = path && parse ? getModel(path) : undefined;
  return model && parse ? parse(model.getValue()) : NONE;
}

export function useOutline(): OutlineItem[] {
  const active = useWorkspace((s) => s.active);
  const isText = useWorkspace((s) => (s.active ? s.views[s.active]?.kind === "text" : false));
  const [items, setItems] = useState<OutlineItem[]>(NONE);

  useEffect(() => {
    const model = active && isText && hasOutline(active) ? getModel(active) : undefined;
    if (!model) {
      setItems(NONE);
      return;
    }
    setItems(outlineOf(active));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setItems(outlineOf(active)), 250);
    });
    return () => {
      clearTimeout(timer);
      sub.dispose();
    };
  }, [active, isText]);

  return items;
}

/** The words under each of `items`, with those of the headings inside it. */
export function useSectionWords(items: readonly OutlineItem[]): number[] {
  const active = useWorkspace((s) => s.active);
  return useMemo(() => {
    const model = active ? getModel(active) : undefined;
    if (!model || !active || items.length === 0) return [];
    const lines = model.getLinesContent();
    const count = /\.tex$/i.test(active) ? countWords : countMarkdownWords;
    const own = items.map((item, i) => count(lines.slice(item.line, (items[i + 1]?.line ?? lines.length + 1) - 1).join("\n")));
    return sectionTotals(items, own);
  }, [active, items]);
}

/** Adds to each heading what its deeper headings hold. */
export function sectionTotals(items: readonly OutlineItem[], own: readonly number[]): number[] {
  return items.map((item, i) => {
    let sum = own[i];
    for (let j = i + 1; j < items.length && items[j].level > item.level; j++) sum += own[j];
    return sum;
  });
}

/** The place in `items` of the heading `line` is under, or -1 above the first one. */
export function headingAt(items: readonly OutlineItem[], line: number): number {
  return items.reduce((found, item, i) => (item.line <= line ? i : found), -1);
}
