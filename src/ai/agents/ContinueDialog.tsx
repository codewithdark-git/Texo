// Going on with a task that stopped early: what it has, what is left, and how
// long it may work this time.
import { useState } from "react";
import { runProgress, type RunSummary } from "../../lib/agentsApi";
import { Button, Modal } from "../../components/Dialog";
import { continueRun, errorText } from "./actions";
import { LimitFields, limitsOf, NO_LIMITS } from "./LimitFields";
import { leftToDo } from "./runsStore";

/** What carries over, in plain words. */
export function keptText(run: RunSummary): string {
  const plan = runProgress(run).plan;
  const done = plan.length - leftToDo(run).length;
  const parts = [
    done > 0 ? `${done} of ${plan.length} tasks are settled and won't be done again.` : null,
    run.pendingFiles > 0 ? `Its changes to ${run.pendingFiles === 1 ? "1 file" : `${run.pendingFiles} files`} are kept, and it goes on from them.` : null,
  ].filter(Boolean);
  return parts.join(" ") || "It goes on from what it had finished.";
}

export function ContinueDialog({ project, run, onClose }: { project: string; run: RunSummary; onClose: () => void }) {
  const [limits, setLimits] = useState(NO_LIMITS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = leftToDo(run);
  const chosen = limitsOf(limits);
  const go = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      await continueRun(project, run.id, chosen);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Continue this task" onClose={onClose}>
      <div className="space-y-3 text-sm">
        {run.error && <p className="text-muted">{run.error}</p>}
        <p>{keptText(run)}</p>
        {left.length > 0 && (
          <div>
            <h3 className="font-semibold text-strong">Left to do</h3>
            <ol className="mt-1 max-h-40 space-y-0.5 overflow-auto">
              {left.map((i) => (
                <li key={i.n} className="flex gap-2">
                  <span className="w-5 shrink-0 text-right text-muted tabular-nums">{i.n}.</span>
                  <span className="min-w-0 break-words">{i.task}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <LimitFields value={limits} onChange={setLimits} />
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !chosen} onClick={() => void go()}>
            Continue
          </Button>
        </div>
      </div>
    </Modal>
  );
}
