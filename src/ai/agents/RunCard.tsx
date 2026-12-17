// A background task: RunView is its own editor tab, RunCard its row in the
// Agents tab. The page says in one line where the run stands, then what it
// does now, how it came out, its phases and plan, the reviewers and the
// steps, with the actions that fit the status (Review the plan, Review
// changes, Open report, Stop, Retry, Delete). It announces phase changes and
// the finish to a screen reader. The card shows the same in short: its title
// opens the page, its chevron folds the details.

import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronRight, Glyph, Loader2, type GlyphName } from "../../components/icons";
import { agentsApi, isActive, runProgress, runStatusText, type RunStatus, type RunSummary, type Step } from "../../lib/agentsApi";
import { ProgressRing } from "../../components/ui/ProgressRing";
import { usePresence, useReducedMotion } from "../../lib/motion";
import { toast } from "../../ui";
import type { Density } from "../panel/aiPanelStore";
import { errorText, retryRun } from "./actions";
import { openAgentDialog } from "./dialogStore";
import { useRunFocus } from "./focusStore";
import { LiveLine } from "./progress/LiveLine";
import { PersonaLanes } from "./progress/PersonaLanes";
import { PhaseList, PhaseStepper } from "./progress/PhaseStepper";
import { PlanChecklist } from "./progress/PlanChecklist";
import { health, runFraction, runningTools } from "./progress/progressModel";
import { linkBtn, ResultActions, ResultSummary } from "./progress/ResultSummary";
import { RunSection } from "./progress/RunSection";
import { StepGroups } from "./progress/StepGroups";
import { SayBox } from "./SayBox";
import { runNews, type RunNewsMemory } from "./runNews";
import { elapsedSecs, formatElapsed, formatTokens, kindLabel, runStream, useRuns } from "./runsStore";

/** The id of a run's card, for scrolling it into view. */
export const runCardId = (runId: string) => `run-card-${runId}`;

/** Ticks once a second while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now() / 1000);
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const STATE_ICONS: Record<RunStatus, [GlyphName, string]> = {
  queued: ["circle-outline", "text-muted"],
  running: ["loading", "text-text"],
  awaiting_input: ["question", "text-warning"],
  awaiting_review: ["diff", "text-info"],
  done: ["check", "text-success"],
  failed: ["error", "text-danger"],
  interrupted: ["error", "text-danger"],
  cancelled: ["debug-stop", "text-muted"],
};

/** How a run stands, as an icon: spinning while it works, a question while it waits on you. */
export function RunStateIcon({ status, size = 16, className = "" }: { status: RunStatus; size?: number; className?: string }) {
  if (status === "running") return <Loader2 size={size} className={`animate-spin ${className}`} />;
  const [name, tone] = STATE_ICONS[status];
  return <Glyph name={name} size={size} className={`${tone} ${className}`} />;
}

/** A ring while the run works, filled as far as it got when that is known, else its state icon. */
function RunBadge({ run }: { run: RunSummary }) {
  if (run.status !== "running" && run.status !== "queued") return <RunStateIcon status={run.status} className="mt-px shrink-0" />;
  const label = run.status === "queued" ? "Waiting for a free slot" : `${run.title || kindLabel(run.kind)}: progress`;
  return <ProgressRing size={16} stroke={2} value={runFraction(run) ?? undefined} label={label} tone={run.status === "queued" ? "text-muted" : "text-accent"} className="mt-px shrink-0" />;
}

/** The run's steps, fetched and followed while the card shows them. */
function useSteps(project: string, runId: string, on: boolean): Step[] | undefined {
  const steps = useRuns((s) => s.steps[runId]);
  useEffect(() => {
    if (!on) return;
    void useRuns.getState().follow(project, runId);
    return () => useRuns.getState().unfollow(runId);
  }, [project, runId, on]);
  return on ? steps : undefined;
}

/** Whether a card is open, and the focus request it last acted on. */
export interface CardView {
  open: boolean;
  /** The density the card last matched. */
  density: Density;
  /** The last focus request (seq) the card acted on. */
  seq: number;
  /** The request whose flash shows now; 0 when none. */
  flash: number;
}

/**
 * The card's view after a render with these props. A density switch opens or
 * folds the card to match; a new focus request opens it and flashes it. Both
 * are worked out while rendering, so a card that mounts with a request ends up
 * open whatever the density. Returns `v` itself when nothing changes.
 */
export function cardView(v: CardView, density: Density, focusSeq: number): CardView {
  let next = v;
  if (density !== next.density) next = { ...next, density, open: density === "detailed" };
  if (focusSeq && focusSeq !== next.seq) next = { ...next, seq: focusSeq, open: true, flash: focusSeq };
  return next;
}

/** The first view of a card. */
export const initialCardView = (density: Density, focusSeq: number): CardView =>
  cardView({ open: density === "detailed", density, seq: 0, flash: 0 }, density, focusSeq);

/** Scrolls the card into view when someone asks for this run, then clears the request. */
function useFocusScroll(runId: string, focusSeq: number, ref: RefObject<HTMLElement | null>) {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!focusSeq) return;
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    if (useRunFocus.getState().runId === runId) useRunFocus.getState().clear();
    // Only a new request (seq) acts; `reduced` is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSeq, runId]);
}

/** Asks a working run to stop; says so when it had finished already or couldn't be asked. */
export async function stopRun(runId: string) {
  try {
    const stopped = await agentsApi.cancel(runId);
    if (!stopped) toast("That task had already finished.", "info");
  } catch (e) {
    toast(errorText(e), "error");
  }
}

/** "Fix compile errors · Reviewer 2 · model · 12k tokens". */
function metaLine(run: RunSummary): string {
  const tokens = run.usage.inputTokens + run.usage.outputTokens;
  return [
    kindLabel(run.kind),
    run.profileName && run.profileName !== kindLabel(run.kind) ? run.profileName : null,
    run.model || null,
    tokens > 0 ? formatTokens(tokens) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Where a run stands and for how long, in a sentence or two. */
export function runSentence(run: RunSummary, now: number): string {
  const time = formatElapsed(elapsedSecs(run, now));
  switch (run.status) {
    case "queued":
      return "Waiting for a free slot. It starts on its own.";
    case "running":
      return `Running for ${time}. It works on a private copy: your files change only when you accept its changes.`;
    case "awaiting_input":
      return "Waiting for you.";
    case "awaiting_review":
      return `${run.error ? `Stopped early, after ${time}` : `Finished in ${time}`}. ${runStatusText(run)}.`;
    case "done":
      return run.error ? `Stopped early, after ${time}.` : `Finished in ${time}.`;
    case "failed":
      return `Didn't finish. It ran for ${time}.`;
    case "cancelled":
      return `Stopped after ${time}.`;
    case "interrupted":
      return "Stopped when Texo closed.";
  }
}

/** What to say while a run works but neither calls a tool nor streams. */
function idleText(run: RunSummary): string | undefined {
  if (run.status === "queued") return "Waiting for a free slot";
  if (run.status === "awaiting_input") return undefined;
  if (runProgress(run).phases.length) return "Thinking about the next step…";
  return run.lastStep ?? undefined;
}

function stepCountText(run: RunSummary): string {
  const limit = isActive(run.status) && run.maxSteps ? ` of at most ${run.maxSteps}` : "";
  return `${run.stepCount}${limit} ${run.stepCount === 1 && !limit ? "step" : "steps"}`;
}

/** The plan, the reviewers and the grouped steps. */
function RunDetails({ run, steps }: { run: RunSummary; steps: Step[] | undefined }) {
  const active = isActive(run.status);
  const progress = runProgress(run);
  // Their sub-runs work side by side, each in a lane of its own.
  const split = run.kind === "reviewer" || run.kind === "paper";
  const ownSteps = steps && split ? steps.filter((s) => !s.sub) : steps;
  // A reviewer's steps may all sit under its reviewers.
  const showSteps = !ownSteps || ownSteps.length > 0 || !steps?.length;
  return (
    <>
      <PlanChecklist plan={progress.plan} active={active} />
      {steps && split && <PersonaLanes title={run.kind === "paper" ? "What each did" : undefined} steps={steps} running={runningTools(progress)} active={active} />}
      {showSteps && (
        <RunSection title="Steps" aside={run.stepCount > 0 ? stepCountText(run) : undefined}>
          {ownSteps ? <StepGroups steps={ownSteps} active={active} /> : <p className="text-muted">Loading steps…</p>}
        </RunSection>
      )}
    </>
  );
}

/** What to do next, Stop while it works, and Delete. */
function RunActionsRow({ project, run }: { project: string; run: RunSummary }) {
  const [busy, setBusy] = useState(false);
  const stop = () => {
    setBusy(true);
    void stopRun(run.id).finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ResultActions run={run} onRetry={() => void retryRun(project, run.id)} />
      {isActive(run.status) && (
        <button type="button" className={linkBtn} disabled={busy} onClick={stop}>
          Stop
        </button>
      )}
      <button
        type="button"
        aria-label="Delete run"
        title="Delete this task"
        className="grid size-[26px] place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
        onClick={() => openAgentDialog({ type: "delete", run })}
      >
        <Glyph name="trash" />
      </button>
    </div>
  );
}

export interface RunCardProps {
  project: string;
  run: RunSummary;
  density?: Density;
  /** Goes up when someone asks to see this run (the task list, a toast); 0 otherwise. */
  focusSeq?: number;
}

export function RunCard({ project, run, density = "summary", focusSeq = 0 }: RunCardProps) {
  const active = isActive(run.status);
  const [view, setView] = useState(() => initialCardView(density, focusSeq));
  const card = useRef<HTMLElement>(null);
  const now = useNow(active);
  // Density switches and focus requests are applied while rendering (see cardView).
  const next = cardView(view, density, focusSeq);
  if (next !== view) setView(next);
  const { open, flash } = next;
  const details = usePresence(open, 220);
  const steps = useSteps(project, run.id, details.mounted);
  const progress = runProgress(run);
  const stream = useRuns((s) => runStream(s.streams, run.id));
  const title = run.title || kindLabel(run.kind);

  useFocusScroll(run.id, focusSeq, card);
  // The flash ends on its own; clearing the request (seq back to 0) doesn't cut it short.
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setView((v) => (v.flash === flash ? { ...v, flash: 0 } : v)), 700);
    return () => clearTimeout(t);
  }, [flash]);

  return (
    <article
      ref={card}
      id={runCardId(run.id)}
      aria-label={title}
      className="relative border-b border-border px-5 py-2.5"
    >
      {/* Keyed on the request, so every request plays the flash afresh. */}
      {flash > 0 && <span key={flash} aria-hidden="true" data-flash="" className="texo-flash pointer-events-none absolute inset-0" />}
      <div className="flex items-start gap-2.5">
        <RunBadge run={run} />
        <div className="flex min-w-0 flex-1 items-start gap-0.5">
          <button type="button" onClick={() => useRunFocus.getState().focus(run.id)} title="Open in a tab" className="min-w-0 flex-1 text-left">
            <span className="block truncate hover:underline">{title}</span>
            <span className="block truncate text-xs text-muted">{metaLine(run)}</span>
          </button>
          <button
            type="button"
            onClick={() => setView((v) => ({ ...v, open: !v.open }))}
            aria-expanded={open}
            aria-label={open ? `Fold ${title}` : `Unfold ${title}`}
            title={open ? "Show less" : "Show more"}
            className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
          >
            <ChevronRight className={`transition-transform duration-[var(--dur-2)] ${open ? "rotate-90" : ""}`} />
          </button>
        </div>
        <span className="shrink-0 text-right text-xs text-muted">
          <span className="block">{health(run).label}</span>
          <span className="block tabular-nums">{formatElapsed(elapsedSecs(run, now))}</span>
        </span>
      </div>

      <div className="mt-1.5 space-y-1.5 pl-[26px]">
        {progress.phases.length > 0 && <PhaseStepper phases={progress.phases} active={active} />}
        {active && <LiveLine activity={progress.activity} stream={stream} idle={idleText(run)} />}
        {!active && <p className="text-muted">{run.status === "done" && run.error ? "Stopped early" : runStatusText(run)}</p>}
        <ResultSummary run={run} />
      </div>

      <div className="texo-collapse" data-open={open ? "" : "false"}>
        <div inert={!open}>
          {details.mounted && (
            <div className="mt-2 space-y-3 pl-[26px]">
              <RunDetails run={run} steps={steps} />
            </div>
          )}
        </div>
      </div>

      <div className="mt-2 pl-[26px]">
        <RunActionsRow project={project} run={run} />
      </div>
    </article>
  );
}

/** A run's steps, what it was asked and what it said at the end, fetched and followed while its tab shows. */
function useRunJournal(project: string, runId: string, active: boolean): { steps: Step[] | undefined; prompt: string | null; said: string | null } {
  const steps = useRuns((s) => s.steps[runId]);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setPrompt(null);
    void useRuns
      .getState()
      .follow(project, runId)
      .then((r) => live && setPrompt(r?.prompt.trim() || null));
    return () => {
      live = false;
      useRuns.getState().unfollow(runId);
    };
  }, [project, runId]);
  // Its last word is there once it stops.
  useEffect(() => {
    setSaid(null);
    if (active) return;
    let live = true;
    void agentsApi.get(project, runId).then(
      (r) => live && setSaid(r.finalMessage?.trim() || null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [project, runId, active]);
  return { steps, prompt, said };
}

/** A run in its own editor tab. */
export function RunView({ project, runId }: { project: string; runId: string }) {
  const run = useRuns((s) => s.runs[runId]);
  const loading = useRuns((s) => s.loading || s.project !== project);
  // The request that opened this tab has been met.
  const seq = useRunFocus((s) => (s.runId === runId ? s.seq : 0));
  useEffect(() => {
    if (seq) useRunFocus.getState().clear();
  }, [seq]);
  if (!run)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
        {loading ? <p>Loading this task…</p> : <p>This task is no longer here.</p>}
      </div>
    );
  return <RunPage project={project} run={run} />;
}

/** The latest news about the run in this tab, for its live region. */
function useRunNews(run: RunSummary): string {
  const memory = useRef<RunNewsMemory>({ phases: {} });
  const [text, setText] = useState("");
  useEffect(() => {
    // A different run in the same tab starts fresh.
    if (memory.current.status !== undefined && !(run.id in memory.current.phases)) memory.current = { phases: {} };
    const { lines, memory: next } = runNews(memory.current, run);
    memory.current = next;
    if (lines.length) setText(lines.join(". "));
  }, [run]);
  return text;
}

function RunPage({ project, run }: { project: string; run: RunSummary }) {
  const active = isActive(run.status);
  const now = useNow(active);
  const { steps, prompt, said } = useRunJournal(project, run.id, active);
  const news = useRunNews(run);
  const progress = runProgress(run);
  const stream = useRuns((s) => runStream(s.streams, run.id));
  const title = run.title || kindLabel(run.kind);
  const idle = idleText(run);
  const doesNow = active && (progress.activity || stream || idle);
  const result = !!run.error || run.needsAttention || Object.values(progress.counts).some((n) => n > 0);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {/* Visually hidden; phase changes and the finish only, never streamed text. */}
      <div aria-live="polite" aria-atomic="true" role="status" className="sr-only">
        {news}
      </div>
      <article aria-label={title} className="flex max-w-[860px] flex-col gap-5 px-7 py-5">
        <header>
          <h2 className="text-2xl font-semibold break-words text-strong">{title}</h2>
          <p className="mt-1 text-muted">{runSentence(run, now)}</p>
          <p className="text-muted">{metaLine(run)}</p>
          <div className="mt-3">
            <RunActionsRow project={project} run={run} />
          </div>
        </header>
        {run.status === "running" && <SayBox run={run} />}
        {doesNow && (
          <RunSection title="Now">
            <div className="flex items-start gap-2">
              <RunStateIcon status={run.status} className="mt-px shrink-0" />
              <div className="min-w-0 flex-1">
                <LiveLine activity={progress.activity} stream={stream} idle={idle} />
              </div>
            </div>
          </RunSection>
        )}
        {result && (
          <RunSection title={active ? "So far" : "Result"}>
            <ResultSummary run={run} />
          </RunSection>
        )}
        {/* One that stopped early says why under Result. */}
        {said && !run.error && (
          <RunSection title="What it says it did">
            <p className="max-w-[75ch] whitespace-pre-wrap break-words select-text">{said}</p>
          </RunSection>
        )}
        {progress.phases.length > 0 && (
          <RunSection title="Progress">
            <PhaseList phases={progress.phases} active={active} />
          </RunSection>
        )}
        <RunDetails run={run} steps={steps} />
        {prompt && (
          <RunSection title="What you asked for">
            <p className="whitespace-pre-wrap break-words select-text">{prompt}</p>
          </RunSection>
        )}
      </article>
    </div>
  );
}
