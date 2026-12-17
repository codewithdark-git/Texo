// The parts of the tabs that aren't files (Chat, Agents, Papers, Settings, the
// run and skill tabs): what each shows in the tab strip (icon, name, badge), the content
// that takes the editor area while one is in front, and the hook that keeps the tabs in step with the project
// (restore on open, a file shown puts the file in front, a deleted run's tab
// closes).

import { useEffect } from "react";
import { BookOpen, Glyph, ListTodo, MessagesSquare, Settings } from "../../components/icons";
import { isActive, type RunSummary } from "../../lib/agentsApi";
import { ProgressRing } from "../../components/ui/ProgressRing";
import { StatusDot } from "../../components/ui/StatusDot";
import { LibraryPanel } from "../../library/LibraryPanel";
import { SettingsPage } from "../../settings/SettingsPage";
import { SkillPage } from "../../skills/SkillPage";
import { titleFromName } from "../../skills/skillsLogic";
import { onOpenFile, useWorkspace } from "../../workspace/store";
import { AgentsTab } from "../agents/AgentsTab";
import { health, runFraction } from "../agents/progress/progressModel";
import { RunView } from "../agents/RunCard";
import { kindLabel, useRuns } from "../agents/runsStore";
import { ChatTab } from "../chat/ChatTab";
import { useChat } from "../chat/chatStore";
import { PaperPage } from "../paper/PaperPage";
import { useAiPanel } from "../panel/aiPanelStore";
import { runIdOf, runsListed, runTabKeeper, showFileInFront, skillOf, useAiTabs, type AiTabId } from "./aiTabsStore";

/** The tab's DOM id (the strip's `role=tab`), so its panel can point at it. */
export const aiTabDomId = (id: AiTabId) => `editor-tab-ai-${id.replace(/[^\w-]/g, "_")}`;
export const AI_TAB_PANEL_ID = "editor-ai-panel";

/** A tab's name, or the run's title. */
export function aiTabLabel(id: AiTabId, run?: Pick<RunSummary, "title" | "kind">): string {
  if (id === "chat") return "Chat";
  if (id === "agents") return "Background tasks";
  if (id === "paper") return "Write a paper";
  if (id === "papers") return "Papers";
  if (id === "settings") return "Settings";
  const skill = skillOf(id);
  if (skill) return titleFromName(skill);
  return run ? run.title.trim() || kindLabel(run.kind) : "Task";
}

/** A run tab's icon: a ring while it works, else a dot for how it stands. */
function RunTabIcon({ run }: { run: RunSummary | undefined }) {
  if (!run) return <ListTodo size={16} className="shrink-0 text-muted" />;
  if (isActive(run.status) && run.status !== "awaiting_input") {
    const f = runFraction(run);
    return <ProgressRing size={14} stroke={2} value={f ?? undefined} tone={run.status === "queued" ? "text-muted" : "text-accent"} className="shrink-0" />;
  }
  const h = health(run);
  return (
    <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
      <StatusDot tone={h.tone} />
    </span>
  );
}

/** The icon, name and badge of such a tab in the strip. */
export function AiTabLabel({ id }: { id: AiTabId }) {
  const runId = runIdOf(id);
  const run = useRuns((s) => (runId ? s.runs[runId] : undefined));
  const badge = useAiPanel((s) => (id === "agents" ? s.badge : 0));
  const answering = useChat((s) => id === "chat" && !!s.current && !!s.pending[s.current.id]);
  const label = aiTabLabel(id, run);
  return (
    <>
      {id === "chat" ? (
        <MessagesSquare size={16} className="shrink-0 text-muted" />
      ) : id === "agents" ? (
        <ListTodo size={16} className="shrink-0 text-muted" />
      ) : id === "paper" ? (
        <Glyph name="edit" size={16} className="shrink-0 text-muted" />
      ) : id === "papers" ? (
        <BookOpen size={16} className="shrink-0 text-muted" />
      ) : id === "settings" ? (
        <Settings size={16} className="shrink-0 text-muted" />
      ) : skillOf(id) ? (
        <Glyph name="extensions" className="shrink-0 text-muted" />
      ) : (
        <RunTabIcon run={run} />
      )}
      <span className="truncate">{label}</span>
      {answering && <StatusDot tone="accent" pulse label="Answering" />}
      {badge > 0 && (
        <span className="rounded-full bg-accent px-1.5 text-[10px] leading-4 font-semibold text-accent-ink" aria-label={`${badge} finished`}>
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </>
  );
}

/** The editor area while one of these tabs is in front. */
export function AiTabView({ project, tab }: { project: string; tab: AiTabId }) {
  const runId = runIdOf(tab);
  const skill = skillOf(tab);
  return (
    <div
      key={tab}
      id={AI_TAB_PANEL_ID}
      role="tabpanel"
      aria-labelledby={aiTabDomId(tab)}
      className="texo-fade-in flex min-h-0 flex-1 flex-col bg-bg [animation-duration:var(--dur-1)]!"
    >
      {tab === "chat" ? (
        <ChatTab project={project} />
      ) : tab === "agents" ? (
        <AgentsTab project={project} />
      ) : tab === "paper" ? (
        <PaperPage project={project} />
      ) : tab === "papers" ? (
        <PapersTab project={project} />
      ) : tab === "settings" ? (
        <SettingsPage project={project} />
      ) : skill ? (
        <SkillPage project={project} name={skill} />
      ) : (
        runId && <RunView project={project} runId={runId} />
      )}
    </div>
  );
}

/**
 * The paper library in the editor area: the sidebar-sized panel in a centred
 * column like Chat and Agents, edged once the area is wide enough to leave
 * space either side.
 */
export function PapersTab({ project }: { project: string }) {
  return (
    <div className="@container/papers-tab flex min-h-0 flex-1 justify-center">
      <div className="flex min-h-0 w-full max-w-3xl flex-col @min-[52rem]/papers-tab:border-x @min-[52rem]/papers-tab:border-border">
        <LibraryPanel project={project} />
      </div>
    </div>
  );
}

/**
 * Closes an AI tab; when it was in front and no other AI tab takes its
 * place, the last file tab shows again.
 */
export function closeAiTab(id: AiTabId) {
  const ws = useWorkspace.getState();
  const next = useAiTabs.getState().close(id, ws.tabs);
  if (next.kind === "file" && next.path !== ws.active) void ws.openFile(next.path);
}

/**
 * Keeps the AI tabs in step with the open project: restores its saved tabs
 * once the files are back (`ready`), puts a file in front whenever one is
 * asked to show, and closes the tab of a run that was deleted.
 */
export function useAiTabsSync(projectKey: string, project: string, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    useAiTabs.getState().load(projectKey);
    // Tabs of runs deleted since last time close, if the runs are listed already.
    const runs = useRuns.getState();
    if (runsListed(runs, project)) useAiTabs.getState().pruneRuns((id) => !!runs.runs[id]);
    return () => useAiTabs.getState().reset();
  }, [projectKey, project, ready]);

  useEffect(() => onOpenFile(showFileInFront), []);

  useEffect(
    () =>
      useRuns.subscribe((next, prev) => {
        const keep = runTabKeeper(prev, next, project);
        if (keep) useAiTabs.getState().pruneRuns(keep);
      }),
    [project],
  );
}
