// Before "Polish the writing" rewrites anything: the style guide it made for
// this paper, to edit, and the sections to rewrite with the stiff places it
// found in each.
import { useState } from "react";
import { TriangleAlert } from "../../components/icons";
import { agentsApi } from "../../lib/agentsApi";
import { chosenText, type PolishAnswer, type PolishPlan } from "../../lib/polishApi";
import { Button, Modal } from "../../components/Dialog";
import { textareaClass } from "../../components/ui/Input";
import { toast } from "../../ui";
import { errorText } from "./actions";
import { useRuns } from "./runsStore";

export function PolishPlanDialog({ runId, plan, onClose }: { runId: string; plan: PolishPlan; onClose: () => void }) {
  const status = useRuns((s) => s.runs[runId]?.status);
  const [guide, setGuide] = useState(plan.guide);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(() => new Set(plan.sections.filter((s) => s.polish).map((s) => s.n)));
  const [busy, setBusy] = useState(false);
  const waiting = status === "awaiting_input";
  const all = chosen.size === plan.sections.length;

  const toggle = (n: number) => {
    const next = new Set(chosen);
    if (!next.delete(n)) next.add(n);
    setChosen(next);
  };
  const answer = async (value: PolishAnswer) => {
    setBusy(true);
    try {
      await agentsApi.respond(runId, value);
      onClose();
    } catch (e) {
      toast(errorText(e), "error");
      setBusy(false);
    }
  };

  return (
    <Modal title="How the paper should sound" onClose={onClose} extraWide>
      <div className="space-y-4 text-sm">
        {!waiting && (
          <p className="flex items-center gap-1.5">
            <TriangleAlert size={14} className="text-warning" /> This task isn't waiting for an answer any more.
          </p>
        )}
        <label className="block">
          <span className="font-semibold text-strong">Style guide</span>
          <span className="mt-0.5 block text-muted">Made from your own text. Change, add or remove rules; every rewrite follows them.</span>
          <textarea rows={7} value={guide} onChange={(e) => setGuide(e.target.value)} className={`${textareaClass} mt-1.5 resize-y`} />
        </label>
        <fieldset>
          <legend className="sr-only">Sections to rewrite</legend>
          <div className="flex items-baseline gap-3">
            <h3 className="font-semibold text-strong">Sections to rewrite</h3>
            <span className="text-muted tabular-nums">{chosenText(plan.sections, chosen)}</span>
            <button type="button" className="ml-auto text-accent hover:underline" onClick={() => setChosen(new Set(all ? [] : plan.sections.map((s) => s.n)))}>
              {all ? "Choose none" : "Choose all"}
            </button>
          </div>
          <ul className="mt-1">
            {plan.sections.map((s) => (
              <li key={s.n} className="border-t border-border py-2">
                <label className="flex items-baseline gap-2">
                  <input type="checkbox" checked={chosen.has(s.n)} onChange={() => toggle(s.n)} className="translate-y-0.5" />
                  <span className="min-w-0 break-words">{s.heading}</span>
                  <span className="ml-auto shrink-0 text-muted tabular-nums">{s.words.toLocaleString("en-US")} words</span>
                </label>
                {s.places.length > 0 && (
                  <ul className="mt-1 space-y-0.5 pl-6">
                    {s.places.map((p, i) => (
                      <li key={i}>
                        <q>{p.quote}</q>
                        {p.why && <span className="text-muted"> ({p.why})</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </fieldset>
        <p className="text-muted">
          Texo compares every rewrite with your text. If a number, citation, label, formula or table differs, it keeps your version. You review each change before it's written.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy || !waiting} onClick={() => void answer({ approved: false })}>
            Don't rewrite
          </Button>
          <Button onClick={onClose}>Later</Button>
          <Button variant="primary" disabled={busy || !waiting || chosen.size === 0} onClick={() => void answer({ approved: true, guide, sections: [...chosen].sort((a, b) => a - b) })}>
            Rewrite
          </Button>
        </div>
      </div>
    </Modal>
  );
}
