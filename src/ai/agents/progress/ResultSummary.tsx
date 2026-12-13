// How a run came out: its counters ("23 found · 18 new · 5 duplicates"),
// the plain reason when it failed, a note when changes need a closer look,
// and the links that fit (Review the plan, Review changes, Open report,
// Retry). The run's page adds Stop and Delete around these.

import { TriangleAlert } from "../../../components/icons";
import { isActive, isRebuttalPlan, runProgress, type RunSummary } from "../../../lib/agentsApi";
import { openAgentDialog } from "../dialogStore";
import { canContinue, canRetry } from "../runsStore";
import { countsText } from "./progressModel";

/** A small outlined button; `nextBtn` is the one thing waiting on you. */
export const linkBtn = "inline-flex h-[30px] items-center gap-1.5 rounded-sm border border-border-strong px-2.5 text-sm text-text hover:bg-surface-2 disabled:opacity-50";
const nextBtn = "inline-flex h-[30px] items-center gap-1.5 rounded-sm bg-accent px-2.5 text-sm text-accent-ink hover:bg-accent-strong";

/** What a run found or did, and why it stopped if it failed. */
export function ResultSummary({ run }: { run: RunSummary }) {
  const counts = countsText(runProgress(run).counts);
  const toReview = run.pendingFiles > 0 || run.conflictFiles > 0;
  const failed = run.status === "failed" || run.status === "interrupted";
  if (!counts && !run.error && !(run.needsAttention && toReview)) return null;
  return (
    <div className="space-y-1">
      {counts && <p className="tabular-nums text-muted">{counts}</p>}
      {run.error && (
        <p className={failed ? "text-danger" : ""}>{run.error}</p>
      )}
      {toReview && canContinue(run) && <p className="text-muted">Review its changes first. Then you can continue with what is left.</p>}
      {run.needsAttention && toReview && (
        <p className="flex items-center gap-1.5">
          <TriangleAlert size={14} className="text-warning" /> Some changes need your attention.
        </p>
      )}
    </div>
  );
}

/** The links for what to do next with a run. */
export function ResultActions({ run, onRetry, onContinue }: { run: RunSummary; onRetry: () => void; onContinue?: () => void }) {
  const active = isActive(run.status);
  const toReview = run.pendingFiles > 0 || run.conflictFiles > 0;
  const plan = run.status === "awaiting_input" && isRebuttalPlan(run.awaiting);
  return (
    <>
      {plan && (
        <button type="button" className={nextBtn} onClick={() => openAgentDialog({ type: "plan", runId: run.id })}>
          Review the plan
        </button>
      )}
      {run.status === "awaiting_input" && !plan && <span className="text-muted">This task is waiting for an answer Texo can't show yet.</span>}
      {toReview && (
        <button type="button" className={nextBtn} onClick={() => openAgentDialog({ type: "changes", runId: run.id })}>
          Review changes
        </button>
      )}
      {!toReview && run.changedFiles > 0 && !active && (
        <button type="button" className={linkBtn} onClick={() => openAgentDialog({ type: "changes", runId: run.id })}>
          Changes
        </button>
      )}
      {run.hasReport && (
        <button type="button" className={linkBtn} onClick={() => openAgentDialog({ type: "report", runId: run.id })}>
          Open report
        </button>
      )}
      {onContinue && !toReview && canContinue(run) && (
        <button type="button" className={nextBtn} title="Starts a new task for what this one didn't get to" onClick={onContinue}>
          Continue
        </button>
      )}
      {canRetry(run) && (
        <button type="button" className={linkBtn} onClick={onRetry}>
          Retry
        </button>
      )}
    </>
  );
}
