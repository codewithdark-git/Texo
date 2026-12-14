// What the last compile found, by file: errors, warnings and layout problems,
// with filters, "Fix issues", and the errors' explanations. A row jumps to its
// line. The shell draws the panel's tabs; this is what is under them.
import { useState } from "react";
import { Glyph, FileIcon, type GlyphName } from "../../components/icons";
import { ExplainIssueButton, FixIssuesButton } from "../../ai/AiButtons";
import type { Issue, Severity } from "../../lib/api";
import { useCompile } from "../compileStore";
import { consequenceSummary, groupIssues } from "../diagnostics";
import { revealSource } from "../EditorPane";
import { baseName } from "../paths";
import { CompileBlockNote, CompileError, CompileHints, OtherDocumentNote, TrustBanner } from "./compileNotices";
import { problemsByFile, useCompileBlock } from "./compileState";
import { noteClass, rowClass } from "./ViewHeader";

type Filter = "all" | Severity;

const ICONS: Record<Severity, [GlyphName, string, string]> = {
  error: ["error", "text-danger", "Error"],
  warning: ["warning", "text-warning", "Warning"],
  badbox: ["info", "text-info", "Layout"],
};

const folderOf = (path: string) => path.split(/[\\/]/).slice(0, -1).join("/");

/** One problem. An error has its explanation and the source TeX showed under it; the others say it after the message. */
function ProblemRow({ issue }: { issue: Issue }) {
  const [icon, tone, word] = ICONS[issue.severity];
  const isError = issue.severity === "error";
  const aside = !isError && issue.explanation ? issue.explanation : "";
  return (
    <li className="flex items-start hover:bg-surface-2">
      <button
        type="button"
        disabled={!issue.file}
        onClick={() => void (issue.file && revealSource(issue.file, issue.line ?? 1))}
        title={aside ? `${issue.message}\n${aside}` : undefined}
        className="flex min-h-7 min-w-0 flex-1 gap-1.5 py-0.5 pr-2 pl-10 text-left text-sm"
      >
        <Glyph name={icon} className={`mt-px ${tone}`} aria-label={word} />
        <span className={`min-w-0 flex-1 ${isError ? "break-words" : "truncate"}`}>
          {issue.message}
          {issue.line && <span className="text-muted tabular-nums"> [Ln {issue.line}]</span>}
          {aside && <span className="text-muted"> {aside}</span>}
          {issue.fatal && <span className="block text-danger">TeX stopped here.</span>}
          {isError && issue.explanation && <span className="block text-muted">{issue.explanation}</span>}
          {isError && issue.context && <pre className="overflow-x-auto font-mono text-xs text-muted">{issue.context}</pre>}
        </span>
      </button>
      <span className="shrink-0 pr-3">
        <ExplainIssueButton issue={issue} />
      </span>
    </li>
  );
}

function FileGroup({ file, issues }: { file: string | null; issues: Issue[] }) {
  const [open, setOpen] = useState(true);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} title={file ?? undefined} className={`gap-1 pr-3 pl-2 ${rowClass}`}>
        <Glyph name={open ? "chevron-down" : "chevron-right"} />
        {file && <FileIcon path={file} />}
        <span className="shrink-0">{file ? baseName(file) : "The whole document"}</span>
        {file && <span className="min-w-0 truncate text-xs text-muted">{folderOf(file)}</span>}
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums">{issues.length}</span>
      </button>
      {open && (
        <ul>
          {issues.map((issue, i) => (
            <ProblemRow key={i} issue={issue} />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * The problems by file, with the citations and references that are only
 * undefined because TeX stopped early folded into a group of their own below.
 */
export function ProblemList({ issues }: { issues: Issue[] }) {
  const { main, consequences } = groupIssues(issues);
  const [open, setOpen] = useState(false);
  return (
    <ul aria-label="Problems">
      {problemsByFile(main).map((g) => (
        <FileGroup key={g.file ?? ""} {...g} />
      ))}
      {consequences.length > 0 && (
        <li>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`gap-1 pr-3 pl-2 ${rowClass}`}>
            <Glyph name={open ? "chevron-down" : "chevron-right"} />
            <span className="truncate text-muted">{consequenceSummary(consequences)}. Fix the error above first.</span>
          </button>
          {open && (
            <ul>
              {consequences.map((issue, i) => (
                <ProblemRow key={i} issue={issue} />
              ))}
            </ul>
          )}
        </li>
      )}
    </ul>
  );
}

export function ProblemsPanel({ project }: { project: string }) {
  const result = useCompile((s) => s.result);
  const compiling = useCompile((s) => s.compiling);
  const block = useCompileBlock();
  const [filter, setFilter] = useState<Filter>("all");

  const issues = result?.issues ?? [];
  const of = (s: Severity) => issues.filter((i) => i.severity === s);
  const counts = { error: of("error").length, warning: of("warning").length, badbox: of("badbox").length };
  const shown = filter === "all" ? issues : of(filter);
  const status = result?.status;
  const filters: [Filter, string][] = [
    ["all", `All ${issues.length}`],
    ["error", `Errors ${counts.error}`],
    ["warning", `Warnings ${counts.warning}`],
    ["badbox", `Layout ${counts.badbox}`],
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <CompileError />
      {result && <OtherDocumentNote />}
      {block ? (
        <CompileBlockNote block={block} />
      ) : (
        <>
          {(issues.length > 0 || status === "failed") && (
            <div className="flex min-h-[30px] shrink-0 flex-wrap items-center gap-x-3 border-b border-border pr-2 pl-5 text-xs">
              {issues.length > 0 &&
                filters.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                    className={`h-7 tabular-nums hover:text-text ${filter === value ? "text-text underline decoration-accent underline-offset-4" : "text-muted"}`}
                  >
                    {label}
                  </button>
                ))}
              <span className="ml-auto flex shrink-0 items-center">
                <FixIssuesButton project={project} counts={counts} status={compiling ? "compiling" : status} />
              </span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5">
            <TrustBanner />
            <CompileHints />
            <ProblemList issues={shown} />
            {result && issues.length === 0 && !compiling && status !== "aborted" && <p className={noteClass}>No errors or warnings.</p>}
            {issues.length > 0 && shown.length === 0 && <p className={noteClass}>Nothing of this kind. Choose All to see the rest.</p>}
            {!result && <p className={noteClass}>{compiling ? "Compiling…" : "Press Compile (Ctrl+Enter) to build the PDF."}</p>}
          </div>
        </>
      )}
    </div>
  );
}
