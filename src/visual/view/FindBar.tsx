import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Dialog";
import { Codicon, TriangleAlert, type CodiconName } from "../../components/icons";
import { inputClass } from "../../components/ui/Input";
import { IconButton } from "../../workspace/views/ViewHeader";
import type { EditorView } from "prosemirror-view";
import { replaceAll, replaceCurrent, setQuery, step, type FindState } from "./find";

interface Props {
  view: EditorView;
  state: FindState | undefined;
  replace: boolean;
  /** Bumped to focus the find field again. */
  focusKey: number;
  onClose(): void;
  toast(text: string, kind?: "success" | "info" | "error"): void;
}

/** Find and replace for Visual mode, at the top right of the page. */
export function FindBar({ view, state, replace: showReplace, focusKey, onClose, toast }: Props) {
  const [text, setText] = useState(state?.query.text ?? "");
  const [caseSensitive, setCase] = useState(state?.query.caseSensitive ?? false);
  const [wholeWord, setWhole] = useState(state?.query.wholeWord ?? false);
  const [replacement, setReplacement] = useState("");
  const [withReplace, setWithReplace] = useState(showReplace);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Start from the selected text, as the code editor does.
    const { from, to } = view.state.selection;
    const sel = view.state.doc.textBetween(from, to, " ");
    if (sel && !sel.includes("\n") && sel.length < 200) setText(sel);
    setWithReplace((r) => r || showReplace);
    input.current?.focus();
    input.current?.select();
  }, [focusKey, showReplace, view]);

  useEffect(() => {
    setQuery(view, { text, caseSensitive, wholeWord });
  }, [view, text, caseSensitive, wholeWord]);

  useEffect(() => () => setQuery(view, { text: "", caseSensitive: false, wholeWord: false }), [view]);

  const total = state?.matches.length ?? 0;
  const close = () => {
    onClose();
    view.focus();
  };
  const toggle = (on: boolean, set: (v: boolean) => void, icon: CodiconName, title: string) => (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      aria-label={title}
      onClick={() => set(!on)}
      className={`grid size-[22px] shrink-0 place-items-center rounded-[3px] ${on ? "bg-selected text-selected-ink" : "text-muted hover:bg-surface-2 hover:text-text"}`}
    >
      <Codicon name={icon} />
    </button>
  );

  return (
    <div
      role="search"
      className="absolute top-[35px] right-4 z-30 flex w-[26rem] max-w-[calc(100%-2rem)] flex-col gap-1.5 rounded-b-[4px] border border-t-0 border-border-strong bg-surface p-1.5 text-[13px] shadow-[var(--shadow-pop)]"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="flex items-center gap-1">
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(view, e.shiftKey ? -1 : 1);
            }
          }}
          placeholder="Find"
          aria-label="Find"
          className={`${inputClass} min-w-0 flex-1`}
        />
        {toggle(caseSensitive, setCase, "case-sensitive", "Match case")}
        {toggle(wholeWord, setWhole, "whole-word", "Whole word")}
        <span className="w-16 shrink-0 text-center text-xs text-muted">
          {text ? (total ? `${(state?.current ?? 0) + 1} of ${total}` : "No results") : ""}
        </span>
        <IconButton label="Previous (Shift+Enter)" icon="arrow-up" onClick={() => step(view, -1)} />
        <IconButton label="Next (Enter)" icon="arrow-down" onClick={() => step(view, 1)} />
        <IconButton label="Close (Esc)" icon="close" onClick={close} />
      </div>
      {withReplace ? (
        <div className="flex items-center gap-1">
          <input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceCurrent(view, replacement);
              }
            }}
            placeholder="Replace"
            aria-label="Replace"
            className={`${inputClass} min-w-0 flex-1`}
          />
          <Button onClick={() => replaceCurrent(view, replacement)}>Replace</Button>
          <Button
            onClick={() => {
              const n = replaceAll(view, replacement);
              if (n) toast(`Replaced ${n} ${n === 1 ? "match" : "matches"}`);
            }}
          >
            Replace all
          </Button>
        </div>
      ) : (
        <button type="button" onClick={() => setWithReplace(true)} className="self-start px-1 text-xs text-accent hover:underline">
          Replace…
        </button>
      )}
      {!!state?.inCode && (
        <div className="flex items-center gap-1.5 px-1 text-xs">
          <TriangleAlert size={14} className="text-warning" />
          {state.inCode} {state.inCode === 1 ? "match" : "matches"} inside LaTeX code. Replace them in Code mode.
        </div>
      )}
    </div>
  );
}
