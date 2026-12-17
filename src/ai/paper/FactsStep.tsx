// Step 2: the facts sheet. Every number with where it stands; the user
// unticks, corrects, adds. Hundreds of rows stay quick: rows are memoised,
// and the browser skips the ones out of sight (content-visibility).

import { memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import { Button, ConfirmDialog } from "../../components/Dialog";
import { ChevronRight, X } from "../../components/icons";
import { Input, inputClass, textareaClass } from "../../components/ui/Input";
import { agentsApi, isActive, type RunSummary } from "../../lib/agentsApi";
import { toast } from "../../ui";
import { IconButton } from "../../workspace/views/ViewHeader";
import { errorText } from "../agents/actions";
import { LiveLine } from "../agents/progress/LiveLine";
import { runStream, useRuns } from "../agents/runsStore";
import { editFact, factsAnswer, filterFacts, isFactsPause, looksLikeNumber, sourceGroup, sourceText, withEdit, type FactShow } from "./paperLogic";
import { EMPTY_FACTS, usePaper } from "./paperStore";
import type { Fact, FactEdit, PaperState } from "./paperTypes";

/** Tick, name, value, unit, source, more. The source goes below on a narrow page. */
const ROW =
  "grid grid-cols-[18px_minmax(0,1fr)_88px_56px_26px] items-center gap-x-2 @min-[760px]/paper:grid-cols-[18px_minmax(0,1fr)_104px_64px_minmax(0,0.8fr)_26px]";
const field = "h-[26px] w-full min-w-0 rounded-sm border border-transparent bg-transparent px-1.5 text-sm text-text enabled:hover:border-border-strong focus:border-border-strong focus:bg-input";

const FactRow = memo(function FactRow({ fact, edit, locked, onEdit }: { fact: Fact; edit: FactEdit | undefined; locked: boolean; onEdit: (f: Fact, patch: FactEdit) => void }) {
  const [open, setOpen] = useState(false);
  const now = withEdit(fact, edit);
  const entered = fact.edited || (edit?.value !== undefined && edit.value !== fact.value);
  const odd = !looksLikeNumber(now.value);
  const source = sourceText(fact.source);
  return (
    <li className="border-b border-border py-0.5" style={{ contentVisibility: "auto", containIntrinsicSize: "auto 31px" }}>
      <div className={`${ROW} ${now.use ? "" : "text-muted"}`}>
        <input type="checkbox" aria-label={`Use ${now.label}`} checked={now.use} disabled={locked} onChange={(e) => onEdit(fact, { use: e.target.checked })} />
        <input className={field} aria-label={`Name of ${fact.id}`} title={now.label} value={now.label} disabled={locked} onChange={(e) => onEdit(fact, { label: e.target.value })} />
        <input
          className={`${field} text-right tabular-nums ${odd ? "text-warning!" : ""}`}
          aria-label={`Value of ${now.label}`}
          aria-invalid={odd || undefined}
          title={odd ? "This isn't a number" : fact.written ? `In the file: ${fact.written}` : undefined}
          value={now.value}
          disabled={locked}
          onChange={(e) => onEdit(fact, { value: e.target.value })}
        />
        <input className={field} aria-label={`Unit of ${now.label}`} value={now.unit} disabled={locked} onChange={(e) => onEdit(fact, { unit: e.target.value })} />
        <span className="hidden truncate text-muted @min-[760px]/paper:block" title={source}>
          {entered ? "Entered by you" : source}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`More about ${now.label}`}
          title="Source and note"
          onClick={() => setOpen((o) => !o)}
          className="grid size-[26px] place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
        >
          <ChevronRight size={14} className={open ? "rotate-90" : ""} />
        </button>
      </div>
      {open && (
        <div className="space-y-1.5 py-1.5 pr-2 pl-[26px]">
          <p className="break-words text-muted select-text">
            {fact.id}: {source}
            {fact.was !== undefined && ` (it was ${fact.was})`}
            {edit?.value !== undefined && edit.value !== fact.value && `. Entered by you; the file says ${fact.written ?? fact.value}.`}
          </p>
          {fact.source.type === "text" && <blockquote className="border-l-2 border-border-strong pl-2 break-words select-text">{fact.source.quote}</blockquote>}
          <Input aria-label={`Note on ${now.label}`} placeholder="A note for the writers" value={now.note ?? ""} disabled={locked} onChange={(e) => onEdit(fact, { note: e.target.value })} />
        </div>
      )}
    </li>
  );
});

const SHOW: [FactShow, string][] = [
  ["all", "All facts"],
  ["ticked", "Ticked"],
  ["unticked", "Not ticked"],
  ["changed", "Changed by you"],
];

export function FactsStep({ run, state }: { run: RunSummary; state: PaperState | null }) {
  const draft = usePaper((s) => s.facts[run.id]) ?? EMPTY_FACTS;
  const setFacts = usePaper((s) => s.setFacts);
  const stream = useRuns((s) => runStream(s.streams, run.id));
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [show, setShow] = useState<FactShow>("all");
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const pause = run.status === "awaiting_input" && isFactsPause(run.awaiting) ? run.awaiting : null;
  const locked = !pause;
  const facts = useMemo(() => state?.facts ?? [], [state]);
  const { edits, added, note } = draft;
  const words = useDeferredValue(query);
  const shown = useMemo(() => filterFacts(facts, edits, words, group, show), [facts, edits, words, group, show]);
  const groups = useMemo(() => [...new Set(facts.map((f) => sourceGroup(f.source)))], [facts]);
  const ticked = useMemo(() => facts.filter((f) => withEdit(f, edits[f.id]).use).length, [facts, edits]);
  const some = shown.length < facts.length;

  const onEdit = useCallback(
    (f: Fact, patch: FactEdit) => {
      const cur = usePaper.getState().facts[run.id] ?? EMPTY_FACTS;
      setFacts(run.id, { edits: editFact(cur.edits, f, patch) });
    },
    [run.id, setFacts],
  );
  const tickAll = (use: boolean) => setFacts(run.id, { edits: shown.reduce((e, f) => editFact(e, f, { use }), edits) });
  const setAdded = (i: number, patch: FactEdit) => setFacts(run.id, { added: added.map((a, k) => (k === i ? { ...a, ...patch } : a)) });

  const approve = async () => {
    setBusy(true);
    try {
      await agentsApi.respond(run.id, factsAnswer(edits, added, note));
      usePaper.getState().sent(run.id);
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  if (!state?.factsFound && !pause)
    return (
      <section aria-label="Reading" className="space-y-2">
        <p className="text-muted">
          {isActive(run.status)
            ? "Texo reads the tables itself. An agent looks through the notes and logs, and Texo checks that each number stands where it says."
            : "The material wasn't read to the end."}
        </p>
        {isActive(run.status) && <LiveLine activity={run.progress?.activity ?? null} stream={stream} idle="Reading the files" />}
        {facts.length > 0 && <p className="tabular-nums">{facts.length === 1 ? "1 number so far" : `${facts.length} numbers so far`}</p>}
      </section>
    );

  return (
    <section aria-label="Facts" className="flex flex-col gap-3">
      <p className="max-w-[75ch]">{pause ? pause.message : "The facts the paper is written from."}</p>
      {state && state.fileNotes.length > 0 && (
        <ul className="list-disc pl-5 text-muted">
          {state.fileNotes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {facts.length > 0 && (
        <div>
          <div className="flex flex-wrap items-center gap-2 pb-2">
            <Input type="search" aria-label="Search the facts" placeholder="Search" className="w-44!" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select aria-label="Source" className={`${inputClass} w-auto! max-w-[14rem]`} value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">All sources</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <select aria-label="Show" className={`${inputClass} w-auto!`} value={show} onChange={(e) => setShow(e.target.value as FactShow)}>
              {SHOW.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
            <span role="status" className="text-muted tabular-nums">
              {ticked} of {facts.length} ticked{some ? `, ${shown.length} shown` : ""}
            </span>
            {!locked && shown.length > 0 && (
              <span className="ml-auto flex gap-1">
                <Button variant="ghost" onClick={() => tickAll(true)}>
                  {some ? "Tick these" : "Tick all"}
                </Button>
                <Button variant="ghost" onClick={() => tickAll(false)}>
                  {some ? "Untick these" : "Untick all"}
                </Button>
              </span>
            )}
          </div>
          <div aria-hidden="true" className={`${ROW} border-b border-border pb-1 text-xs text-muted`}>
            <span />
            <span className="px-1.5">What it is</span>
            <span className="px-1.5 text-right">Value</span>
            <span className="px-1.5">Unit</span>
            <span className="hidden @min-[760px]/paper:block">Where it stands</span>
            <span />
          </div>
          <ul aria-label="Facts">
            {shown.map((f) => (
              <FactRow key={f.id} fact={f} edit={edits[f.id]} locked={locked} onEdit={onEdit} />
            ))}
          </ul>
          {shown.length === 0 && <p className="py-2 text-muted">No fact matches.</p>}
        </div>
      )}
      {pause && (
        <>
          <section aria-label="Your own facts">
            <h3 className="text-base font-semibold text-strong">Your own facts</h3>
            <p className="text-muted">Numbers that aren't in the files. They are marked as entered by you.</p>
            <ul className="mt-1.5 space-y-1.5">
              {added.map((a, i) => (
                <li key={i} className="flex items-center gap-2">
                  <Input aria-label="What it is" placeholder="What it is" value={a.label ?? ""} onChange={(e) => setAdded(i, { label: e.target.value })} />
                  <Input
                    aria-label="Value"
                    placeholder="Value"
                    className="w-28!"
                    value={a.value ?? ""}
                    aria-invalid={(!!a.value && !looksLikeNumber(a.value)) || undefined}
                    onChange={(e) => setAdded(i, { value: e.target.value })}
                  />
                  <Input aria-label="Unit" placeholder="Unit" className="w-20!" value={a.unit ?? ""} onChange={(e) => setAdded(i, { unit: e.target.value })} />
                  <IconButton label="Remove this fact" icon={<X />} onClick={() => setFacts(run.id, { added: added.filter((_, k) => k !== i) })} />
                </li>
              ))}
            </ul>
            <Button className="mt-1.5" onClick={() => setFacts(run.id, { added: [...added, {}] })}>
              Add a fact
            </Button>
          </section>
          <label className="block">
            Anything the writers should know (optional)
            <textarea
              rows={2}
              className={`${textareaClass} mt-1 resize-y`}
              value={note}
              placeholder="Run 3 was stopped early, so don't compare it."
              onChange={(e) => setFacts(run.id, { note: e.target.value })}
            />
          </label>
          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-bg py-3">
            <Button variant="primary" disabled={busy} onClick={() => void approve()}>
              Use these facts
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmStop(true)}>
              Stop here
            </Button>
            <span className="text-muted">Next comes the outline.</span>
          </div>
        </>
      )}
      {confirmStop && (
        <ConfirmDialog
          title="Stop this paper?"
          message="Nothing is written. What was read is kept, and you can continue later."
          confirmLabel="Stop"
          onClose={() => setConfirmStop(false)}
          onConfirm={() => {
            setConfirmStop(false);
            // The edits stay with the paper, for when it goes on.
            void agentsApi.respond(run.id, { approved: false }).catch((e) => toast(errorText(e), "error"));
          }}
        />
      )}
    </section>
  );
}
