// A run's steps, with runs of the same tool folded into one line ("Ran 6
// paper searches · 14 results"). A group opens to its steps, and a step to
// its raw output. Steps that found papers list them underneath.

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Glyph } from "../../../components/icons";
import type { Step } from "../../../lib/agentsApi";
import { PaperStrip } from "../../../library/PaperStrip";
import { plainSummary } from "../runsStore";
import { DatasetStrip } from "./DatasetStrip";
import { groupSteps, stepDatasets, stepFailed, stepPapers, stepReason, type StepGroup } from "./progressModel";

const ms = (n: number) => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);

function stepLine(step: Step): string {
  return step.kind === "message" ? plainSummary(step.resultSummary || "") || "Message" : step.resultSummary;
}

function StepIcon({ step }: { step: Pick<Step, "kind" | "ok" | "notice"> }) {
  return step.kind === "toolCall" ? (
    <Glyph name={step.ok ? "tools" : "error"} size={14} className={step.ok ? "text-muted" : "text-danger"} />
  ) : (
    <Glyph name={step.notice ? "warning" : "comment"} size={14} className={step.notice ? "text-warning" : "text-muted"} />
  );
}

/** One step: a line that opens to the tool's output or the message text. */
export function StepRow({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const detail = step.result || step.text || "";
  const reason = stepReason(step);
  const ok = !stepFailed(step);
  return (
    <li>
      <button
        type="button"
        disabled={!detail}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={detail ? open : undefined}
        className="flex w-full items-start gap-1.5 px-1 py-0.5 text-left enabled:hover:bg-surface-2"
      >
        <span className="mt-0.5 shrink-0">
          <StepIcon step={{ ...step, ok }} />
        </span>
        <span className="min-w-0 flex-1">
          {step.sub && <span className="mr-1 text-muted">{step.sub}:</span>}
          {step.tool && <span className="mr-1.5 font-mono text-xs">{step.tool}</span>}
          <span className={ok ? "text-muted" : "text-danger"}>{stepLine(step)}</span>
          {reason && <span className="block">{reason}</span>}
        </span>
        {step.ms > 0 && <span className="shrink-0 text-xs tabular-nums text-muted">{ms(step.ms)}</span>}
      </button>
      {open && detail && (
        <pre className="mt-0.5 mb-1 ml-6 max-h-48 overflow-auto border border-border bg-bg px-2 py-1 font-mono text-xs whitespace-pre-wrap text-text select-text">{detail}</pre>
      )}
    </li>
  );
}

const MAX_PAPERS = 10;

function groupPapers(g: StepGroup): unknown[] {
  return g.steps.flatMap(stepPapers).slice(0, MAX_PAPERS);
}

/** The datasets the group's steps found, each once. */
function groupDatasets(g: StepGroup) {
  const seen = new Set<string>();
  return g.steps.flatMap(stepDatasets).filter((d) => {
    const key = `${d.source} ${d.id}`;
    return !seen.has(key) && seen.add(key);
  });
}

function Group({ group }: { group: StepGroup }) {
  const [open, setOpen] = useState(false);
  const papers = groupPapers(group);
  const datasets = groupDatasets(group);
  if (group.count === 1)
    return (
      <>
        <StepRow step={group.steps[0]} />
        {papers.length > 0 && (
          <li className="ml-6 py-0.5">
            <PaperStrip papers={papers} />
          </li>
        )}
        {datasets.length > 0 && (
          <li className="ml-6 py-0.5">
            <DatasetStrip datasets={datasets} />
          </li>
        )}
      </>
    );
  const failed = group.count - group.okCount;
  const totalMs = group.steps.reduce((a, s) => a + s.ms, 0);
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start gap-1.5 px-1 py-0.5 text-left hover:bg-surface-2"
      >
        <span className="mt-0.5 shrink-0">
          <StepIcon step={{ kind: "toolCall", ok: failed === 0 }} />
        </span>
        <span className="min-w-0 flex-1">
          {group.sub && <span className="mr-1 text-muted">{group.sub}:</span>}
          {group.tool && <span className="mr-1.5 font-mono text-xs">{group.tool}</span>}
          <span className="text-muted">{group.summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted">
          {totalMs > 0 && ms(totalMs)}
          <ChevronRight size={14} className={`transition-transform duration-[var(--dur-2)] ${open ? "rotate-90" : ""}`} />
        </span>
      </button>
      <div className="texo-collapse" data-open={open ? "" : "false"}>
        {/* Kept mounted so it can fold away; out of reach while folded. */}
        <div inert={!open}>
          <ul className="ml-[10px] border-l border-border pl-2">
            {group.steps.map((s) => (
              <StepRow key={s.n} step={s} />
            ))}
          </ul>
        </div>
      </div>
      {papers.length > 0 && (
        <div className="ml-6 py-0.5">
          <PaperStrip papers={papers} />
        </div>
      )}
      {datasets.length > 0 && (
        <div className="ml-6 py-0.5">
          <DatasetStrip datasets={datasets} />
        </div>
      )}
    </li>
  );
}

/** The step list, grouped; follows the newest step while the run works. */
export function StepGroups({ steps, active, empty }: { steps: Step[]; active: boolean; empty?: string }) {
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) end.current?.scrollIntoView({ block: "nearest" });
  }, [steps.length, active]);
  if (steps.length === 0) return <p className="py-0.5 text-muted">{empty ?? (active ? "Starting…" : "No steps were recorded.")}</p>;
  return (
    <ul className="-mx-1 max-h-96 overflow-y-auto">
      {groupSteps(steps).map((g) => (
        <Group key={g.key} group={g} />
      ))}
      <li ref={end} aria-hidden="true" />
    </ul>
  );
}
