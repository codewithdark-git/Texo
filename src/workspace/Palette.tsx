// The palette under the search box: files, or with a first character commands,
// headings and line numbers (src/commands/palette.ts says which and in what
// order). The arrow keys move, Enter picks, Esc goes back.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FileIcon } from "../components/icons";
import { Kbd } from "../components/ui/Kbd";
import { emptyText, paletteItems, parseInput, type PaletteItem } from "../commands/palette";
import { recentCommands, rememberCommand } from "../commands/recent";
import { formatKeys, matchesKey, runCommand, useCommands } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { isHiddenPath, useShowHidden } from "../lib/hiddenFiles";
import { fileInFront } from "./commands";
import { revealLine } from "./EditorPane";
import { usePalette } from "./paletteStore";
import { getModel, useWorkspace } from "./store";
import { outlineOf } from "./useOutline";

const LIST_ID = "palette-list";
const rowId = (i: number) => `palette-row-${i}`;

/** Text with the matched characters in bold. `from` is where it starts in the text that was matched. */
function Marked({ text, positions, from = 0 }: { text: string; positions: readonly number[]; from?: number }) {
  const hits = new Set(positions);
  const runs: { hit: boolean; text: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(from + i);
    const last = runs[runs.length - 1];
    if (last?.hit === hit) last.text += text[i];
    else runs.push({ hit, text: text[i] });
  }
  return runs.map((r, i) => (r.hit ? <b key={i}>{r.text}</b> : <span key={i}>{r.text}</span>));
}

/** What a row shows: an icon, its name, and what goes after it. */
function rowContent(item: PaletteItem): { icon?: ReactNode; name: ReactNode; aside?: ReactNode; keys?: string; indent?: number } {
  switch (item.kind) {
    case "file": {
      const at = item.path.lastIndexOf("/") + 1;
      return {
        icon: <FileIcon path={item.path} />,
        name: <Marked text={item.path.slice(at)} positions={item.positions} from={at} />,
        aside: at > 0 ? <Marked text={item.path.slice(0, at - 1)} positions={item.positions} /> : undefined,
      };
    }
    case "command":
      return { name: <Marked text={item.label} positions={item.positions} />, keys: formatKeys(item.command.keys), aside: item.recent ? "recently used" : undefined };
    case "heading":
      return { name: <Marked text={item.heading.title} positions={item.positions} />, aside: `line ${item.heading.line}`, indent: item.heading.level };
    case "line":
      return { name: item.column > 1 ? `Go to line ${item.line}, column ${item.column}` : `Go to line ${item.line}` };
    case "help":
      return { name: item.title, aside: item.prefix ? `starts with ${item.prefix}` : "just type" };
  }
}

const itemKey = (item: PaletteItem, i: number) => (item.kind === "file" ? item.path : item.kind === "command" ? item.command.id : `${item.kind}${i}`);

export function PaletteRow({ item, id, selected, onPick, onPoint }: { item: PaletteItem; id: string; selected: boolean; onPick: () => void; onPoint: () => void }) {
  const { icon, name, aside, keys, indent = 0 } = rowContent(item);
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      onPointerMove={onPoint}
      // The text field keeps the keyboard.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      style={indent > 1 ? { paddingLeft: 8 + (indent - 1) * 12 } : undefined}
      className={`flex h-[22px] items-center gap-1.5 rounded-[3px] px-2 text-[13px] ${selected ? "bg-selected text-selected-ink" : ""}`}
    >
      {icon}
      <span className="shrink-0 truncate">{name}</span>
      {aside && <span className="min-w-0 flex-1 truncate text-xs text-muted">{aside}</span>}
      {keys && (
        <span className="ml-auto shrink-0 pl-3">
          <Kbd>{keys}</Kbd>
        </span>
      )}
    </li>
  );
}

export function Palette() {
  const text = usePalette((s) => s.text);
  const setText = usePalette((s) => s.setText);
  const close = usePalette((s) => s.close);
  const files = useWorkspace((s) => s.files);
  const tabs = useWorkspace((s) => s.tabs);
  const commands = useCommands();
  const showHidden = useShowHidden();
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // Read during the first render, before the text field takes focus.
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  // The file and what can run don't change while this is open.
  const [front] = useState(fileInFront);
  const [recent] = useState(recentCommands);

  const paths = useMemo(() => files.filter((f) => !f.isDir && (showHidden || !isHiddenPath(f.path))).map((f) => f.path), [files, showHidden]);
  const sources = useMemo(
    () => ({
      files: paths,
      // The open files first, without the one in front: that one is here already.
      recentFiles: tabs.filter((t) => t !== front),
      commands: commands.filter((c) => c.id !== "palette.commands"),
      recentCommands: recent,
      headings: outlineOf(front),
      lineCount: (front && getModel(front)?.getLineCount()) || 0,
    }),
    [paths, tabs, front, commands, recent],
  );
  const items = useMemo(() => paletteItems(text, sources), [text, sources]);

  useEffect(() => setSelected(0), [text]);
  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  /** Closes, with the keyboard back where it was. */
  const leave = () => {
    close();
    if (opener?.isConnected) opener.focus();
  };
  const pick = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.kind === "help") {
      setText(item.prefix);
      return;
    }
    leave();
    if (item.kind === "file") {
      useWorkspace.getState().expandTo(item.path);
      void useWorkspace.getState().openFile(item.path);
    } else if (item.kind === "command") {
      rememberCommand(item.command.id);
      // The palette itself is a dialog: let it go before a command opens another, or looks at the page.
      requestAnimationFrame(() => runCommand(item.command.id));
    } else revealLine(item.kind === "line" ? item.line : item.heading.line, item.kind === "line" ? item.column : 1);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 10 : e.key === "PageUp" ? -10 : 0;
    const prefix = matchesKey(e.nativeEvent, KEYS["palette.commands"]) ? ">" : matchesKey(e.nativeEvent, KEYS["palette.files"]) ? "" : null;
    if (step && items.length > 0) {
      const to = selected + step;
      setSelected(Math.abs(step) === 1 ? (to + items.length) % items.length : Math.min(items.length - 1, Math.max(0, to)));
    } else if (e.key === "Enter") pick(items[selected]);
    else if (e.key === "Escape" || e.key === "Tab") leave();
    else if (prefix !== null) setText(prefix);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-1" onMouseDown={(e) => e.target === e.currentTarget && leave()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={parseInput(text).mode === "commands" ? "Run a command" : "Go to a file"}
        className="texo-menu flex max-h-[min(60vh,430px)] w-full max-w-[600px] flex-col rounded-[6px] border border-border-strong bg-surface shadow-[var(--shadow-pop)]"
      >
        <div className="p-1.5">
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={LIST_ID}
            aria-activedescendant={items.length > 0 ? rowId(selected) : undefined}
            aria-autocomplete="list"
            aria-label="File name, or ? for what else you can type"
            placeholder="Type a file name, or ? for help"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            className="h-[26px] w-full rounded-sm border border-border-strong bg-input px-2 text-[13px] text-text"
          />
        </div>
        <ul ref={list} id={LIST_ID} role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
          {items.map((item, i) => (
            <PaletteRow key={itemKey(item, i)} item={item} id={rowId(i)} selected={i === selected} onPick={() => pick(item)} onPoint={() => i !== selected && setSelected(i)} />
          ))}
        </ul>
        {items.length === 0 && (
          <p role="status" className="px-3.5 pb-2.5 text-[13px] text-muted">
            {emptyText(text, sources)}
          </p>
        )}
      </div>
    </div>
  );
}
