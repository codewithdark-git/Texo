// The detailed word count, opened from the status bar: the whole document
// (the main file and everything it includes) or just the open file.
import { useEffect, useState } from "react";
import { Copy } from "../components/icons";
import { Button, Modal } from "../components/Dialog";
import { api } from "../lib/api";
import {
  countDetailed,
  countMarkdownWords,
  countProject,
  totalWords,
  type DetailedCount,
  type FileCount,
} from "../lib/wordcount";
import { toast } from "../ui";
import { getModel, useWorkspace } from "./store";

type Scope = "document" | "file";

interface Report {
  /** Null for a Markdown file, which only has a word count. */
  totals: DetailedCount | null;
  words: number;
  files: FileCount[];
}

/** A file's current text: the editor's copy if it's open, else the disk's. */
async function readText(project: string, path: string): Promise<string | null> {
  const model = getModel(path);
  if (model) return model.getValue();
  try {
    const content = await api.readFile(project, path);
    return content.kind === "text" ? content.content : null;
  } catch {
    return null;
  }
}

const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);

async function buildReport(project: string, scope: Scope, main: string | null, active: string | null): Promise<Report | null> {
  if (scope === "document" && main) {
    const result = await countProject(main, (path) => readText(project, path));
    return { totals: result.totals, words: totalWords(result.totals), files: result.files };
  }
  if (!active) return null;
  const text = await readText(project, active);
  if (text === null) return null;
  if (isMarkdown(active)) return { totals: null, words: countMarkdownWords(text), files: [] };
  const stats = countDetailed(text);
  return { totals: stats, words: totalWords(stats), files: [{ path: active, stats }] };
}

const METRICS: [keyof DetailedCount, string][] = [
  ["textWords", "Words in text"],
  ["headingWords", "Words in headings"],
  ["captionWords", "Words in captions"],
  ["footnoteWords", "Words in footnotes"],
  ["characters", "Characters (no spaces)"],
  ["headings", "Headings"],
  ["figures", "Figures"],
  ["tables", "Tables"],
  ["inlineMath", "Inline formulas"],
  ["displayMath", "Displayed formulas"],
  ["citations", "Citations"],
];

function summary(report: Report, label: string): string {
  const lines = [`Word count: ${label}`, `Total words: ${report.words.toLocaleString()}`];
  if (report.totals) {
    for (const [key, name] of METRICS) lines.push(`${name}: ${report.totals[key].toLocaleString()}`);
  }
  if (report.files.length > 1) {
    lines.push("", "Per file:");
    for (const f of report.files) {
      lines.push(`  ${f.path}: ${f.stats ? `${totalWords(f.stats).toLocaleString()} words` : "not found"}`);
    }
  }
  lines.push("", "Counted from the source; the PDF may differ.");
  return lines.join("\n");
}

export function WordCountDialog({ onClose }: { onClose: () => void }) {
  const projectPath = useWorkspace((s) => s.project?.path);
  const main = useWorkspace((s) => s.project?.mainDocument ?? null);
  const active = useWorkspace((s) => s.active);
  const countable = (path: string | null) => !!path && (/\.tex$/i.test(path) || isMarkdown(path));
  const activeFile = countable(active) ? active : null;
  const [scope, setScope] = useState<Scope>(main ? "document" : "file");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!projectPath) return;
    let cancelled = false;
    setLoading(true);
    buildReport(projectPath, scope, main, activeFile).then(
      (r) => {
        if (cancelled) return;
        setReport(r);
        setLoading(false);
      },
      () => !cancelled && setLoading(false),
    );
    return () => {
      cancelled = true;
    };
  }, [projectPath, scope, main, activeFile]);

  const label = scope === "document" && main ? `${main} and its included files` : (activeFile ?? "");

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(summary(report, label));
      toast("Word count copied");
    } catch {
      toast("Couldn't copy to the clipboard", "error");
    }
  };

  const scopes: [Scope, string, boolean][] = [
    ["document", "Whole document", !!main],
    ["file", "This file", !!activeFile],
  ];

  return (
    <Modal title="Word count" onClose={onClose}>
      <div className="mb-3 flex items-center gap-3">
        <div role="radiogroup" aria-label="What to count" className="flex gap-4">
          {scopes.map(([value, name, enabled]) => (
            <label
              key={value}
              title={enabled ? undefined : value === "document" ? "This project has no main document" : "Open a .tex or .md file"}
              className={`flex items-center gap-1.5 text-[13px] ${enabled ? "" : "opacity-50"}`}
            >
              <input type="radio" name="word-count-scope" checked={scope === value} disabled={!enabled} onChange={() => setScope(value)} />
              {name}
            </label>
          ))}
        </div>
        <span className="min-w-0 truncate text-xs text-muted" title={label}>
          {label}
        </span>
      </div>

      {loading && !report ? (
        <p className="py-4 text-[13px] text-muted">Counting…</p>
      ) : !report ? (
        <p className="py-4 text-[13px] text-muted">Open a .tex or .md file, or set a main document, to count its words.</p>
      ) : (
        <div className={loading ? "opacity-60" : ""}>
          <dl className="text-[13px]">
            <div className="flex justify-between border-b border-border py-1 font-semibold text-strong">
              <dt>Words</dt>
              <dd className="tabular-nums">{report.words.toLocaleString()}</dd>
            </div>
            {report.totals &&
              METRICS.map(([key, name]) => (
                <div key={key} className="flex h-[22px] items-center justify-between border-b border-border">
                  <dt>{name}</dt>
                  <dd className="tabular-nums">{report.totals![key].toLocaleString()}</dd>
                </div>
              ))}
          </dl>
          {report.files.length > 1 && (
            <div className="mt-4 max-h-48 overflow-auto rounded-sm border border-border">
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 bg-surface text-muted">
                  <tr>
                    <th className="px-3 h-[22px] font-normal">File</th>
                    <th className="px-3 h-[22px] text-right font-normal">Words</th>
                    <th className="px-3 h-[22px] text-right font-normal">Formulas</th>
                    <th className="px-3 h-[22px] text-right font-normal">Figures</th>
                    <th className="px-3 h-[22px] text-right font-normal">Tables</th>
                  </tr>
                </thead>
                <tbody>
                  {report.files.map((f) => (
                    <tr key={f.path} className="border-t border-border">
                      <td className="max-w-0 truncate h-[22px] px-3 font-mono text-xs" title={f.path}>
                        {f.path}
                      </td>
                      {f.stats ? (
                        <>
                          <td className="h-[22px] px-3 text-right tabular-nums">{totalWords(f.stats).toLocaleString()}</td>
                          <td className="h-[22px] px-3 text-right tabular-nums">{(f.stats.inlineMath + f.stats.displayMath).toLocaleString()}</td>
                          <td className="h-[22px] px-3 text-right tabular-nums">{f.stats.figures}</td>
                          <td className="h-[22px] px-3 text-right tabular-nums">{f.stats.tables}</td>
                        </>
                      ) : (
                        <td colSpan={4} className="h-[22px] px-3 text-right text-warning">
                          Not found
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center gap-2">
        <p className="flex-1 text-xs text-muted">Counted from the source; the PDF may differ.</p>
        <Button onClick={() => void copy()} disabled={!report}>
          <Copy size={14} /> Copy
        </Button>
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
