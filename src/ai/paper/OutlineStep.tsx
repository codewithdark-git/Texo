// Step 3: the outline, to edit and approve: title, sections and their order,
// what each claims and from which facts, the figures and tables, and the file
// the paper goes to.

import { useState } from "react";
import { Button } from "../../components/Dialog";
import { X } from "../../components/icons";
import { Input, inputClass, textareaClass } from "../../components/ui/Input";
import { agentsApi, isActive, type RunSummary } from "../../lib/agentsApi";
import { toast } from "../../ui";
import { IconButton } from "../../workspace/views/ViewHeader";
import { errorText } from "../agents/actions";
import { LiveLine } from "../agents/progress/LiveLine";
import { runStream, useRuns } from "../agents/runsStore";
import { addSection, claimFrom, figureFrom, figureHome, figureWord, isOutlinePause, move, outlineProblem, patchFigure, patchSection, placeFigure } from "./paperLogic";
import { usePaper, type OutlineDraft } from "./paperStore";
import type { Fact, Outline, OutlineSection, PaperState } from "./paperTypes";

function SectionRow({ s, i, outline, locked, facts, edit }: { s: OutlineSection; i: number; outline: Outline; locked: boolean; facts: Fact[]; edit: (o: Outline) => void }) {
  const name = s.title || `section ${i + 1}`;
  const patch = (p: Partial<OutlineSection>) => edit(patchSection(outline, s.id, p));
  return (
    <li className="border-t border-border py-2">
      <div className="flex items-center gap-2">
        <input type="checkbox" aria-label={`Write ${name}`} checked={s.use} disabled={locked} onChange={(e) => patch({ use: e.target.checked })} />
        <Input aria-label={`Title of section ${i + 1}`} className="min-w-0 flex-1 font-semibold" value={s.title} disabled={locked} placeholder="Title" onChange={(e) => patch({ title: e.target.value })} />
        {!locked && (
          <>
            <IconButton label={`Move ${name} up`} icon="arrow-up" disabled={i === 0} onClick={() => edit({ ...outline, sections: move(outline.sections, i, -1) })} />
            <IconButton label={`Move ${name} down`} icon="arrow-down" disabled={i === outline.sections.length - 1} onClick={() => edit({ ...outline, sections: move(outline.sections, i, 1) })} />
          </>
        )}
      </div>
      {s.use && (
        <div className="mt-1.5 space-y-1.5 pl-[21px]">
          <textarea
            rows={2}
            aria-label={`What ${name} says`}
            placeholder="What it says"
            className={`${textareaClass} resize-y`}
            value={s.purpose}
            disabled={locked}
            onChange={(e) => patch({ purpose: e.target.value })}
          />
          {s.claims.length > 0 && (
            <ul aria-label="Claims" className="space-y-1">
              {s.claims.map((c, k) => (
                <li key={k} className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 break-words">
                    {c.text}
                    <span className={`block text-xs ${c.facts.length ? "text-muted" : "text-warning"}`}>{claimFrom(c, facts)}</span>
                  </span>
                  {!locked && <IconButton label={`Leave out the claim: ${c.text}`} icon={<X size={14} />} onClick={() => patch({ claims: s.claims.filter((_, m) => m !== k) })} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function Figures({ outline, locked, edit }: { outline: Outline; locked: boolean; edit: (o: Outline) => void }) {
  return (
    <section aria-label="Figures and tables">
      <h3 className="text-base font-semibold text-strong">Figures and tables</h3>
      {outline.figures.length === 0 && <p className="text-muted">None planned.</p>}
      <ul>
        {outline.figures.map((f) => {
          const name = f.caption || figureWord(f);
          return (
            <li key={f.id} className="flex gap-2 border-t border-border py-2">
              <input type="checkbox" className="mt-2 self-start" aria-label={`Include ${name}`} checked={f.use} disabled={locked} onChange={(e) => edit(patchFigure(outline, f.id, { use: e.target.checked }))} />
              <div className="min-w-0 flex-1 space-y-1">
                <Input aria-label={`Caption of ${name}`} placeholder="Caption" value={f.caption} disabled={locked || !f.use} onChange={(e) => edit(patchFigure(outline, f.id, { caption: e.target.value }))} />
                <p className="break-words text-muted">
                  {figureWord(f)}. {figureFrom(f)}.
                </p>
              </div>
              <select
                aria-label={`Section of ${name}`}
                className={`${inputClass} w-36! shrink-0`}
                value={figureHome(outline, f.id)}
                disabled={locked || !f.use}
                onChange={(e) => edit(placeFigure(outline, f.id, e.target.value))}
              >
                <option value="">Texo places it</option>
                {outline.sections
                  .filter((s) => s.use && s.kind !== "abstract")
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
              </select>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function OutlineStep({ run, state }: { run: RunSummary; state: PaperState | null }) {
  const saved = usePaper((s) => s.outlines[run.id]);
  const stream = useRuns((s) => runStream(s.streams, run.id));
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState("");
  const pause = run.status === "awaiting_input" && isOutlinePause(run.awaiting) ? run.awaiting : null;

  if (!state?.outline || (!pause && !state.outlineApproved))
    return (
      <section aria-label="Planning" className="space-y-2">
        <p className="text-muted">{isActive(run.status) ? "An agent plans the sections, the claims and the figures from your facts." : "The outline isn't finished."}</p>
        {isActive(run.status) && <LiveLine activity={run.progress?.activity ?? null} stream={stream} idle="Planning the paper" />}
      </section>
    );

  const draft: OutlineDraft = (pause && saved) || { outline: state.outline, note: "", target: pause ? pause.targets[0] : state.target };
  const { outline, target, note } = draft;
  const locked = !pause;
  const set = (patch: Partial<OutlineDraft>) => usePaper.getState().setOutline(run.id, { ...draft, ...patch });
  const edit = (o: Outline) => set({ outline: o });
  const problem = outlineProblem(outline);

  const answer = async (value: unknown, forget = true) => {
    setBusy(true);
    try {
      await agentsApi.respond(run.id, value);
      if (forget) usePaper.getState().sent(run.id);
      setChange("");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Outline" className="flex flex-col gap-4">
      <p className="max-w-[75ch]">{pause ? pause.message : "The outline you approved."}</p>
      <label className="block">
        Title
        <Input className="mt-1" value={outline.title} disabled={locked} onChange={(e) => edit({ ...outline, title: e.target.value })} />
      </label>

      <section aria-label="Sections">
        <h3 className="text-base font-semibold text-strong">Sections</h3>
        <ol>
          {outline.sections.map((s, i) => (
            <SectionRow key={s.id} s={s} i={i} outline={outline} locked={locked} facts={state.facts} edit={edit} />
          ))}
        </ol>
        {!locked && (
          <Button className="mt-1" onClick={() => edit(addSection(outline))}>
            Add a section
          </Button>
        )}
      </section>

      <Figures outline={outline} locked={locked} edit={edit} />

      {pause ? (
        <>
          <fieldset>
            <legend className="text-base font-semibold text-strong">Where the paper goes</legend>
            {pause.mainHasText && <p className="text-muted">Your main document already has text of yours, so a new file is suggested.</p>}
            {pause.targets.map((t) => (
              <label key={t} className="flex min-h-7 items-center gap-2">
                <input type="radio" name="paper-target" checked={target === t} onChange={() => set({ target: t })} />
                <span>{t}</span>
                {pause.mainHasText && t !== pause.targets[0] && <span className="text-warning">The draft replaces the text in it, once you accept the changes.</span>}
              </label>
            ))}
          </fieldset>
          <label className="block">
            Anything the writers should know (optional)
            <textarea rows={2} className={`${textareaClass} mt-1 resize-y`} value={note} onChange={(e) => set({ note: e.target.value })} />
          </label>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (change.trim()) void answer({ approved: false, again: true, note: change.trim() });
            }}
          >
            <label className="min-w-0 flex-1">
              Or ask for another outline
              <Input className="mt-1" placeholder="Combine the two method sections" value={change} onChange={(e) => setChange(e.target.value)} />
            </label>
            <Button type="submit" disabled={busy || !change.trim()}>
              Plan again
            </Button>
          </form>
          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-bg py-3">
            <Button variant="primary" disabled={busy || !!problem} onClick={() => void answer({ approved: true, outline, target, ...(note.trim() ? { note: note.trim() } : {}) })}>
              Approve and write
            </Button>
            <Button variant="ghost" disabled={busy} title="What is done so far is kept" onClick={() => void answer({ approved: false }, false)}>
              Stop here
            </Button>
            <span className={problem ? "text-warning" : "text-muted"}>{problem ?? "Writing takes a while. You can close this tab."}</span>
          </div>
        </>
      ) : (
        <p className="text-muted">The paper goes to {state.target}.</p>
      )}
    </section>
  );
}
