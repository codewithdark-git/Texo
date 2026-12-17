// "Write a paper": the steps on one side (Material, Facts, Outline, Writing,
// Review), the one it is at in the middle. The page can be closed at any
// time; it finds its paper again among the project's tasks.

import { useEffect, useState } from "react";
import { Button } from "../../components/Dialog";
import { Glyph } from "../../components/icons";
import { inputClass } from "../../components/ui/Input";
import { isActive, type RunSummary } from "../../lib/agentsApi";
import { continueRun, errorText, retryRun } from "../agents/actions";
import { RunStateIcon, runSentence, stopRun, useNow } from "../agents/RunCard";
import { canContinue } from "../agents/runsStore";
import { toast } from "../../ui";
import { seeRun } from "../panel/aiPanelStore";
import { FactsStep } from "./FactsStep";
import { MaterialStep, MaterialSummary } from "./MaterialStep";
import { OutlineStep } from "./OutlineStep";
import { canGoOn, currentStep, stepIndex, STEPS, type StepId } from "./paperLogic";
import { usePaper } from "./paperStore";
import { ReviewStep } from "./ReviewStep";
import { usePaperRun } from "./usePaperRun";
import { WritingStep } from "./WritingStep";

const when = (r: RunSummary) => new Date(r.startedAt * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The steps, with a tick on those that are done. A later step can't be opened yet. */
function Steps({ at, view, onPick }: { at: StepId; view: StepId; onPick: (s: StepId) => void }) {
  return (
    <>
      <nav aria-label="Steps" className="hidden w-[168px] shrink-0 overflow-y-auto border-r border-border p-1.5 pt-2.5 @min-[600px]/paper:block">
        <ol>
          {STEPS.map(([id, label], i) => {
            const done = i < stepIndex(at);
            const here = id === view;
            return (
              <li key={id}>
                <button
                  type="button"
                  disabled={i > stepIndex(at)}
                  aria-current={here ? "step" : undefined}
                  onClick={() => onPick(id)}
                  className={`flex h-8 w-full items-center gap-2 rounded-md pr-2 pl-2.5 text-left disabled:text-muted ${here ? "bg-selected text-selected-ink" : "enabled:hover:bg-surface-2"}`}
                >
                  <Glyph name={done ? "check" : id === at ? "circle-filled" : "circle-outline"} size={14} className={done ? "text-success" : id === at ? "text-accent" : "text-muted"} />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {done && <span className="sr-only">(done)</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="shrink-0 px-4 pt-3 @min-[600px]/paper:hidden">
        <select aria-label="Step" className={inputClass} value={view} onChange={(e) => onPick(e.target.value as StepId)}>
          {STEPS.map(([id, label], i) => (
            <option key={id} value={id} disabled={i > stepIndex(at)}>
              {`${i + 1}. ${label}`}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

export function PaperPage({ project }: { project: string }) {
  // First what was typed here before, then the page.
  useEffect(() => usePaper.getState().load(project), [project]);
  const loaded = usePaper((s) => s.project === project);
  return loaded ? <Page project={project} /> : null;
}

function Page({ project }: { project: string }) {
  const { papers, run, full, state, steps, loading } = usePaperRun(project);
  const at = currentStep(run, state);
  const [picked, setPicked] = useState<StepId | null>(null);
  const [busy, setBusy] = useState(false);
  const active = !!run && isActive(run.status);
  const now = useNow(active);
  // It moves on with the paper; a step looked back at stays only until then.
  useEffect(() => setPicked(null), [at, run?.id]);
  // Seen here: it no longer counts as news in the left bar.
  useEffect(() => {
    if (run) seeRun(run.id);
  }, [run?.id, run?.status]);
  const view = picked && stepIndex(picked) <= stepIndex(at) ? picked : at;

  const goOn = async () => {
    if (!run) return;
    setBusy(true);
    if (canContinue(run)) await continueRun(project, run.id, {}).catch((e) => toast(errorText(e), "error"));
    else {
      const id = await retryRun(project, run.id);
      if (id) usePaper.getState().carry(run.id, id);
    }
    setBusy(false);
  };

  const waiting = !!run && !full;
  return (
    <div className="@container/paper flex min-h-0 flex-1 flex-col text-sm">
      <div className="flex min-h-0 flex-1 flex-col @min-[600px]/paper:flex-row">
        <Steps at={at} view={view} onPick={setPicked} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex max-w-[900px] flex-col gap-4 px-4 py-4 @min-[600px]/paper:px-7 @min-[600px]/paper:py-5">
              <header>
                <h2 className="text-2xl font-semibold break-words text-strong">{state?.outline?.title || "Write a paper"}</h2>
                {run ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="flex min-w-0 items-center gap-1.5 text-muted">
                      <RunStateIcon status={run.status} className="shrink-0" />
                      <span className="min-w-0">{runSentence(run, now)}</span>
                    </span>
                    {active && (
                      <Button variant="ghost" onClick={() => void stopRun(run.id)}>
                        Stop
                      </Button>
                    )}
                    {!active && (
                      <Button variant="ghost" onClick={() => usePaper.getState().show("new")}>
                        Start another paper
                      </Button>
                    )}
                    {papers.length > 1 && (
                      <select aria-label="Papers of this project" className={`${inputClass} w-auto! max-w-full`} value={run.id} onChange={(e) => usePaper.getState().show(e.target.value)}>
                        {papers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {`Started ${when(p)}`}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : (
                  <>
                    <p className="mt-1 max-w-[70ch] text-muted">
                      From your idea and your results to a first draft in this project. You check the numbers and approve the outline before anything is written.
                    </p>
                    {papers.length > 0 && (
                      <Button className="mt-2" onClick={() => usePaper.getState().show(null)}>
                        Back to the last paper
                      </Button>
                    )}
                  </>
                )}
              </header>

              {run && canGoOn(run) && (
                <section aria-label="Stopped" className="border-y border-border py-3">
                  {run.error && <p className={run.status === "failed" ? "text-danger" : ""}>{run.error}</p>}
                  <p className="text-muted">
                    {state ? "What was finished is kept. Going on starts from there." : "Nothing was finished yet, so it starts from the beginning."} {state?.factsConfirmed ? "Confirmed facts stay confirmed." : ""}
                  </p>
                  <Button variant="primary" className="mt-2" disabled={busy} onClick={() => void goOn()}>
                    Continue
                  </Button>
                </section>
              )}

              {!run ? (
                loading ? (
                  <p className="text-muted">Looking for your papers…</p>
                ) : (
                  <MaterialStep project={project} />
                )
              ) : waiting ? (
                <p className="text-muted">Loading…</p>
              ) : view === "material" ? (
                <MaterialSummary material={state?.material ?? null} model={run.model} />
              ) : view === "facts" ? (
                <FactsStep key={run.id} run={run} state={state} />
              ) : view === "outline" ? (
                <OutlineStep key={run.id} run={run} state={state} />
              ) : view === "writing" ? (
                <WritingStep run={run} state={state} steps={steps} />
              ) : (
                <ReviewStep run={run} report={full?.report} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
