// The task agent's plan as a checklist that ticks itself off: a hollow
// circle waits, a spinner works, a drawn tick is done, a half circle is partly
// done and a cross is not done. What it said about an item is at the right. Rows glide when the list changes (FLIP).

import { useRef } from "react";
import { Glyph, Loader2 } from "../../../components/icons";
import type { PlanItem, PlanStatus } from "../../../lib/agentsApi";
import { useFlip } from "../../../lib/motion";
import { RunSection } from "./RunSection";

const WORDS: Record<PlanStatus, string> = {
  pending: "To do",
  active: "Working on it",
  done: "Done",
  partly: "Partly done",
  notDone: "Not done",
  skipped: "Skipped",
};

/** A tick that draws itself in (held still under reduced motion). */
function DrawnCheck() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0 text-success">
      <path d="M3.5 8.4 6.6 11.5l6-7" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="texo-check-draw" />
    </svg>
  );
}

function HalfCircle() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0 text-warning">
      <circle cx={8} cy={8} r={6} fill="none" stroke="currentColor" strokeWidth={1} />
      <path d="M8 2a6 6 0 0 1 0 12Z" fill="currentColor" />
    </svg>
  );
}

function ItemIcon({ status }: { status: PlanStatus }) {
  switch (status) {
    case "pending":
      return <Glyph name="circle-outline" className="text-muted" />;
    case "active":
      return <Loader2 className="animate-spin" />;
    case "done":
      return <DrawnCheck />;
    case "partly":
      return <HalfCircle />;
    case "notDone":
      return <Glyph name="error" className="text-danger" />;
    case "skipped":
      return <Glyph name="circle-slash" className="text-muted" />;
  }
}

/** `active`: the run still works on it, so what isn't done is still to come. */
export function PlanChecklist({ plan, active = true }: { plan: PlanItem[]; active?: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useFlip(list, [plan.map((i) => `${i.n}:${i.status}:${i.note ?? ""}`).join("|")]);
  if (plan.length === 0) return null;
  const settled = plan.filter((i) => i.status !== "pending" && i.status !== "active").length;
  return (
    <RunSection title="Plan" aside={`${settled} of ${plan.length}`}>
      <ol ref={list}>
        {plan.map((item) => (
          <li key={item.n} data-flip={item.n} className="flex items-start gap-2 py-[3px]">
            <span className="mt-px shrink-0">
              <ItemIcon key={item.status} status={item.status} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={item.status === "pending" ? "text-muted" : item.status === "skipped" ? "text-muted line-through" : ""}>{item.task}</span>
              {(active || item.status !== "pending") && <span className="sr-only">: {WORDS[item.status]}</span>}
            </span>
            {!active && item.status === "pending" && <span className="shrink-0 text-warning">Not reached</span>}
            {item.note && <span className="max-w-[45%] text-right text-muted">{item.note}</span>}
          </li>
        ))}
      </ol>
    </RunSection>
  );
}
