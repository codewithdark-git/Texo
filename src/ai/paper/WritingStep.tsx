// Step 4: the writing. Who works on what now, every part with its state, and
// what the checks found so far.

import { Loader2 } from "../../components/icons";
import { isActive, runProgress, type RunSummary, type Step } from "../../lib/agentsApi";
import { runningTools } from "../agents/progress/progressModel";
import { LiveLine } from "../agents/progress/LiveLine";
import { PersonaLanes } from "../agents/progress/PersonaLanes";
import { PlanChecklist } from "../agents/progress/PlanChecklist";
import { RunSection } from "../agents/progress/RunSection";
import { plainSummary, streamKey, useRuns } from "../agents/runsStore";
import { lanesNow, takenOut, type LaneNow } from "./paperLogic";
import type { PaperState } from "./paperTypes";

/** One part being worked on: its name, and the last thing heard from it. */
function Lane({ runId, lane }: { runId: string; lane: LaneNow }) {
  const said = useRuns((s) => s.streams.text[streamKey(runId, lane.lane)]);
  return (
    <li className="flex items-start gap-2 py-[3px]">
      <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" />
      <span className="w-2/5 shrink-0 truncate" title={lane.lane}>
        {lane.lane}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted">{plainSummary(said ?? "").slice(-160) || lane.last || "Starting"}</span>
    </li>
  );
}

export function WritingStep({ run, state, steps }: { run: RunSummary; state: PaperState | null; steps: Step[] }) {
  const active = isActive(run.status);
  const { plan, activity } = runProgress(run);
  const lanes = active ? lanesNow(plan, steps) : [];
  const taken = state ? takenOut(state) : [];
  const found = state?.references.length ?? 0;
  const notes = state ? [...state.warnings, ...state.skipped] : [];
  return (
    <>
      <p className="max-w-[75ch] text-muted">
        Several agents work side by side on a private copy. The introduction, the conclusion and the abstract come after the results, and one agent reads the whole at the end.
      </p>
      {active && (
        <RunSection title="Now">
          {lanes.length > 0 ? (
            <ul aria-label="Who works on what">
              {lanes.map((l) => (
                <Lane key={l.lane} runId={run.id} lane={l} />
              ))}
            </ul>
          ) : (
            <LiveLine activity={activity} idle="Putting the parts together" />
          )}
        </RunSection>
      )}
      <PlanChecklist plan={plan} active={active} />
      <RunSection title="Checks">
        <ul className="list-disc space-y-0.5 pl-5">
          {taken.length === 0 ? (
            <li>No number, citation or reference had to be taken out so far.</li>
          ) : (
            <li>
              Texo took {taken.length === 1 ? "1 thing" : `${taken.length} things`} out of the drafts and left a [TBD] there:
              <ul className="list-disc pl-5 text-muted">
                {taken.map((t, i) => (
                  <li key={i} className="break-words">
                    {t.section}: {t.text}
                  </li>
                ))}
              </ul>
            </li>
          )}
          {found > 0 && <li>{found === 1 ? "1 related paper was added. It exists in the service it comes from." : `${found} related papers were added. Each exists in the service it comes from.`}</li>}
          {state?.compile && <li>{state.compile.ok === null ? "It couldn't be compiled here." : state.compile.ok ? "It compiles." : "It doesn't compile yet."}</li>}
          {notes.map((n) => (
            <li key={n} className="break-words">
              {n}
            </li>
          ))}
        </ul>
      </RunSection>
      {steps.some((s) => s.sub) && <PersonaLanes title="What each did" steps={steps} running={runningTools(runProgress(run))} active={active} />}
    </>
  );
}
