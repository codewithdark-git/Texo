// The response-to-reviewers plan, shown while the run waits in
// awaiting_input: one row per reviewer concern with what the agent plans
// (answer, change the manuscript, or a new experiment marked [TBD]). Edit
// it, then approve to start drafting (agent_respond).

import { useEffect, useState } from "react";
import { Loader2, Trash2, TriangleAlert } from "../../components/icons";
import { isPolishPlan } from "../../lib/polishApi";
import { agentsApi, approvePlan, isRebuttalPlan, type RebuttalAction, type RebuttalConcern } from "../../lib/agentsApi";
import { Button, ConfirmDialog, Modal } from "../../components/Dialog";
import { inputClass, textareaClass } from "../../components/ui/Input";
import { toast } from "../../ui";
import { IconButton } from "../../workspace/views/ViewHeader";
import { errorText } from "./actions";
import { PolishPlanDialog } from "./PolishPlanDialog";
import { useRuns } from "./runsStore";

const ACTIONS: [RebuttalAction, string][] = [
  ["answer", "Answer in the letter"],
  ["change", "Change the manuscript"],
  ["experiment", "Needs a new experiment ([TBD])"],
];

/** The plan a run waits with, whichever kind it is. */
export function PlanDialog(props: { project: string; runId: string; onClose: () => void }) {
  // As it was when the dialog opened: answering it clears the run's own.
  const [awaiting] = useState(() => useRuns.getState().runs[props.runId]?.awaiting);
  if (isPolishPlan(awaiting)) return <PolishPlanDialog runId={props.runId} plan={awaiting} onClose={props.onClose} />;
  return <RebuttalPlanDialog {...props} />;
}

function RebuttalPlanDialog({ project, runId, onClose }: { project: string; runId: string; onClose: () => void }) {
  const summary = useRuns((s) => s.runs[runId]);
  const [concerns, setConcerns] = useState<RebuttalConcern[] | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  useEffect(() => {
    let live = true;
    const fromSummary = summary?.awaiting;
    if (isRebuttalPlan(fromSummary)) {
      setConcerns(fromSummary.concerns.map((c) => ({ ...c })));
      setMessage(fromSummary.message);
      return;
    }
    agentsApi.get(project, runId).then(
      (run) => {
        if (!live) return;
        if (isRebuttalPlan(run.awaiting)) {
          setConcerns(run.awaiting.concerns.map((c) => ({ ...c })));
          setMessage(run.awaiting.message);
        } else setConcerns([]);
      },
      (e) => live && (toast(errorText(e), "error"), onClose()),
    );
    return () => {
      live = false;
    };
    // Load once per run; later summary updates don't reset the user's edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, runId]);

  const stillWaiting = summary ? summary.status === "awaiting_input" : true;
  const patch = (i: number, p: Partial<RebuttalConcern>) => setConcerns((cs) => cs && cs.map((c, k) => (k === i ? { ...c, ...p } : c)));

  const answer = async (value: unknown) => {
    setBusy(true);
    try {
      await agentsApi.respond(runId, value);
      onClose();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Plan for your response" onClose={onClose} extraWide>
      {!concerns ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 size={14} className="animate-spin" /> Loading the plan…
        </p>
      ) : (
        <div className="space-y-3">
          {message && <p className="text-sm leading-[1.45]">{message}</p>}
          {!stillWaiting && (
            <p className="flex items-center gap-1.5 text-sm">
              <TriangleAlert size={14} className="text-warning" /> This run isn't waiting for the plan any more.
            </p>
          )}
          {concerns.length === 0 && <p className="text-sm text-muted">The agent found no reviewer concerns to plan for.</p>}
          <ol>
            {concerns.map((c, i) => (
              <li key={`${c.id}-${i}`} className="border-t border-border py-3">
                <div className="mb-1.5 flex items-center gap-2 text-sm">
                  <span className="font-semibold text-strong">{c.id}</span>
                  {c.reviewer && <span className="text-muted">{c.reviewer}</span>}
                  <select
                    aria-label={`What to do about ${c.id}`}
                    value={c.action}
                    onChange={(e) => patch(i, { action: e.target.value as RebuttalAction })}
                    className={`${inputClass} ml-auto w-auto!`}
                  >
                    {ACTIONS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <IconButton
                    label={`Leave out ${c.id}`}
                    title="Leave this concern out"
                    icon={<Trash2 />}
                    onClick={() => setConcerns((cs) => cs && cs.filter((_, k) => k !== i))}
                  />
                </div>
                {c.quote && <blockquote className="mb-1.5 border-l-2 border-border-strong pl-2 text-sm text-muted">{c.quote}</blockquote>}
                <label className="block text-xs text-muted">
                  The concern
                  <input className={`${inputClass} mt-0.5`} value={c.summary} onChange={(e) => patch(i, { summary: e.target.value })} />
                </label>
                <label className="mt-1.5 block text-xs text-muted">
                  Plan
                  <textarea rows={2} className={`${textareaClass} mt-0.5 resize-y`} value={c.plan} onChange={(e) => patch(i, { plan: e.target.value })} />
                </label>
                {c.action === "change" && (
                  <label className="mt-1.5 block text-xs text-muted">
                    File to change (optional)
                    <input className={`${inputClass} mt-0.5 font-mono`} value={c.file ?? ""} onChange={(e) => patch(i, { file: e.target.value || undefined })} />
                  </label>
                )}
              </li>
            ))}
          </ol>
          <label className="block text-xs text-muted">
            A note for the drafting step (optional)
            <textarea rows={2} className={`${textareaClass} mt-1 resize-y`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Keep the tone short and polite." />
          </label>
          <p className="text-xs text-muted">Experiments you haven't run are left as [TBD: …] in the letter; the agent never invents results.</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy || !stillWaiting} onClick={() => setConfirmStop(true)}>
              Stop here
            </Button>
            <Button onClick={onClose}>Later</Button>
            <Button variant="primary" disabled={busy || !stillWaiting || concerns.length === 0} onClick={() => void answer(approvePlan(concerns, note))}>
              {busy && <Loader2 size={14} className="animate-spin" />} Approve and draft
            </Button>
          </div>
        </div>
      )}
      {confirmStop && (
        <ConfirmDialog
          title="Stop without drafting?"
          message="The agent stops here and won't write the response letter. You can start a new response later."
          confirmLabel="Stop"
          danger
          onClose={() => setConfirmStop(false)}
          onConfirm={() => {
            setConfirmStop(false);
            void answer({ approved: false });
          }}
        />
      )}
    </Modal>
  );
}
