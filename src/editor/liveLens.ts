// Two things the code editor shows between its lines, so you don't have to
// look away from them: the equation you are writing, drawn as it will print,
// and what the last compile said about a line, with a button that fixes it.
// Both are Monaco "view zones": room between two lines that isn't text.
import type { Issue } from "../lib/api";
import { crossesBlankLine, findMathAt, scanStartLine } from "./mathHover";
import type { monaco } from "./monaco";

const DRAW_MS = 140;
const AHEAD = 60;
/** The room above and below a note, as in styles.css. */
const PAD = 8;

/** The errors worth a note under their line: one per line, real ones first met, none that only follow from another. */
export function lineErrors(issues: readonly Issue[], path: string | null): Issue[] {
  const seen = new Set<number>();
  return issues.filter((i) => {
    if (i.severity !== "error" || i.consequence || !i.line || i.file !== path || seen.has(i.line)) return false;
    seen.add(i.line);
    return true;
  });
}

type Editor = monaco.editor.IStandaloneCodeEditor;

/** One zone of the editor that comes, changes and goes. */
function zoneOf(editor: Editor) {
  let id: string | null = null;
  let sizes: ResizeObserver | undefined;
  return {
    /** `domNode` holds one element, whose height the zone follows when the editor gets narrower or wider. */
    show(afterLineNumber: number, domNode: HTMLElement, heightInPx: number) {
      const zone = { afterLineNumber, domNode, heightInPx, suppressMouseDown: true };
      editor.changeViewZones((zones) => {
        if (id) zones.removeZone(id);
        id = zones.addZone(zone);
      });
      const inner = domNode.firstElementChild as HTMLElement;
      sizes?.disconnect();
      sizes = new ResizeObserver(() => {
        const height = inner.offsetHeight + PAD;
        if (!id || inner.offsetHeight === 0 || height === zone.heightInPx) return;
        zone.heightInPx = height;
        editor.changeViewZones((zones) => id && zones.layoutZone(id));
      });
      sizes.observe(inner);
    },
    hide() {
      sizes?.disconnect();
      if (!id) return;
      editor.changeViewZones((zones) => id && zones.removeZone(id));
      id = null;
    },
  };
}

/** How tall `node` will be at the width of the text. */
function heightOf(editor: Editor, node: HTMLElement): number {
  const room = document.createElement("div");
  room.style.cssText = `position:absolute;visibility:hidden;width:${Math.max(120, editor.getLayoutInfo().contentWidth)}px`;
  room.append(node);
  document.body.append(room);
  const height = node.offsetHeight;
  room.remove();
  return height;
}

/** Draws the display formula the cursor is in under its last line. */
export function attachLiveMath(editor: Editor, enabled: () => boolean): { refresh: () => void; dispose: () => void } {
  const zone = zoneOf(editor);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** What is on screen: the formula and its last line. */
  let drawn = "";
  let turn = 0;
  const hide = () => {
    drawn = "";
    zone.hide();
  };

  const draw = async () => {
    const mine = ++turn;
    const model = editor.getModel();
    const at = editor.getPosition();
    const lang = model?.getLanguageId();
    if (!model || !at || !enabled() || (lang !== "latex" && lang !== "markdown")) return hide();
    const first = scanStartLine(at.lineNumber, (n) => model.getLineContent(n));
    const last = Math.min(model.getLineCount(), at.lineNumber + AHEAD);
    const base = model.getOffsetAt({ lineNumber: first, column: 1 });
    const text = model.getValueInRange({ startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last) });
    const span = findMathAt(text, model.getOffsetAt(at) - base);
    if (!span?.display || !span.body.trim() || crossesBlankLine(span.body)) return hide();
    const line = model.getPositionAt(base + span.end).lineNumber;
    const key = `${line} ${span.env} ${span.body}`;
    if (key === drawn) return;
    const [{ renderTex, displayTex, stripForPreview }, core] = await Promise.all([import("../visual/view/katex"), import("../visual/core")]);
    if (mine !== turn || editor.getModel() !== model) return;
    const context = core.readContext(lang, model.getValue());
    const result = renderTex(displayTex(stripForPreview(span.body).tex, span.env), true, context.macros, context.macrosHash);
    const node = document.createElement("div");
    node.className = "texo-live-math";
    node.setAttribute("aria-hidden", "true");
    const inner = document.createElement("div");
    inner.className = result.error ? "texo-live-math-error" : "";
    if (result.error) inner.textContent = result.error;
    else inner.innerHTML = result.html;
    node.append(inner);
    const height = heightOf(editor, node);
    // It fades in when it arrives, not at every letter.
    if (drawn) node.classList.add("texo-live-math-again");
    drawn = key;
    zone.show(line, node, height);
  };
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void draw().catch(hide), DRAW_MS);
  };
  const subs = [
    editor.onDidChangeCursorPosition(refresh),
    editor.onDidChangeModelContent(refresh),
    editor.onDidChangeModel(() => {
      turn++;
      hide();
      refresh();
    }),
  ];
  return {
    refresh: () => {
      drawn = "";
      refresh();
    },
    dispose: () => {
      clearTimeout(timer);
      turn++;
      subs.forEach((s) => s.dispose());
    },
  };
}

interface ErrorNotes {
  /** Shows these under their lines, in place of the ones before. */
  show: (issues: Issue[], fix: ((issue: Issue) => void) | null) => void;
  dispose: () => void;
}

/** Notes under the lines that stopped the compile. Editing a line takes its note away: it speaks of the text before. */
export function attachErrorNotes(editor: Editor): ErrorNotes {
  let notes: { zone: ReturnType<typeof zoneOf>; mark: monaco.editor.IEditorDecorationsCollection }[] = [];
  const clear = () => {
    for (const n of notes) {
      n.zone.hide();
      n.mark.clear();
    }
    notes = [];
  };
  const sub = editor.onDidChangeModelContent((e) => {
    if (e.isFlush) return clear();
    notes = notes.filter((n) => {
      const line = n.mark.getRange(0)?.startLineNumber;
      if (line && !e.changes.some((c) => c.range.startLineNumber <= line && line <= c.range.endLineNumber)) return true;
      n.zone.hide();
      n.mark.clear();
      return false;
    });
  });
  return {
    show(issues, fix) {
      clear();
      const lines = editor.getModel()?.getLineCount() ?? 0;
      for (const issue of issues) {
        const line = issue.line;
        if (!line || line > lines) continue;
        const node = document.createElement("div");
        node.className = "texo-line-error";
        const inner = document.createElement("div");
        const text = document.createElement("span");
        text.textContent = issue.explanation ? `${issue.message.replace(/\.$/, "")}. ${issue.explanation}` : issue.message;
        inner.append(text);
        if (fix) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Fix it";
          button.title = "Ask the model for a fix, which you review first";
          // The editor would take the press for its own and the click would never come.
          for (const press of ["pointerdown", "mousedown"]) button.addEventListener(press, (e) => e.stopPropagation());
          button.onclick = () => fix(issue);
          inner.append(button);
        }
        node.append(inner);
        const zone = zoneOf(editor);
        zone.show(line, node, heightOf(editor, node));
        notes.push({
          zone,
          mark: editor.createDecorationsCollection([{ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, options: { isWholeLine: true, className: "texo-error-line" } }]),
        });
      }
    },
    dispose() {
      sub.dispose();
      notes = [];
    },
  };
}
