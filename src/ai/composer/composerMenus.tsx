// The lists that open over the chat box: agents and skills for "/", project files for
// "@", and the "+" menu (files, pictures, agents).

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Glyph, FileIcon, type GlyphName } from "../../components/icons";
import { Input } from "../../components/ui/Input";
import type { FileEntry } from "../../lib/api";
import type { AgentEntry, AgentIcon } from "./agentMenu";
import { attachableFiles, suggestFiles } from "./composerLogic";

export const AGENT_ICONS: Record<AgentIcon, GlyphName> = {
  write: "edit",
  fix: "tools",
  review: "checklist",
  respond: "comment-discussion",
  polish: "replace",
  task: "tasklist",
  custom: "account",
  skill: "extensions",
};

/** The DOM id of the suggestion list, which the box points at. */
export const SUGGEST_LIST_ID = "chat-suggestions";
export const suggestOptionId = (i: number) => `${SUGGEST_LIST_ID}-${i}`;

interface SuggestListProps<T> {
  label: string;
  items: T[];
  pick: number;
  /** Said when nothing fits. */
  empty?: string;
  keyOf: (item: T) => string;
  render: (item: T) => ReactNode;
  onPick: (item: T) => void;
  onHover: (i: number) => void;
}

/** The list above the box while a "/" or "@" word is typed. Focus stays in the box. */
export function SuggestList<T>({ label, items, pick, empty, keyOf, render, onPick, onHover }: SuggestListProps<T>) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[pick]?.scrollIntoView({ block: "nearest" });
  }, [pick]);
  return (
    <div data-side="top" className="texo-menu absolute inset-x-0 bottom-full z-40 mb-1 overflow-hidden rounded-lg border border-border-strong bg-raised py-1 shadow-[var(--shadow-pop)]">
      {items.length === 0 ? (
        <p className="px-3 py-1 text-muted">{empty}</p>
      ) : (
        <ul ref={list} id={SUGGEST_LIST_ID} role="listbox" aria-label={label} className="max-h-64 overflow-y-auto">
          {items.map((item, i) => (
            <li key={keyOf(item)} role="presentation">
              <button
                type="button"
                id={suggestOptionId(i)}
                role="option"
                aria-selected={i === pick}
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(item);
                }}
                onMouseEnter={() => onHover(i)}
                className={`flex min-h-7 w-full items-center gap-2 px-3 py-0.5 text-left ${i === pick ? "bg-selected text-selected-ink" : ""}`}
              >
                {render(item)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** An agent or a skill in the "/" list: its name and its command. */
export function AgentOption({ agent }: { agent: AgentEntry }) {
  return (
    <>
      <Glyph name={AGENT_ICONS[agent.icon]} />
      <span className="min-w-0 flex-1 truncate" title={agent.hint}>
        {agent.label}
      </span>
      <span className="shrink-0 font-mono text-xs opacity-80">/{agent.slug}</span>
    </>
  );
}

/** A project file in the "@" list. */
export function FileOption({ path }: { path: string }) {
  return (
    <>
      <FileIcon path={path} />
      <span className="truncate">{path}</span>
    </>
  );
}

export type PlusView = "main" | "file" | "agents";

/** Up/Down move between the menu's rows (and its search box). */
function onMenuKeys(e: KeyboardEvent<HTMLDivElement>, onBack?: () => void) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled]), input')];
  const focused = document.activeElement as HTMLElement | null;
  const at = focused ? rows.indexOf(focused) : -1;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const step = e.key === "ArrowDown" ? 1 : -1;
    rows[at < 0 ? 0 : (at + step + rows.length) % rows.length]?.focus();
  } else if (onBack && e.key === "ArrowLeft" && focused?.tagName !== "INPUT") {
    e.preventDefault();
    onBack();
  } else if (e.key === "ArrowRight" && focused?.dataset.submenu !== undefined) {
    e.preventDefault();
    focused.click();
  }
}

interface PlusMenuProps {
  view: PlusView;
  onView: (v: PlusView) => void;
  files: FileEntry[];
  entries: AgentEntry[];
  current: AgentEntry | null;
  onComputerFile: () => void;
  onImages: () => void;
  onProjectFile: (file: string) => void;
  onAgent: (a: AgentEntry) => void;
  onManage: () => void;
}

export function PlusMenu({ view, onView, files, entries, current, onComputerFile, onImages, onProjectFile, onAgent, onManage }: PlusMenuProps) {
  const body = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const paths = useMemo(() => attachableFiles(files), [files]);
  const found = useMemo(() => suggestFiles(paths, query), [paths, query]);

  // A new view puts focus on its first row.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setQuery("");
    body.current?.querySelector<HTMLElement>('[role="menuitem"], input')?.focus();
  }, [view]);

  const back = () => onView("main");

  if (view === "file") {
    return (
      <div ref={body} onKeyDown={(e) => onMenuKeys(e, back)}>
        <MenuRow icon="chevron-left" label="File" onSelect={back} />
        <Divider />
        <MenuRow icon="device-desktop" label="From your computer…" onSelect={onComputerFile} />
        <div className="px-2 py-1">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found[0]) {
                e.preventDefault();
                onProjectFile(found[0]);
              }
            }}
            placeholder="Find a project file"
            aria-label="Find a project file"
          />
        </div>
        {found.length === 0 ? (
          <p className="px-3 py-1 text-muted">{paths.length ? "No file matches." : "This project has no files to attach."}</p>
        ) : (
          found.map((f) => <MenuRow key={f} icon={<FileIcon path={f} />} label={f} onSelect={() => onProjectFile(f)} />)
        )}
      </div>
    );
  }

  if (view === "agents") {
    const row = (a: AgentEntry) => (
      <MenuRow key={a.id} icon={AGENT_ICONS[a.icon]} label={a.label} hint={a.hint} trail={`/${a.slug}`} active={current?.id === a.id} onSelect={() => onAgent(a)} />
    );
    const own = entries.filter((a) => a.profile);
    return (
      <div ref={body} onKeyDown={(e) => onMenuKeys(e, back)}>
        <MenuRow icon="chevron-left" label="Agents" onSelect={back} />
        <Divider />
        {entries.filter((a) => !a.profile).map(row)}
        {own.length > 0 && (
          <>
            <Divider />
            <p className="px-3 py-0.5 text-xs text-muted">Your agents</p>
            {own.map(row)}
          </>
        )}
        <Divider />
        <MenuRow icon="settings-gear" label="Manage agents…" onSelect={onManage} />
      </div>
    );
  }

  return (
    <div ref={body} onKeyDown={(e) => onMenuKeys(e)}>
      <MenuRow icon="file" label="File" submenu onSelect={() => onView("file")} />
      <MenuRow icon="file-media" label="Images…" onSelect={onImages} />
      <MenuRow icon="tasklist" label="Agents" trail="/" submenu onSelect={() => onView("agents")} />
    </div>
  );
}

const Divider = () => <div className="my-1 h-px bg-border" />;

interface MenuRowProps {
  icon: GlyphName | ReactNode;
  label: string;
  /** Shown on hover. */
  hint?: string;
  trail?: string;
  submenu?: boolean;
  active?: boolean;
  onSelect: () => void;
}

function MenuRow({ icon, label, hint, trail, submenu, active, onSelect }: MenuRowProps) {
  return (
    <button
      type="button"
      role="menuitem"
      title={hint}
      aria-haspopup={submenu ? "menu" : undefined}
      aria-current={active ? "true" : undefined}
      data-submenu={submenu ? "" : undefined}
      onClick={onSelect}
      className="flex min-h-6 w-full items-center gap-2 px-3 text-left text-sm text-text hover:bg-selected hover:text-selected-ink focus-visible:bg-selected focus-visible:text-selected-ink"
    >
      <span className="shrink-0">{typeof icon === "string" ? <Glyph name={icon as GlyphName} /> : icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trail && <span className="shrink-0 font-mono text-xs opacity-80">{trail}</span>}
      {active && <Glyph name="check" />}
      {submenu && <Glyph name="chevron-right" />}
    </button>
  );
}
