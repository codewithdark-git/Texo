// The paper the page shows: the project's paper runs, the one in front, and
// its full record (the saved state, the report), kept fresh while it works.

import { useEffect, useMemo, useRef, useState } from "react";
import { agentsApi, isActive, type AgentRun, type RunSummary, type Step } from "../../lib/agentsApi";
import { useRuns } from "../agents/runsStore";
import { useProjectTasks } from "../../workspace/views/taskList";
import { paperState } from "./paperLogic";
import { usePaper } from "./paperStore";
import type { PaperState } from "./paperTypes";

export interface PaperRun {
  /** The project's papers, newest first. */
  papers: RunSummary[];
  run: RunSummary | null;
  full: AgentRun | null;
  state: PaperState | null;
  steps: Step[];
  loading: boolean;
}

/** A change in any of these means there is something new in the record. */
const stamp = (r: RunSummary | null) =>
  r ? [r.id, r.status, r.hasReport, r.pendingFiles, r.progress?.phases.map((p) => p.status).join(), r.progress?.plan.map((p) => p.status).join(), JSON.stringify((r.awaiting as { type?: string } | null)?.type ?? null)].join("|") : "";

export function usePaperRun(project: string): PaperRun {
  const papers = useProjectTasks(project).filter((r) => r.kind === "paper");
  const loading = useRuns((s) => s.loading || s.project !== project);
  const shown = usePaper((s) => s.shown);
  const run = shown === "new" ? null : (papers.find((r) => r.id === shown) ?? papers[0] ?? null);
  const runId = run?.id ?? null;
  const [full, setFull] = useState<AgentRun | null>(null);
  const steps = useRuns((s) => (runId ? s.steps[runId] : undefined));

  useEffect(() => {
    if (!runId) return;
    void useRuns.getState().follow(project, runId);
    return () => useRuns.getState().unfollow(runId);
  }, [project, runId]);

  const now = stamp(run);
  const asked = useRef(0);
  useEffect(() => {
    if (!runId) return setFull(null);
    const n = ++asked.current;
    let live = true;
    const read = () =>
      void agentsApi.get(project, runId).then(
        (r) => live && n === asked.current && setFull(r),
        () => {},
      );
    read();
    // Facts come in one by one while the files are read.
    const t = run && isActive(run.status) && run.status !== "awaiting_input" ? setInterval(read, 5000) : undefined;
    return () => {
      live = false;
      clearInterval(t);
    };
    // `now` says when the run moved on; the summary itself changes with every step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, runId, now]);

  const current = full && full.id === runId ? full : null;
  const state = useMemo(() => paperState(current), [current]);
  return { papers, run, full: current, state, steps: steps ?? [], loading };
}
