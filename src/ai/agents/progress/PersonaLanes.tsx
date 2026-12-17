// A reviewer run's sub-runs side by side: one lane per persona (and the area
// chair) with its step count and what it did last, a spinner on the one
// working now. A lane opens to its own grouped steps.

import { useState } from "react";
import { ChevronRight, Loader2 } from "../../../components/icons";
import type { Activity, Step } from "../../../lib/agentsApi";
import { StatusDot } from "../../../components/ui/StatusDot";
import { plainSummary } from "../runsStore";
import { lanes, type Lane } from "./progressModel";
import { RunSection } from "./RunSection";
import { StepGroups } from "./StepGroups";

function LaneRow({ lane, working, runActive }: { lane: Lane & { sub: string }; working: Activity | undefined; runActive: boolean }) {
  const [open, setOpen] = useState(false);
  const last = lane.steps[lane.steps.length - 1];
  const failed = lane.steps.some((s) => !s.ok);
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="-mx-1 flex h-7 w-[calc(100%+8px)] items-center gap-2 px-1 text-left hover:bg-surface-2"
      >
        {working ? (
          <Loader2 size={14} className="shrink-0 animate-spin" />
        ) : (
          <span className="grid size-3.5 shrink-0 place-items-center">
            <StatusDot tone={failed ? "warning" : runActive ? "muted" : "success"} />
          </span>
        )}
        <span className="shrink-0">{lane.sub}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted">{working?.label ?? (last ? plainSummary(last.resultSummary) : "")}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted">
          {lane.steps.length} step{lane.steps.length === 1 ? "" : "s"}
        </span>
        <ChevronRight size={14} className={`shrink-0 text-muted transition-transform duration-[var(--dur-2)] ${open ? "rotate-90" : ""}`} />
      </button>
      <div className="texo-collapse" data-open={open ? "" : "false"}>
        <div inert={!open}>
          <div className="ml-[7px] border-l border-border py-0.5 pl-3">
            <StepGroups steps={lane.steps} active={false} />
          </div>
        </div>
      </div>
    </li>
  );
}

/** Lanes for the sub-runs only; null when the steps have none (nothing to split). */
export function PersonaLanes({ steps, running, active, title = "Reviewers" }: { steps: Step[]; running: Activity[]; active: boolean; title?: string }) {
  const subs = lanes(steps).filter((l): l is Lane & { sub: string } => l.sub !== null);
  if (subs.length === 0) return null;
  return (
    <RunSection title={title}>
      <ul>
        {subs.map((l) => (
          <LaneRow key={l.sub} lane={l} working={active ? running.find((a) => a.sub === l.sub) : undefined} runActive={active} />
        ))}
      </ul>
    </RunSection>
  );
}
