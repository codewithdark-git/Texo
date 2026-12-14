// What the last compile means for the views that show it (Problems, Output and
// the PDF): why there is nothing to show, the status in a few words, the
// problems by file, and the panel opening by itself when a compile fails.
import { useEffect, useRef } from "react";
import type { CompileResult, Issue, Toolchains } from "../../lib/api";
import { useCompile } from "../compileStore";
import { useLayout } from "../layoutStore";

const hasAnyEngine = (tc: Toolchains) => !!(tc.pdflatex || tc.xelatex || tc.lualatex || tc.tectonic);

export type CompileBlock = "noEngine" | "noMainDocument" | null;

/** What keeps the project from compiling at all: no LaTeX on this computer, or no main document. */
export function compileBlock(c: { result: CompileResult | null; toolchains: Toolchains | null; compiling: boolean }): CompileBlock {
  const status = c.result?.status;
  if (status === "noEngine") return "noEngine";
  if (c.toolchains && !c.result && !c.compiling && !hasAnyEngine(c.toolchains)) return "noEngine";
  return status === "noMainDocument" ? "noMainDocument" : null;
}

export const useCompileBlock = () => useCompile(compileBlock);

const formatDuration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** How a compile went, in a few words; `name` says of what. */
export function compileSummary(result: CompileResult, name?: string): string {
  const errors = result.issues.filter((i) => i.severity === "error").length;
  const time = formatDuration(result.durationMs);
  switch (result.status) {
    case "success":
      return `Compiled ${name ? `${name} ` : ""}in ${time}`;
    case "failed": {
      const failed = name ? `${name} failed` : "Failed";
      return errors ? `${failed} with ${errors} ${errors === 1 ? "error" : "errors"} after ${time}` : `${failed} with no PDF after ${time}`;
    }
    case "aborted":
      return "Stopped";
    case "timeout":
      return "Timed out";
    default:
      return "";
  }
}

/** The name of the PDF a document builds. */
export const pdfName = (document: string) => document.replace(/\.[^./]+$/, "") + ".pdf";

/** What a screen reader hears when a compile someone asked for ends. */
export function compileNews(result: CompileResult): string {
  const errors = result.issues.filter((i) => i.severity === "error").length;
  switch (result.status) {
    case "success":
      return "Compiled";
    case "failed":
      return errors ? `Compile failed, ${errors} ${errors === 1 ? "error" : "errors"}` : "Compile failed";
    case "timeout":
      return "Compile timed out";
    case "aborted":
      return "Compile stopped";
    default:
      return "Not compiled";
  }
}

export interface FileProblems {
  /** Null for problems that belong to no file. */
  file: string | null;
  issues: Issue[];
}

/** The problems by file, files and problems in the order TeX reported them. */
export function problemsByFile(issues: Issue[]): FileProblems[] {
  const groups = new Map<string | null, Issue[]>();
  for (const issue of issues) {
    const file = issue.file ?? null;
    const list = groups.get(file);
    if (list) list.push(issue);
    else groups.set(file, [issue]);
  }
  return [...groups].map(([file, list]) => ({ file, issues: list }));
}

/** What the layout should know about a finished compile, or null when it changes nothing. */
export function compileOutcome(result: CompileResult): "failed" | "success" | null {
  // A PDF left from an earlier compile doesn't help when TeX stopped on an error.
  const stopped = result.status === "failed" && result.issues.some((i) => i.fatal);
  if ((!result.pdfPath || stopped) && result.status !== "aborted") return "failed";
  return result.status === "success" ? "success" : null;
}

/** Tells the layout how each compile went, so Problems can open when one fails. The shell calls this once. */
export function useCompileOutcome() {
  const result = useCompile((s) => s.result);
  const last = useRef(result);
  useEffect(() => {
    if (!result || result === last.current) return;
    last.current = result;
    const outcome = compileOutcome(result);
    if (outcome) useLayout.getState().afterCompile(outcome);
  }, [result]);
}
