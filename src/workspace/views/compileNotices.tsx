// The messages about a compile that Problems, Output and the PDF share: no
// LaTeX found, no main document, the latexmkrc that was skipped, and hints
// with the button that applies them.
import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Glyph } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { bibtexBackendEdit, parseHint } from "../../editor/biblatexFix";
import { toast } from "../../ui";
import { shownDocument, useCompile } from "../compileStore";
import { documentName } from "../documents";
import { InstallPackageFix } from "../InstallPackageFix";
import { getModel, useWorkspace } from "../store";
import { compileNews, pdfName, type CompileBlock } from "./compileState";

function Note({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex shrink-0 gap-2 border-b border-border px-5 py-2 text-sm">
      <span className="mt-px shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Shown when the project's latexmkrc was skipped. */
export function TrustBanner() {
  const ignored = useCompile((s) => !!s.result?.rcIgnored);
  const trust = useCompile((s) => s.trust);
  if (!ignored) return null;
  return (
    <Note icon={<Glyph name="warning" className="text-warning" />}>
      <p>
        This project has a <span className="font-mono">latexmkrc</span> file. It can run programs on your PC, so Texo skipped it. Trust the project only if you know where it came from.
      </p>
      <Button className="mt-1.5" onClick={() => void trust()}>
        Trust this project
      </Button>
    </Note>
  );
}

/**
 * Says so when the PDF and problems on screen are another document's than the
 * open file's, and leads to the right ones: those it already has, or a compile.
 */
export function OtherDocumentNote() {
  const shown = useCompile(shownDocument);
  const target = useCompile((s) => s.target);
  const hasPdf = useCompile((s) => !!s.target?.document && (!!s.target.built || !!s.kept[s.target.document]?.result.pdfPath));
  const compiling = useCompile((s) => s.compiling);
  const files = useWorkspace((s) => s.files);
  const wanted = target?.document;
  if (!wanted || wanted === shown || compiling || (!shown && !hasPdf)) return null;
  const name = documentName(wanted, files);
  return (
    <Note icon={<Glyph name="info" className="text-info" />}>
      <p>{shown ? `This is from ${documentName(shown, files)}. ${target.pinned ? "Compile" : "The open file"} builds ${name}.` : `${name} has a PDF from before.`}</p>
      {hasPdf ? (
        <Button className="mt-1.5" onClick={() => useCompile.getState().showTarget()}>
          Show {pdfName(name)}
        </Button>
      ) : (
        <Button className="mt-1.5" onClick={() => void useCompile.getState().compile()}>
          Compile {name}
        </Button>
      )}
    </Note>
  );
}

/**
 * Switches the compiled document's biblatex to the BibTeX backend. The edit goes
 * through the file's editor model, so Ctrl+Z undoes it and saving and
 * auto-compile pick it up like a typed change.
 */
async function switchToBibtexBackend() {
  const ws = useWorkspace.getState();
  const main = useCompile.getState().result?.document ?? ws.project?.mainDocument;
  if (!main) return;
  if (!getModel(main)) await ws.openFile(main);
  if (useWorkspace.getState().project?.path !== ws.project?.path) return;
  const model = getModel(main);
  if (!model) {
    toast(`Couldn't open ${main}.`, "error");
    return;
  }
  const edit = bibtexBackendEdit(model.getValue());
  if (!edit) {
    toast(`${main} has no \\usepackage{biblatex} that uses Biber.`, "info");
    return;
  }
  const from = model.getPositionAt(edit.start);
  const to = model.getPositionAt(edit.end);
  model.pushStackElement();
  model.pushEditOperations(
    [],
    [{ range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text: edit.text }],
    () => null,
  );
  model.pushStackElement();
  // Save now rather than waiting for autosave; saving starts the auto-compile.
  await useWorkspace.getState().save(main);
  if (!useCompile.getState().auto) void useCompile.getState().compile(false, main);
  toast(`${main} now uses BibTeX for the bibliography.`);
}

/** What Texo suggests after a compile; a hint that carries a fix gets a button that applies it. */
export function CompileHints() {
  const hints = useCompile((s) => s.result?.hints);
  return hints?.map((hint) => {
    const { fix, arg, text } = parseHint(hint);
    return (
      <Note key={hint} icon={<Glyph name="info" className="text-info" />}>
        <p>{text}</p>
        {fix === "biblatex-bibtex" && (
          <Button className="mt-1.5" onClick={() => void switchToBibtexBackend()}>
            Use BibTeX backend
          </Button>
        )}
        {fix === "install-package" && arg && <InstallPackageFix pkg={arg} />}
      </Note>
    );
  });
}

/**
 * Says how a compile ended, for screen readers, whatever part of the window
 * shows. Only one somebody asked for: most just follow a save.
 */
export function CompileAnnouncer() {
  const text = useCompile((s) => (s.compiling || !s.asked ? "" : s.error ? "Compile failed" : s.result ? compileNews(s.result) : ""));
  return (
    <p role="status" className="sr-only">
      {text}
    </p>
  );
}

/** An error of Texo's own while compiling (not one in the paper). */
export function CompileError() {
  const error = useCompile((s) => s.error);
  if (!error) return null;
  return (
    <div role="alert">
      <Note icon={<Glyph name="error" className="text-danger" />}>{error}</Note>
    </div>
  );
}

/** In place of the problems or the PDF when the project can't compile at all. */
export function CompileBlockNote({ block }: { block: CompileBlock }) {
  const refresh = useCompile((s) => s.refreshToolchains);
  // LaTeX is there, but not the engine this document needs.
  const missing = useCompile((s) => (s.result?.status === "noEngine" ? s.result.hints[0] : undefined));
  if (!block) return null;
  if (block === "noMainDocument")
    return <p className="px-5 py-2 text-sm">There's no main document to compile. Right-click a .tex file in the Explorer and choose “Set as main document”.</p>;
  return (
    <div className="max-w-[60ch] px-5 py-2 text-sm">
      {missing ? (
        <p>{missing}</p>
      ) : (
        <>
          <p className="font-semibold">No LaTeX installation found</p>
          <p className="mt-1">
            Texo's built-in engine is missing, and no MiKTeX or TeX Live was found. Reinstall Texo to restore the built-in engine, or install MiKTeX, then check again.
          </p>
        </>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void openUrl("https://miktex.org/download")}>
          Get MiKTeX
        </Button>
        {missing ? (
          <Button onClick={() => void useCompile.getState().compile()}>Compile again</Button>
        ) : (
          <Button onClick={() => void refresh()}>Check again</Button>
        )}
      </div>
    </div>
  );
}
