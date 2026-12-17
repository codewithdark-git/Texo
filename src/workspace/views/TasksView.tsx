// Background tasks: the ones waiting on you first, then the ones at work,
// then the finished ones. A row opens the task's own tab; its right-click
// menu has the same actions as that page.
import { useCallback, useState, type MouseEvent } from "react";
import { Glyph } from "../../components/icons";
import { ContextMenu, Menu, type MenuItem } from "../../components/Menu";
import { Input } from "../../components/ui/Input";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { useAccess } from "../../ai/aiAccess";
import { retryRun } from "../../ai/agents/actions";
import { openAgentDialog } from "../../ai/agents/dialogStore";
import { AccessNote, RunAnnouncer, useNewTaskItems, usePhaseAnnouncer } from "../../ai/agents/newTask";
import { realFraction } from "../../ai/agents/progress/progressModel";
import { hasPlan } from "../../ai/agents/progress/ResultSummary";
import { RunStateIcon, stopRun, useNow } from "../../ai/agents/RunCard";
import { canContinue, canRetry, elapsedSecs, kindLabel, runStream, useRuns } from "../../ai/agents/runsStore";
import { openPaperRun } from "../../ai/paper/openPaper";
import { openRunTab } from "../../ai/panel/aiPanelStore";
import { isActive, type RunSummary } from "../../lib/agentsApi";
import { matchesText } from "../../lib/fuzzy";
import { formatRelative } from "../../lib/projects";
import { useUi } from "../../ui";
import { shortElapsed, taskLine, taskSections, useProjectTasks } from "./taskList";
import { IconButton, noteClass, SectionHeader, ViewHeader } from "./ViewHeader";

export { useTaskCounts } from "./taskList";

const taskTitle = (run: RunSummary) => run.title.trim() || kindLabel(run.kind);

/** One task: its state, title, time, what it does now, and a thin bar when it can say how far it is. */
export function TaskRow({ run, stream, onMenu }: { run: RunSummary; stream?: string; onMenu?: (e: MouseEvent, run: RunSummary) => void }) {
  const working = isActive(run.status) && run.status !== "awaiting_input";
  const now = useNow(working);
  const fraction = working ? realFraction(run) : null;
  const line = taskLine(run, stream);
  const title = taskTitle(run);
  const time = working || !run.finishedAt ? shortElapsed(elapsedSecs(run, now)) : formatRelative(new Date(run.finishedAt * 1000).toISOString());
  return (
    <li>
      <button
        type="button"
        onClick={() => openRunTab(run.id)}
        onContextMenu={onMenu && ((e) => onMenu(e, run))}
        title={`${title}\n${line}`}
        className="block w-full py-1.5 pr-3 pl-5 text-left hover:bg-surface-2"
      >
        <span className="flex items-center gap-2">
          <RunStateIcon status={run.status} />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <span className="shrink-0 text-xs text-muted tabular-nums">{time}</span>
        </span>
        <span className="block truncate pl-6 text-xs text-muted">{line}</span>
        {fraction !== null && (
          <span className="mt-1.5 block pl-6">
            <ProgressBar value={fraction} label={`${title}: progress`} />
          </span>
        )}
      </button>
    </li>
  );
}

/** The right-click menu of a task: what its page offers, for the state it is in. */
export function taskMenu(project: string, run: RunSummary): (MenuItem | "divider")[] {
  const items: (MenuItem | "divider")[] = [{ label: "Open", icon: <Glyph name="go-to-file" />, onSelect: () => openRunTab(run.id) }];
  const add = (label: string, icon: Parameters<typeof Glyph>[0]["name"], onSelect: () => void) => items.push({ label, icon: <Glyph name={icon} />, onSelect });
  if (hasPlan(run)) add("Review the plan", "checklist", () => openAgentDialog({ type: "plan", runId: run.id }));
  if (run.kind === "paper") add("Open the paper page", "edit", () => openPaperRun(project, run.id));
  if (!isActive(run.status) && (run.pendingFiles > 0 || run.conflictFiles > 0)) add("Review changes", "diff", () => openAgentDialog({ type: "changes", runId: run.id }));
  if (run.hasReport) add("Open report", "file-text", () => openAgentDialog({ type: "report", runId: run.id }));
  if (isActive(run.status)) add("Stop", "debug-stop", () => void stopRun(run.id));
  if (canContinue(run)) add("Continue", "play", () => openAgentDialog({ type: "continue", run }));
  if (canRetry(run)) add("Retry", "debug-restart", () => void retryRun(project, run.id));
  items.push("divider", { label: "Delete", icon: <Glyph name="trash" />, danger: true, onSelect: () => openAgentDialog({ type: "delete", run }) });
  return items;
}

/** The tasks whose title, kind or agent has the typed words. */
export const findTasks = (list: RunSummary[], query: string) => list.filter((r) => matchesText(query, [r.title, kindLabel(r.kind), r.profileName]));

const SECTIONS = [
  ["needsYou", "Needs you"],
  ["running", "Running"],
  ["finished", "Finished"],
] as const;

export function TasksView({ project }: { project: string }) {
  const list = useProjectTasks(project);
  const streams = useRuns((s) => s.streams);
  const loading = useRuns((s) => s.loading);
  const error = useRuns((s) => s.error);
  const [access, recheck] = useAccess();
  const newTask = useNewTaskItems(project);
  const announcement = usePhaseAnnouncer(list);
  const [closed, setClosed] = useState<Partial<Record<(typeof SECTIONS)[number][0], boolean>>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [query, setQuery] = useState("");
  const found = findTasks(list, query);
  const sections = taskSections(found);
  const blocked = access.state !== "ready" && access.state !== "loading";
  const menuRun = menu && list.find((r) => r.id === menu.id);

  const onMenu = (e: MouseEvent, run: RunSummary) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, id: run.id });
  };

  return (
    <section aria-label="Background tasks" className="flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Background tasks"
        actions={
          <>
            <Menu
              items={newTask}
              trigger={({ open, toggle }) => (
                <IconButton label={blocked ? "New task (see the note below first)" : "New task"} icon="add" aria-haspopup="menu" aria-expanded={open} disabled={blocked} onClick={toggle} />
              )}
            />
            <Menu
              items={[
                { label: "Manage agents…", icon: <Glyph name="settings-gear" />, onSelect: () => useUi.getState().openSettings("agents") },
                { label: "Refresh", icon: <Glyph name="refresh" />, onSelect: () => void useRuns.getState().load(project) },
              ]}
              trigger={({ open, toggle }) => <IconButton label="More task actions" icon="ellipsis" aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
            />
          </>
        }
      />
      {list.length > 0 && (
        <div className="shrink-0 pr-2 pb-1.5 pl-5">
          <Input
            type="search"
            value={query}
            aria-label="Search background tasks"
            placeholder="Search tasks"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
        </div>
      )}
      <RunAnnouncer text={announcement} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        <AccessNote access={access} onAccepted={recheck} className="px-5 pt-1 pb-3" />
        {error && (
          <p role="alert" className="px-5 py-1.5 text-danger">
            {error}
          </p>
        )}
        {list.length === 0 && !error && (
          <p className={noteClass}>
            {loading ? "Loading tasks…" : "Nothing has run here yet. A task works on a private copy of your project, and you review every change before it's written."}
          </p>
        )}
        {list.length > 0 && found.length === 0 && <p className={noteClass}>No task matches “{query.trim()}”.</p>}
        {SECTIONS.map(([id, title]) => {
          const rows = sections[id];
          if (rows.length === 0) return null;
          // A search shows what it found, also in a section that is folded up.
          const open = !closed[id] || !!query.trim();
          return (
            <section key={id} aria-label={title}>
              <SectionHeader title={title} count={rows.length} open={open} onToggle={() => setClosed((c) => ({ ...c, [id]: open }))} />
              {open && (
                <ul>
                  {rows.map((r) => (
                    <TaskRow key={r.id} run={r} stream={runStream(streams, r.id)} onMenu={onMenu} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {menu && menuRun && <ContextMenu x={menu.x} y={menu.y} items={taskMenu(project, menuRun)} onClose={closeMenu} />}
    </section>
  );
}
