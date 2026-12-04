// Search (Ctrl+Shift+F): finds text across the project's text files. Open files are searched as they are in the editor,
// so unsaved edits count; everything else is read from disk.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Codicon, FileIcon, Loader2, type CodiconName } from "../components/icons";
import { inputClass } from "../components/ui/Input";
import { api, type FileEntry } from "../lib/api";
import { isHiddenPath } from "../lib/hiddenFiles";
import { revealSource } from "./EditorPane";
import { baseName, parentDir } from "./paths";
import { MAX_HITS, compileQuery, searchFiles, type SearchOptions, type SearchResult } from "./searchCore";
import { getModel, useWorkspace } from "./store";
import { IconButton, ViewHeader, noteClass, rowClass } from "./views/ViewHeader";

const TEXT_FILE = /\.(tex|ltx|sty|cls|bib|md|markdown|txt|bbx|cbx)$/i;
const MAX_SIZE = 2 * 1024 * 1024;
const DEBOUNCE_MS = 300;
/** Files read from disk at a time. */
const BATCH = 16;

/** The query and options outlive the panel, so switching tabs keeps them. */
const useSearchState = create<{ query: string; options: SearchOptions }>(() => ({
  query: "",
  options: { caseSensitive: false, wholeWord: false, regex: false },
}));

function searchable(f: FileEntry): boolean {
  return !f.isDir && TEXT_FILE.test(f.path) && f.size <= MAX_SIZE && !isHiddenPath(f.path);
}

/** A file's current text: the editor's copy if it's open, else the disk's. */
async function textOf(project: string, path: string): Promise<string | null> {
  const model = getModel(path);
  if (model) return model.getValue();
  try {
    const content = await api.readFile(project, path);
    return content.kind === "text" ? content.content : null;
  } catch {
    return null;
  }
}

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

/** `focusKey` changes each time Ctrl+Shift+F asks for the search box. */
export function SearchPanel({ focusKey }: { focusKey: number }) {
  const { query, options } = useSearchState();
  const files = useWorkspace((s) => s.files);
  const projectPath = useWorkspace((s) => s.project?.path);
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [rerun, setRerun] = useState(0);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);

  useEffect(() => {
    const re = compileQuery(query, options);
    if (!re || !(re instanceof RegExp)) {
      setResult(null);
      setBusy(false);
      setError(re && "error" in re ? re.error : null);
      return;
    }
    setError(null);
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!projectPath) return;
      setBusy(true);
      const candidates = files.filter(searchable);
      const merged: SearchResult = { files: [], total: 0, capped: false };
      for (let i = 0; i < candidates.length && !merged.capped; i += BATCH) {
        const batch = candidates.slice(i, i + BATCH);
        const texts = await Promise.all(batch.map((f) => textOf(projectPath, f.path)));
        if (cancelled) return;
        const found = searchFiles(
          batch.flatMap((f, j) => (texts[j] === null ? [] : [{ path: f.path, text: texts[j]! }])),
          re,
          MAX_HITS - merged.total,
        );
        merged.files.push(...found.files);
        merged.total += found.total;
        merged.capped = found.capped || merged.total >= MAX_HITS;
      }
      if (cancelled) return;
      setResult(merged);
      setBusy(false);
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, options, files, projectPath, rerun]);

  const setOption = (key: keyof SearchOptions) =>
    useSearchState.setState((s) => ({ options: { ...s.options, [key]: !s.options[key] } }));

  const toggleFile = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const allOpen = result?.files.some((f) => !collapsed.has(f.path)) ?? true;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHeader
        title="Search"
        actions={
          <>
            {busy && <Loader2 size={14} className="mr-1 animate-spin text-muted" aria-label="Searching" />}
            <IconButton label="Search again" icon="refresh" onClick={() => setRerun((n) => n + 1)} />
            <IconButton
              label={allOpen ? "Collapse all results" : "Expand all results"}
              icon={allOpen ? "collapse-all" : "expand-all"}
              disabled={!result?.files.length}
              onClick={() => setCollapsed(allOpen ? new Set(result?.files.map((f) => f.path)) : new Set())}
            />
          </>
        }
      />
      <div className="shrink-0 px-2 pb-1.5 pl-5">
        <div className="relative">
          <input
            ref={input}
            value={query}
            placeholder="Search"
            aria-label="Search in project"
            aria-invalid={error ? true : undefined}
            spellCheck={false}
            onChange={(e) => useSearchState.setState({ query: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && setRerun((n) => n + 1)}
            className={`${inputClass} pr-[70px]`}
          />
          <div className="absolute inset-y-0 right-[3px] flex items-center gap-0.5">
            <OptionToggle label="Match case" icon="case-sensitive" on={options.caseSensitive} onClick={() => setOption("caseSensitive")} />
            <OptionToggle label="Match whole word" icon="whole-word" on={options.wholeWord} onClick={() => setOption("wholeWord")} />
            <OptionToggle label="Use regular expression" icon="regex" on={options.regex} onClick={() => setOption("regex")} />
          </div>
        </div>
        {error && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {error}
          </p>
        )}
        {result && !error && (
          <p role="status" className="mt-1.5 text-[13px] text-muted">
            {result.total === 0
              ? "No results."
              : `${result.total.toLocaleString()} result${result.total === 1 ? "" : "s"} in ${result.files.length.toLocaleString()} file${result.files.length === 1 ? "" : "s"}`}
          </p>
        )}
        {result?.capped && <p className="mt-1 text-xs text-muted">Showing the first {MAX_HITS.toLocaleString()} results. Refine the search to see the rest.</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-auto pb-[22px]">
        {result?.files.map((file) => {
          const open = !collapsed.has(file.path);
          const dir = parentDir(file.path);
          return (
            <div key={file.path}>
              <button type="button" aria-expanded={open} onClick={() => toggleFile(file.path)} title={file.path} className={`gap-1 pr-2 pl-1 ${rowClass}`}>
                <Codicon name={open ? "chevron-down" : "chevron-right"} className="text-muted" />
                <FileIcon path={file.path} />
                <span className="truncate pl-0.5">{baseName(file.path)}</span>
                {dir && <span className="truncate pl-1 text-xs text-muted">{dir}</span>}
                <span className="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums">{file.hits.length}</span>
              </button>
              {open &&
                file.hits.map((hit, i) => (
                  <button
                    key={`${hit.line}:${hit.column}:${i}`}
                    type="button"
                    onClick={() => void revealSource(file.path, hit.line)}
                    title={`Line ${hit.line}, column ${hit.column}`}
                    className={`pr-2 pl-[42px] ${rowClass}`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {hit.preview.slice(0, hit.start)}
                      <mark className="bg-warning/35 text-text">{hit.preview.slice(hit.start, hit.end)}</mark>
                      {hit.preview.slice(hit.end)}
                    </span>
                  </button>
                ))}
            </div>
          );
        })}
        {!query && <p className={noteClass}>Finds text in every .tex, .bib and .md file of the project.</p>}
      </div>
    </div>
  );
}
