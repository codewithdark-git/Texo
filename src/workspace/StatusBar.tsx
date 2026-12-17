import { useEffect, useState, type ReactNode } from "react";
import { useAiTabs } from "../ai/tabs/aiTabsStore";
import { formatKeys, runCommand } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { Glyph, Loader2 } from "../components/icons";
import { HistoryStatusItem } from "../history/HistoryPanel";
import { formatRelative } from "../lib/projects";
import { countMarkdownWords, countWords } from "../lib/wordcount";
import { useUi } from "../ui";
import { ENGINE_NAMES } from "./CompileControls";
import { useCompile } from "./compileStore";
import { showsVisual } from "./editorBridge";
import { useLayout } from "./layoutStore";
import { baseName } from "./paths";
import { getModel, useWorkspace } from "./store";
import { compileSummary } from "./views/compileState";
import { useTaskCounts } from "./views/taskList";

/** The word counter for a file: LaTeX or Markdown, or null for neither. */
function counterFor(path: string | null): ((text: string) => number) | null {
  if (path?.endsWith(".tex")) return countWords;
  if (path && /\.(md|markdown)$/i.test(path)) return countMarkdownWords;
  return null;
}

/** Words in the open .tex or .md file, recounted shortly after edits. */
function useWordCount(active: string | null): number | null {
  const [count, setCount] = useState<number | null>(null);
  const isText = useWorkspace((s) => (s.active ? s.views[s.active]?.kind === "text" : false));
  useEffect(() => {
    const counter = counterFor(active);
    const model = active && counter && isText ? getModel(active) : undefined;
    if (!model || !counter) {
      setCount(null);
      return;
    }
    setCount(counter(model.getValue()));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setCount(counter(model.getValue())), 400);
    });
    return () => {
      clearTimeout(timer);
      sub.dispose();
    };
  }, [active, isText]);
  return count;
}

/** "2 min ago" for the last compile, refreshed every half minute. */
function useCompiledAgo(): string {
  const finishedAt = useCompile((s) => s.finishedAt);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((t) => t + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return finishedAt ? formatRelative(new Date(finishedAt).toISOString()) : "";
}

/** "2 tasks", or what waits on you first, since nothing goes on until you look. */
export function tasksText({ running, needsYou }: { running: number; needsYou: number }): string {
  if (needsYou > 0) return needsYou === 1 ? "1 task needs you" : `${needsYou} tasks need you`;
  return running === 0 ? "" : running === 1 ? "1 task" : `${running} tasks`;
}

/** The language of a file by its ending, and which editor shows it. */
export function languageText(path: string | null, visual: boolean): string {
  if (!path) return "";
  const ending = /\.(tex|ltx|bib|sty|cls|md|markdown)$/i.exec(path)?.[1].toLowerCase();
  const name = ending === "bib" ? "BibTeX" : ending?.startsWith("m") ? "Markdown" : ending ? "LaTeX" : "Plain text";
  return visual ? `${name}, Visual` : name;
}

function Item({ title, onClick, className = "", label, children }: { title: string; onClick: () => void; className?: string; label?: string; children: ReactNode }) {
  return (
    <button type="button" title={title} aria-label={label} onClick={onClick} className={`flex h-[22px] shrink-0 items-center gap-1 rounded-sm px-1.5 hover:bg-surface-2 hover:text-text ${className}`}>
      {children}
    </button>
  );
}

function CompileState() {
  const compiling = useCompile((s) => s.compiling);
  const result = useCompile((s) => s.result);
  const ago = useCompiledAgo();
  if (!compiling && !result) return null;
  const summary = result ? compileSummary(result, result.document ? baseName(result.document) : undefined) : "";
  const title = compiling ? "Compiling. Click for the output." : `${[summary, ago].filter(Boolean).join(", ")}. Click for the output.`;
  const failed = result?.status === "failed" || result?.status === "timeout";
  return (
    <Item title={title} onClick={() => useLayout.getState().openPanel("output")}>
      {compiling ? (
        <>
          <Loader2 size={14} className="animate-spin" /> Compiling
        </>
      ) : result?.status === "success" ? (
        <>
          <Glyph name="check" size={14} /> Compiled
        </>
      ) : (
        <>
          <Glyph name={failed ? "error" : "circle-slash"} size={14} className={failed ? "text-danger" : ""} /> {failed ? "Compile failed" : "Not compiled"}
        </>
      )}
    </Item>
  );
}

/** The window-wide bar at the bottom: the project on the left, the file in front on the right. */
export function StatusBar({ project }: { project: string }) {
  const { cursor, saving, status, active, modes } = useWorkspace();
  const setting = useWorkspace((s) => s.project?.engine ?? "pdflatex");
  // A document can ask for another engine than the project's.
  const target = useCompile((s) => (s.target?.engineRequired ? s.target : null));
  const engine = target?.engine ?? setting;
  const isText = useWorkspace((s) => (s.active ? s.views[s.active]?.kind === "text" : false));
  // What is on the right is about the file, so it goes while something else is in front.
  const fileShows = useAiTabs((s) => s.active === null) && isText;
  const words = useWordCount(active);
  const issues = useCompile((s) => s.result?.issues);
  const errors = issues?.filter((i) => i.severity === "error").length ?? 0;
  const warnings = issues?.filter((i) => i.severity === "warning").length ?? 0;
  const tasks = useTaskCounts(project);
  const taskLine = tasksText(tasks);
  const unsaved = Object.values(status).some((s) => s.dirty);
  const conflict = active ? status[active]?.conflict : false;
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  return (
    <footer className="flex h-7 shrink-0 items-center overflow-hidden bg-surface px-2 text-xs whitespace-nowrap text-muted">
      <Item
        title={`${count(errors, "error")}, ${count(warnings, "warning")} (${formatKeys(KEYS["view.problems"])})`}
        label={`Problems: ${count(errors, "error")}, ${count(warnings, "warning")}`}
        onClick={() => useLayout.getState().openPanel("problems")}
      >
        <Glyph name="error" size={14} className={errors > 0 ? "text-danger" : ""} /> <span className="tabular-nums">{errors}</span>
        <Glyph name="warning" size={14} className={`ml-1 ${warnings > 0 ? "text-warning" : ""}`} /> <span className="tabular-nums">{warnings}</span>
      </Item>
      <CompileState />
      {taskLine && (
        <Item title="Open background tasks" onClick={() => runCommand("view.tasks")}>
          {tasks.needsYou > 0 ? <Glyph name="bell-dot" size={14} /> : <Loader2 size={14} className="animate-spin" />} {taskLine}
        </Item>
      )}
      {/* Not announced: it changes at every pause in typing. A failed save and a conflict have alerts of their own. */}
      <span className="min-w-0 truncate px-1.5">
        {conflict ? "Changed on disk" : saving > 0 ? "Saving…" : unsaved ? "Unsaved changes" : "Saved"}
      </span>
      <span className="flex-1" />
      <HistoryStatusItem onOpen={() => useLayout.getState().showView("history")} />
      {fileShows && words !== null && (
        <Item title="Words in this file's text. Click for details." onClick={() => useUi.getState().openDialog("wordCount")} className="tabular-nums">
          {words.toLocaleString()} {words === 1 ? "word" : "words"}
        </Item>
      )}
      {fileShows && cursor && (
        <Item title="Go to line" onClick={() => runCommand("palette.line")} className="tabular-nums">
          Ln {cursor.line}, Col {cursor.column}
        </Item>
      )}
      {fileShows && <span className="shrink-0 px-1.5">{languageText(active, showsVisual(active, modes))}</span>}
      <Item
        title={target?.document ? `${baseName(target.document)} needs ${ENGINE_NAMES[engine]}. Click for the project's engine.` : "The engine that compiles this project. Click to change it."}
        onClick={() => useUi.getState().openSettings("project.compile")}>
        {ENGINE_NAMES[engine]}
      </Item>
    </footer>
  );
}
