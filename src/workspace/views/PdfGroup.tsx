// The PDF beside the editor: a tab with its name, the toolbar and the pages.
// The toolbar says which document it is and how old it is. The viewer stays
// mounted under the notices, so its zoom and scroll survive them.
import { useEffect, useState } from "react";
import { FileIcon } from "../../components/icons";
import { formatRelative } from "../../lib/projects";
import { useCompile } from "../compileStore";
import { baseName } from "../paths";
import { PdfViewer } from "../PdfViewer";
import { useWorkspace } from "../store";
import { CompileBlockNote, CompileError, TrustBanner } from "./compileNotices";
import { useCompileBlock } from "./compileState";
import { IconButton } from "./ViewHeader";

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
  const stale = !compiling && result?.status !== "success" && !!result?.pdfPath;
  const status = result?.pdfPath ? pdfAge(main, { compiling, status: result.status, finishedAt }) : compiling ? "Compiling…" : "";

  // "2 min ago" moves on by itself.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section aria-label="PDF" className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative flex h-10 shrink-0 items-center border-b border-border pr-1.5 pl-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-strong">
          <FileIcon path={name} />
          <span className="truncate" title={name}>
            {name}
          </span>
          {status && (
            <span title={status} className={`ml-1 min-w-0 truncate text-xs ${stale ? "text-danger" : "text-muted"}`}>
              {status}
            </span>
          )}
        </div>
        {onClose && <IconButton label="Close the PDF" icon="close" onClick={onClose} />}
        {compiling && (
          <span aria-hidden="true" className="texo-fade-in absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
            <span className="texo-bar-indeterminate block h-full rounded-full bg-accent" />
          </span>
        )}
      </div>
      <CompileError />
      {block ? <CompileBlockNote block={block} /> : <TrustBanner />}
      <div className={block ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        <PdfViewer />
      </div>
    </section>
  );
}
