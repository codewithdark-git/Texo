// A run's phases. PhaseStepper is the short form: a row of dots joined by a
// line, with a caption for the phase working now ("Fix round 1 of 3 · 3 errors
// left"). PhaseList, on the run's own page, is one row per phase.

import { Codicon, Loader2 } from "../../../components/icons";
import type { Phase } from "../../../lib/agentsApi";
import { currentPhase, phaseCaption } from "./progressModel";

const STATUS_WORDS: Record<Phase["status"], string> = {
  pending: "not started",
  active: "working",
  done: "done",
  failed: "failed",
  skipped: "skipped",
};

function Dot({ phase }: { phase: Phase }) {
  const base = "relative z-10 block size-2 shrink-0 rounded-full duration-[var(--dur-3)]";
  switch (phase.status) {
    case "done":
      return <span className={`${base} bg-success`} />;
    case "active":
      return <span className={`${base} texo-pulse-dot bg-accent text-accent`} />;
    case "failed":
      return <span className={`${base} bg-danger`} />;
    case "skipped":
      return <span className={`${base} border border-dashed border-muted`} />;
    case "pending":
      return <span className={`${base} border border-muted`} />;
  }
}

export function PhaseStepper({ phases, active = true }: { phases: Phase[]; active?: boolean }) {
  if (phases.length === 0) return null;
  const now = currentPhase(phases);
  const at = now ? phases.indexOf(now) : -1;
  return (
    <div className="min-w-0">
      <ol aria-label="Phases" className="flex items-center">
        {phases.map((p, i) => {
          // The line into a phase fills once the work reached it.
          const reached = p.status !== "pending";
          return (
            <li key={p.id} title={`${p.label}: ${STATUS_WORDS[p.status]}`} className={`flex items-center ${i === 0 ? "" : "flex-1"}`}>
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className={`mx-0.5 h-px flex-1 duration-[var(--dur-4)] ${reached ? "bg-success" : "bg-border-strong"}`}
                />
              )}
              <Dot phase={p} />
              <span className="sr-only">
                {p.label}: {STATUS_WORDS[p.status]}
              </span>
            </li>
          );
        })}
      </ol>
      {now && (
        <p className="mt-1 flex min-w-0 items-baseline gap-1.5 text-xs">
          <span className="shrink-0 tabular-nums text-muted">
            {at + 1}/{phases.length}
          </span>
          <span key={now.id} className={`truncate ${now.status === "failed" ? "text-danger" : active ? "text-text" : "text-muted"}`}>
            {phaseCaption(now)}
          </span>
        </p>
      )}
    </div>
  );
}

function PhaseIcon({ status }: { status: Phase["status"] }) {
  switch (status) {
    case "active":
      return <Loader2 className="animate-spin" />;
    case "done":
      return <Codicon name="check" className="text-success" />;
    case "failed":
      return <Codicon name="error" className="text-danger" />;
    case "skipped":
      return <Codicon name="circle-slash" className="text-muted" />;
    case "pending":
      return <Codicon name="circle-outline" className="text-muted" />;
  }
}

/** The phases as rows: how each stands, its name, and its count or detail at the right. */
export function PhaseList({ phases, active }: { phases: Phase[]; active: boolean }) {
  return (
    <ol aria-label="Phases">
      {phases.map((p) => {
        // A run that stopped leaves its phase marked active; nothing spins then.
        const status = p.status === "active" && !active ? "pending" : p.status;
        const note = [p.total && p.total > 0 ? `${p.done ?? 0} of ${p.total}` : null, p.detail].filter(Boolean).join(", ");
        return (
          <li key={p.id} className="flex items-start gap-2 py-[3px]">
            <span className="mt-px shrink-0">
              <PhaseIcon status={status} />
            </span>
            <span className={`min-w-0 flex-1 ${status === "pending" || status === "skipped" ? "text-muted" : ""}`}>
              {p.label}
              <span className="sr-only">: {STATUS_WORDS[status]}</span>
            </span>
            {note && <span className="max-w-[45%] text-right text-muted tabular-nums">{note}</span>}
          </li>
        );
      })}
    </ol>
  );
}
