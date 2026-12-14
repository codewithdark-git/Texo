// What the compiler wrote, line by line while it runs, or the full TeX log
// file. It follows the output until you scroll up.
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "../../components/icons";
import { toast } from "../../ui";
import { ENGINE_NAMES } from "../CompileControls";
import { useCompile } from "../compileStore";
import { baseName } from "../paths";
import { useWorkspace } from "../store";
import { CompileBlockNote, CompileError } from "./compileNotices";
import { compileSummary, useCompileBlock } from "./compileState";
import { IconButton } from "./ViewHeader";

export function OutputPanel() {
  const result = useCompile((s) => s.result);
  const output = useCompile((s) => s.output);
  const compiling = useCompile((s) => s.compiling);
  const building = useCompile((s) => s.building);
  // Another tab may have come to the front since, with another target.
  const own = useCompile((s) => (s.building && s.building === s.target?.document ? s.target.engine : undefined));
  const setting = useWorkspace((s) => s.project?.engine ?? "pdflatex");
  const working = `Compiling ${building ? `${baseName(building)} ` : ""}with ${ENGINE_NAMES[own ?? setting]}…`;
  const block = useCompileBlock();
  const [fullLog, setFullLog] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);

  // A new compile is followed from its start.
  useEffect(() => {
    if (compiling) follow.current = true;
  }, [compiling]);
  useEffect(() => {
    const el = box.current;
    if (el && compiling && follow.current) el.scrollTop = el.scrollHeight;
  }, [output, compiling]);

  const text = fullLog ? result?.log : output.join("\n") || result?.output;
  const copy = () =>
    void navigator.clipboard.writeText(text ?? "").then(
      () => toast("Copied.", "success"),
      () => toast("Texo couldn't copy to the clipboard.", "error"),
    );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <CompileError />
      {block ? (
        <CompileBlockNote block={block} />
      ) : (
        <>
          <div className="flex h-[30px] shrink-0 items-center gap-3 border-b border-border pr-2 pl-5 text-xs text-muted">
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {compiling && <Loader2 size={14} className="shrink-0 animate-spin" />}
              <span className="truncate">{compiling ? working : result ? compileSummary(result, result.document ? baseName(result.document) : undefined) : "Not compiled yet"}</span>
            </span>
            <label className="flex shrink-0 items-center gap-1.5" title="Show the full TeX log file instead of console output">
              <input type="checkbox" checked={fullLog} onChange={(e) => setFullLog(e.target.checked)} />
              Full TeX log
            </label>
            <IconButton label="Copy the output" icon="copy" size={14} disabled={!text} onClick={copy} />
          </div>
          <pre
            ref={box}
            tabIndex={0}
            aria-label={fullLog ? "TeX log" : "Compile output"}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}
            className="min-h-0 flex-1 overflow-auto px-5 py-1.5 font-mono text-xs leading-[18px] whitespace-pre-wrap select-text"
          >
            {text || <span className="font-sans text-sm text-muted">{fullLog ? "No log file yet." : "No output yet."}</span>}
          </pre>
        </>
      )}
    </div>
  );
}
