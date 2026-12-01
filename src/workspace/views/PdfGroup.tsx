// The PDF beside the editor: a tab with its name, the toolbar and the pages.
// The toolbar says which document it is and how old it is. The viewer stays
// mounted under the notices, so its zoom and scroll survive them.
import { useEffect, useState } from "react";
import { Codicon, FileIcon } from "../../components/icons";
import { formatRelative } from "../../lib/projects";
import { useCompile } from "../compileStore";
import { baseName } from "../paths";
import { PdfViewer } from "../PdfViewer";
import { useWorkspace } from "../store";
import { CompileBlockNote, CompileError, TrustBanner } from "./compileNotices";
import { useCompileBlock } from "./compileState";

/** "main.tex, 2 min ago", or what to know about a PDF the last compile didn't make. */
export function pdfAge(main: string | null, compile: { compiling: boolean; status?: string; finishedAt: number | null }): string {
  if (compile.compiling) return "Compiling…";
  if (!compile.status || !compile.finishedAt) return "";
  if (compile.status === "failed") return "The last compile failed";
  if (compile.status !== "success") return "The last compile didn't finish";
  const age = formatRelative(new Date(compile.finishedAt).toISOString());
  return main ? `${baseName(main)}, ${age}` : age;
}

/** The PDF's name: the main document's, with .pdf. */
export const pdfName = (main: string | null) => (main ? baseName(main).replace(/\.[^.]+$/, "") + ".pdf" : "PDF");

interface PdfGroupProps {
  /** The open project; the compile store follows it, so nothing here reads it. */
  project: string;
  /** Adds a close button to the tab. */
  onClose?: () => void;
}

export function PdfGroup({ onClose }: PdfGroupProps) {
  const main = useWorkspace((s) => s.project?.mainDocument ?? null);
  const result = useCompile((s) => s.result);
  const compiling = useCompile((s) => s.compiling);
  const finishedAt = useCompile((s) => s.finishedAt);
  const block = useCompileBlock();
  const name = pdfName(main);

  // "2 min ago" moves on by itself.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section aria-label="PDF" className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-[35px] shrink-0 bg-surface shadow-[inset_0_-1px_0_var(--border)]">
        <div className="relative flex min-w-0 items-center gap-1.5 border-r border-border bg-bg pr-2 pl-3 text-[13px] text-strong">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-accent" />
          <FileIcon path={name} />
          <span className="truncate" title={name}>
            {name}
          </span>
          {onClose && (
            <button type="button" aria-label="Close the PDF" title="Close the PDF" onClick={onClose} className="grid size-5 shrink-0 place-items-center rounded-[3px] text-muted hover:bg-surface-2 hover:text-text">
              <Codicon name="close" />
            </button>
          )}
        </div>
      </div>
      <CompileError />
      {block ? <CompileBlockNote block={block} /> : <TrustBanner />}
      <div className={block ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        <PdfViewer status={result?.pdfPath ? pdfAge(main, { compiling, status: result.status, finishedAt }) : compiling ? "Compiling…" : ""} />
      </div>
    </section>
  );
}
