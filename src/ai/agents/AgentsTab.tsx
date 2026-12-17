// The Agents editor tab: a "New task" menu and the open project's tasks, the
// ones waiting on you first, in Summary or Detailed density. A task's title
// opens it in its own tab. The dialogs (new task, review setup, plan approval,
// changeset review, report, delete) live in AgentDialogs, which the workspace
// keeps mounted, so run tabs, the side bar and the chat can open them too.

import { useEffect } from "react";
import { ChevronDown, Plus } from "../../components/icons";
import { agentsApi } from "../../lib/agentsApi";
import { Button, ConfirmDialog } from "../../components/Dialog";
import { Menu } from "../../components/Menu";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { toast } from "../../ui";
import { useAccess } from "../aiAccess";
import { useAiPanel, type Density } from "../panel/aiPanelStore";
import { errorText } from "./actions";
import { ChangesetDialog } from "./ChangesetDialog";
import { ContinueDialog } from "./ContinueDialog";
import { openAgentDialog, useAgentDialog } from "./dialogStore";
import { useRunFocus } from "./focusStore";
import { AccessNote, RunAnnouncer, useNewTaskItems, usePhaseAnnouncer, useProfiles } from "./newTask";
import { NewTaskDialog } from "./NewTaskDialog";
import { PlanDialog } from "./PlanDialog";
import { ReportDialog } from "./ReportDialog";
import { ReviewSetupDialog } from "../review/ReviewSetupDialog";
import { attentionFirst } from "./progress/progressModel";
import { RunCard } from "./RunCard";
import { listenRunEvents, runsForProject, useRuns } from "./runsStore";

export interface AgentsTabProps {
  /** The open project's folder (runs are filtered by it). */
  project: string;
}

export { openAgentDialog, type AgentDialog } from "./dialogStore";

const DENSITIES: { value: Density; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "detailed", label: "Detailed" },
];

export function AgentsTab({ project }: AgentsTabProps) {
  const runs = useRuns((s) => s.runs);
  const loading = useRuns((s) => s.loading);
  const error = useRuns((s) => s.error);
  const items = useNewTaskItems(project);
  const [access, recheck] = useAccess();
  const density = useAiPanel((s) => s.density);
  const focusId = useRunFocus((s) => s.runId);
  const focusSeq = useRunFocus((s) => s.seq);

  useEffect(() => listenRunEvents(), []);
  useEffect(() => {
    void useRuns.getState().load(project);
  }, [project]);

  const list = attentionFirst(runsForProject(runs, project));
  const announcement = usePhaseAnnouncer(list);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3 pl-5">
        <Menu
          align="left"
          items={items}
          trigger={({ toggle, open }) => (
            <Button
              variant="primary"
              onClick={toggle}
              aria-expanded={open}
              aria-haspopup="menu"
              disabled={access.state !== "ready" && access.state !== "loading"}
              title={access.state !== "ready" && access.state !== "loading" ? "See the note below first." : undefined}
            >
              <Plus size={14} /> New task <ChevronDown size={14} />
            </Button>
          )}
        />
        <span className="ml-auto text-xs text-muted">{list.length ? `${list.length} task${list.length === 1 ? "" : "s"}` : ""}</span>
        {list.length > 0 && (
          <SegmentedControl label="Detail" options={DENSITIES} value={density} onChange={(d) => useAiPanel.getState().setDensity(d)} />
        )}
      </div>
      <RunAnnouncer text={announcement} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-[860px]">
          <AccessNote access={access} onAccepted={recheck} className="border-b border-border px-5 py-3" />
          {error && <p role="alert" className="px-5 py-2 text-danger">{error}</p>}
          {list.map((r) => (
            <RunCard key={r.id} project={project} run={r} density={density} focusSeq={focusId === r.id ? focusSeq : 0} />
          ))}
          {list.length === 0 && !loading && (
            <p className="max-w-[60ch] px-5 py-4 text-muted">
              Background tasks work on a private copy of your project, and you review every change before it's written. Start one with New task, or type / in the chat.
            </p>
          )}
        </div>
      </div>

    </div>
  );
}

/**
 * The agent dialogs, at most one at a time (useAgentDialog). Mounted by the
 * workspace for as long as the project is open, so a dialog opened from a
 * run tab, the menus or the chat box shows wherever you are.
 */
export function AgentDialogs({ project }: AgentsTabProps) {
  const dialog = useAgentDialog((s) => s.dialog);
  const profiles = useProfiles(project);
  useEffect(() => {
    useAgentDialog.getState().open(null);
  }, [project]);
  return (
    <>
      {dialog?.type === "new" && (
        <NewTaskDialog
          project={project}
          kind={dialog.kind}
          profile={dialog.profile ?? null}
          profiles={profiles}
          initialPrompt={dialog.prompt}
          initialAttachments={dialog.attachments}
          initialModel={dialog.model}
          context={dialog.context}
          onStarted={(id) => started(id, dialog.onStarted)}
          onClose={close}
        />
      )}
      {dialog?.type === "review" && (
        <ReviewSetupDialog
          project={project}
          initialProfileId={dialog.profile?.id ?? null}
          initialFocus={dialog.prompt}
          initialModel={dialog.model}
          context={dialog.context}
          onStarted={(run) => {
            useRuns.getState().noteRun(run);
            started(run.id, dialog.onStarted);
          }}
          onClose={close}
        />
      )}
      {dialog?.type === "changes" && <ChangesetDialog project={project} runId={dialog.runId} onClose={close} />}
      {dialog?.type === "plan" && <PlanDialog project={project} runId={dialog.runId} onClose={close} />}
      {dialog?.type === "report" && <ReportDialog project={project} runId={dialog.runId} onClose={close} />}
      {dialog?.type === "continue" && <ContinueDialog project={project} run={dialog.run} onClose={close} />}
      {dialog?.type === "delete" && (
        <ConfirmDialog
          title="Delete this task?"
          danger
          confirmLabel="Delete"
          message={
            <>
              “{dialog.run.title || "This task"}” and its step list will be removed.
              {dialog.run.pendingFiles > 0 && " Its changes that you haven't applied will be lost."} Changes you already applied stay in the
              project and in History.
            </>
          }
          onClose={close}
          onConfirm={() => {
            const id = dialog.run.id;
            close();
            agentsApi.delete(project, id).then(
              () => useRuns.getState().forget(id),
              (e) => toast(errorText(e), "error"),
            );
          }}
        />
      )}
    </>
  );
}

/** Stable, so dialogs that depend on onClose don't re-run their effects on every run update (FE-5). */
const close = () => openAgentDialog(null);

/** A start dialog started a run: bring it into view and tell whoever opened the dialog. */
function started(runId: string, then?: (runId: string) => void) {
  useRunFocus.getState().focus(runId);
  then?.(runId);
}

