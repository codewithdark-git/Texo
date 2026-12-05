// Search (Ctrl+Shift+F): finds text across the project's text files, and
// replaces it. Open files are searched as they are in the editor, so unsaved
// edits count; everything else is read from disk.
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../components/Dialog";
import { Codicon, FileIcon, Loader2, type CodiconName } from "../components/icons";
import { inputClass } from "../components/ui/Input";
import { errorText } from "../lib/api";
import { revealSource } from "./EditorPane";
import { baseName, parentDir } from "./paths";
import { count, expandReplacement, matchCount, quoted } from "./replaceCore";
import { planReplace, plannedMatches, type FilePlan } from "./replaceFiles";
import { MAX_HITS, compileQuery, type FileHits, type SearchHit, type SearchOptions } from "./searchCore";
import { createFinder, searchProject } from "./searchRunner";
import { applyPlan, planAll, searchable, searchAgain, textOf, undoLast, useSearchState, type LastReplace, type Shown } from "./searchState";
import { useWorkspace } from "./store";
import { IconButton, ViewHeader, noteClass, rowClass } from "./views/ViewHeader";

const DEBOUNCE_MS = 300;
/** Skipped files named before "and 4 more". */
const MAX_NAMED = 5;
/** Text before a match that is being replaced: less, so what it becomes fits too. */
const SHORT_LEAD = 12;

function OptionToggle({ label, icon, on, onClick }: { label: string; icon: CodiconName; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on}
      onClick={onClick}
      className={`grid size-5 shrink-0 place-items-center rounded-[3px] ${on ? "bg-selected text-selected-ink" : "text-muted hover:bg-surface-2 hover:text-text"}`}
    >
      <Codicon name={icon} />
    </button>
  );
}

/** The button at the end of a row, there while the pointer or the keyboard is on the row. */
function ReplaceRow({ label, icon, disabled, onRun }: { label: string; icon: CodiconName; disabled: boolean; onRun: (button: HTMLElement) => void }) {
  return (
    <IconButton
      label={label}
      icon={icon}
      size={14}
      disabled={disabled}
      onClick={(e) => onRun(e.currentTarget)}
      className="absolute top-0 right-1 bg-surface opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
    />
  );
}

/** A match in its line; with `to`, struck through with what it becomes after it. */
export function HitText({ hit, to }: { hit: SearchHit; to: string | null }) {
  const matched = hit.preview.slice(hit.start, hit.end);
  const before = hit.preview.slice(0, hit.start);
  return (
    <span className="min-w-0 flex-1 truncate">
      {to !== null && before.length > SHORT_LEAD ? `…${before.slice(-SHORT_LEAD).trimStart()}` : before}
      {to === null ? (
        <mark className="bg-warning/35 text-text">{matched}</mark>
      ) : (
        <>
          <del className="bg-danger/25 text-text">{matched}</del>
          {to && <ins className="bg-success/25 text-text no-underline">{to}</ins>}
        </>
      )}
      {hit.preview.slice(hit.end)}
    </span>
  );
}

/** How the last replacing went, with the way back. */
export function ReplaceNote({ last, busy, onUndo }: { last: LastReplace; busy: boolean; onUndo: () => void }) {
  return (
    <div role="status" className="mt-1.5 text-[13px]">
      <p>
        {last.text}{" "}
        {last.changed.length > 0 && (
          <button type="button" disabled={busy} onClick={onUndo} className="text-link hover:underline disabled:opacity-50">
            Undo
          </button>
        )}
      </p>
      {last.skipped.length > 0 && (
        <>
          <p className="mt-1 text-danger">{last.skipped.length === 1 ? "1 file was left as it is:" : `${last.skipped.length} files were left as they are:`}</p>
          <ul className="text-xs">
            {last.skipped.slice(0, MAX_NAMED).map((s) => (
              <li key={s.path} className="mt-0.5 break-words">
                {s.path} <span className="text-muted">{s.why}</span>
              </li>
            ))}
            {last.skipped.length > MAX_NAMED && <li className="mt-0.5 text-muted">and {last.skipped.length - MAX_NAMED} more</li>}
          </ul>
        </>
      )}
    </div>
  );
}

/** Says exactly what "Replace all" will change. */
export function ConfirmReplace({ plan, query, replacement, onConfirm, onClose }: { plan: FilePlan[]; query: string; replacement: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      title={`Replace ${matchCount(plannedMatches(plan))} in ${count(plan.length, "file")}?`}
      message={
        <>
          <p className="break-words">
            {replacement ? (
              <>
                Replaces {quoted(query)} with {quoted(replacement)}.
              </>
            ) : (
              <>Removes {quoted(query)}.</>
            )}
          </p>
          <p className="mt-1 text-muted">You can undo this from Search afterwards.</p>
        </>
      }
      confirmLabel="Replace all"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

/** `focusKey` changes each time Ctrl+Shift+F asks for the search box. */
export function SearchPanel({ focusKey }: { focusKey: number }) {
  const { query, options, replacing, replacement, working, last, rerun } = useSearchState();
  const files = useWorkspace((s) => s.files);
  const projectPath = useWorkspace((s) => s.project?.path);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<FilePlan[] | null>(null);
  /** The row a match was replaced on: the one that takes its place gets the keyboard. */
  const refocus = useRef<number | null>(null);
  const ranFor = useRef(rerun);
  const result = shown?.found ?? null;

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);

  useEffect(() => {
    const re = compileQuery(query, options);
    if (!re || !(re instanceof RegExp)) {
      setShown(null);
      setBusy(false);
      setError(re && "error" in re ? re.error : null);
      return;
    }
    setError(null);
    let live = true;
    const finder = createFinder(query, options);
    const start = async () => {
      if (!projectPath) return;
      setBusy(true);
      try {
        const paths = files.filter(searchable).map((f) => f.path);
        const found = await searchProject(paths, (p) => textOf(projectPath, p), finder, () => live);
        if (found) setShown({ found, query, options });
      } catch (err) {
        if (!live) return;
        setShown(null);
        setError(errorText(err));
      } finally {
        if (live) setBusy(false);
      }
    };
    // Typing waits for a pause; asking again doesn't.
    const timer = setTimeout(() => void start(), ranFor.current === rerun ? DEBOUNCE_MS : 0);
    ranFor.current = rerun;
    return () => {
      live = false;
      clearTimeout(timer);
      finder.stop();
    };
  }, [query, options, files, projectPath, rerun]);

  useEffect(() => {
    const row = refocus.current;
    if (row === null) return;
    refocus.current = null;
    if (document.activeElement !== document.body) return;
    const rows = list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [];
    (rows[Math.min(row, rows.length - 1)] ?? input.current)?.focus();
  }, [shown]);

  const setOption = (key: keyof SearchOptions) => useSearchState.setState((s) => ({ options: { ...s.options, [key]: !s.options[key] } }));

  const toggleFile = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  // Replacing works on what the list shows, so only once the list is up to date.
  const canReplace = !!shown && shown.query === query && shown.options === options && shown.found.total > 0 && !busy && !working;

  const replaceHere = (file: FileHits, hits: SearchHit[], row: HTMLElement | null) => {
    if (!shown || !canReplace) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    refocus.current = row ? rows.indexOf(row) : null;
    void applyPlan(planReplace([{ path: file.path, hits }], shown.found.texts, replacement, shown.options.regex), hits.length > 1);
  };

  const replaceAll = async () => {
    if (!shown || !canReplace) return;
    if (shown.found.capped) setBusy(true);
    try {
      const plan = await planAll(shown, replacement);
      if (plan.length > 1) setAsking(plan);
      else if (plan.length === 1) void applyPlan(plan, true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const allOpen = result?.files.some((f) => !collapsed.has(f.path)) ?? true;
  const regex = shown?.options.regex ?? false;
  const rowOf = (el: HTMLElement) => el.closest(".group")?.querySelector<HTMLElement>("[data-row]") ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHeader
        title="Search"
        actions={
          <>
            {(busy || working) && <Loader2 size={14} className="mr-1 animate-spin text-muted" aria-label={working ? "Replacing" : "Searching"} />}
            <IconButton label="Search again" icon="refresh" onClick={searchAgain} />
            <IconButton
              label={allOpen ? "Collapse all results" : "Expand all results"}
              icon={allOpen ? "collapse-all" : "expand-all"}
              disabled={!result?.files.length}
              onClick={() => setCollapsed(allOpen ? new Set(result?.files.map((f) => f.path)) : new Set())}
            />
          </>
        }
      />
      <div className="max-h-[60%] shrink-0 overflow-y-auto pr-2 pb-1.5 pl-5">
        <div className="relative">
          <button
            type="button"
            aria-label={replacing ? "Hide replace" : "Show replace"}
            title={replacing ? "Hide replace" : "Show replace"}
            aria-expanded={replacing}
            onClick={() => useSearchState.setState({ replacing: !replacing })}
            className="absolute inset-y-0 -left-[18px] grid w-4 place-items-center rounded-[3px] text-muted hover:bg-surface-2 hover:text-text"
          >
            <Codicon name={replacing ? "chevron-down" : "chevron-right"} />
          </button>
          <input
            ref={input}
            value={query}
            placeholder="Search"
            aria-label="Search in project"
            aria-invalid={error ? true : undefined}
            spellCheck={false}
            onChange={(e) => useSearchState.setState({ query: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && searchAgain()}
            className={`${inputClass} pr-[70px]`}
          />
          <div className="absolute inset-y-0 right-[3px] flex items-center gap-0.5">
            <OptionToggle label="Match case" icon="case-sensitive" on={options.caseSensitive} onClick={() => setOption("caseSensitive")} />
            <OptionToggle label="Match whole word" icon="whole-word" on={options.wholeWord} onClick={() => setOption("wholeWord")} />
            <OptionToggle label="Use regular expression" icon="regex" on={options.regex} onClick={() => setOption("regex")} />
          </div>
        </div>
        {replacing && (
          <div className="mt-1 flex items-center gap-1">
            <input
              value={replacement}
              placeholder="Replace"
              aria-label="Replace with"
              title={options.regex ? "$1 is the first group, $& the whole match, $$ a dollar sign" : undefined}
              spellCheck={false}
              onChange={(e) => useSearchState.setState({ replacement: e.target.value })}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <IconButton label="Replace all" icon="replace-all" disabled={!canReplace} onClick={() => void replaceAll()} />
          </div>
        )}
        {error && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {error}
          </p>
        )}
        {last && last.project === projectPath && <ReplaceNote last={last} busy={working} onUndo={() => void undoLast()} />}
        {result && !error && (
          <p role="status" className="mt-1.5 text-[13px] text-muted">
            {result.total === 0 ? "No results." : `${count(result.total, "result")} in ${count(result.files.length, "file")}`}
          </p>
        )}
        {result?.capped && (
          <p className="mt-1 text-xs text-muted">
            Showing the first {MAX_HITS.toLocaleString("en")} results. {replacing ? "Replace all changes the rest too." : "Refine the search to see the rest."}
          </p>
        )}
      </div>

      <div ref={list} className="min-h-0 flex-1 overflow-auto pb-[22px]">
        {result?.files.map((file) => {
          const open = !collapsed.has(file.path);
          const dir = parentDir(file.path);
          return (
            <div key={file.path}>
              <div className="group relative">
                <button type="button" data-row aria-expanded={open} onClick={() => toggleFile(file.path)} title={file.path} className={`gap-1 pr-2 pl-1 ${rowClass}`}>
                  <Codicon name={open ? "chevron-down" : "chevron-right"} className="text-muted" />
                  <FileIcon path={file.path} />
                  <span className="truncate pl-0.5">{baseName(file.path)}</span>
                  {dir && <span className="truncate pl-1 text-xs text-muted">{dir}</span>}
                  <span className="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums">{file.hits.length}</span>
                </button>
                {/* The list's last file may have more matches than it shows. */}
                {replacing && !(result.capped && file === result.files.at(-1)) && (
                  <ReplaceRow label={`Replace all in ${baseName(file.path)}`} icon="replace-all" disabled={!canReplace} onRun={(button) => replaceHere(file, file.hits, rowOf(button))} />
                )}
              </div>
              {open &&
                file.hits.map((hit) => (
                  <div key={hit.offset} className="group relative">
                    <button
                      type="button"
                      data-row
                      onClick={() => void revealSource(file.path, hit.line)}
                      title={`Line ${hit.line}, column ${hit.column}`}
                      className={`pr-2 pl-[42px] ${rowClass}`}
                    >
                      <HitText hit={hit} to={replacing ? expandReplacement(replacement, hit, regex) : null} />
                    </button>
                    {replacing && <ReplaceRow label={`Replace on line ${hit.line}`} icon="replace" disabled={!canReplace} onRun={(button) => replaceHere(file, [hit], rowOf(button))} />}
                  </div>
                ))}
            </div>
          );
        })}
        {!query && <p className={noteClass}>Finds text in every .tex, .bib and .md file of the project.</p>}
      </div>

      {asking && (
        <ConfirmReplace
          plan={asking}
          query={query}
          replacement={replacement}
          onClose={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            void applyPlan(asking, true);
          }}
        />
      )}
    </div>
  );
}
