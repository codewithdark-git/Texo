// The question closeGuard.ts has, if any: files that couldn't be saved, or
// tasks still at work.
import { Button, Modal } from "../components/Dialog";
import { Loader2 } from "../components/icons";
import type { RunSummary } from "../lib/agentsApi";
import { useApp } from "../store";
import { baseName } from "../workspace/paths";
import { useClosing, type CloseScope, type CloseView } from "./closeGuard";

const MAX_LISTED = 6;

const CLOSES: Record<CloseScope, string> = { app: "Texo", project: "the project", tab: "its tab" };

const STATE: Partial<Record<RunSummary["status"], string>> = { queued: "Queued", running: "Working", awaiting_input: "Waiting for you" };

function projectName(path: string): string {
  return useApp.getState().projects.find((p) => p.path === path)?.name ?? baseName(path.replace(/\\/g, "/").replace(/\/+$/, ""));
}

function List<T>({ items, children }: { items: T[]; children: (item: T) => { key: string; name: string; note: string } }) {
  return (
    <ul className="mt-2 border-t border-border">
      {items.slice(0, MAX_LISTED).map((item) => {
        const { key, name, note } = children(item);
        return (
          <li key={key} className="border-b border-border py-[3px]">
            <div className="truncate text-strong" title={name}>
              {name}
            </div>
            <div className="text-xs text-muted">{note}</div>
          </li>
        );
      })}
      {items.length > MAX_LISTED && <li className="py-[3px] text-xs text-muted">and {items.length - MAX_LISTED} more</li>}
    </ul>
  );
}

export function CloseQuestion({ view }: { view: CloseView }) {
  const choose = useClosing((s) => s.choose);
  if (view.kind === "busy") {
    return (
      <Modal title="Closing" onClose={() => {}}>
        {/* Holds the keyboard until the next question, or the end. */}
        <p tabIndex={-1} ref={(el) => el?.focus()} role="status" style={{ outline: "none" }} className="flex items-center gap-2 text-[13px]">
          <Loader2 size={16} className="animate-spin text-muted" /> {view.text}
        </p>
      </Modal>
    );
  }
  const stay = (
    <Button autoFocus variant="primary" onClick={() => choose("stay")}>
      Keep working
    </Button>
  );
  if (view.kind === "unsaved") {
    const one = view.files.length === 1;
    return (
      <Modal title={one ? "A file couldn't be saved" : `${view.files.length} files couldn't be saved`} onClose={() => choose("stay")}>
        <div className="text-[13px] leading-[1.45]">
          <p>If you close {CLOSES[view.scope]} now, your last changes to {one ? "it" : "them"} are lost.</p>
          <List items={view.files}>{(f) => ({ key: f.path, name: f.path, note: f.reason })}</List>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="danger" onClick={() => choose("discard")}>
            Close without saving
          </Button>
          <Button onClick={() => choose("retry")}>Try again</Button>
          {stay}
        </div>
      </Modal>
    );
  }
  const { scope, tasks } = view;
  const one = tasks.length === 1;
  const [they, them, have] = one ? ["it", "it", "has"] : ["they", "them", "have"];
  const after = `${they} can't continue later. Changes ${they} ${have} made so far are kept for you to review.`;
  return (
    <Modal title={`${scope === "app" ? "Close Texo" : "Close this project"} while ${one ? "a task is" : `${tasks.length} tasks are`} running?`} onClose={() => choose("stay")}>
      <div className="text-[13px] leading-[1.45]">
        {scope === "app" ? (
          <p>
            Tasks run only while Texo is open. If you close it, {they} {one ? "stops" : "stop"}, and {after}
          </p>
        ) : (
          <p>
            Closing the project doesn't stop {them}: tasks go on while Texo is open. If you stop {them}, {after}
          </p>
        )}
        <List items={tasks}>
          {(t) => ({
            key: t.id,
            name: t.title.trim() || "Background task",
            note: [STATE[t.status] ?? "Working", ...(scope === "app" ? [projectName(t.project)] : [])].join(", "),
          })}
        </List>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {scope === "project" && <Button onClick={() => choose("letRun")}>Close project</Button>}
        <Button onClick={() => choose("stop")}>Stop {one ? "task" : "tasks"} and close</Button>
        {stay}
      </div>
    </Modal>
  );
}

export function CloseDialog() {
  const view = useClosing((s) => s.view);
  return view && <CloseQuestion key={view.kind} view={view} />;
}
