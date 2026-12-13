// What closing Texo and the notifications about background tasks ask of the
// backend (src-tauri/src/agents/commands.rs, notify.rs, close_guard.rs), and
// the checked write behind "Replace in all files".
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { RunSummary } from "./agentsApi";

/** How a task stands, as a notification says it. */
export type TaskState = "finished" | "review" | "needsYou" | "failed";

/** Which task a clicked notification was about. */
export interface TaskClicked {
  runId: string;
  project: string;
}

export const taskApi = {
  /** Every project's tasks that are queued, working or waiting for you now. */
  active: () => invoke<RunSummary[]>("agent_active"),
  /** Stops the tasks of one project, or of all; resolves once they have saved what they did (5 s at most). */
  stopAll: (project: string | null) => invoke<number>("agent_stop_all", { project }),
  /** Shows a Windows notification, unless the window is in front (then false). */
  notify: (run: Pick<RunSummary, "id" | "project" | "title">, state: TaskState) =>
    invoke<boolean>("task_notify", { runId: run.id, project: run.project, title: run.title, state }),
  onNotificationClicked: (cb: (task: TaskClicked) => void): Promise<UnlistenFn> =>
    listen<TaskClicked>("task-notification-clicked", (e) => cb(e.payload)),
  /** Says the window has a close request in hand (see close_guard.rs). */
  closeSeen: () => invoke<void>("close_seen"),
};

/** How a checked write went: "changed" and "notText" left the file alone. */
export type ReplacedFile = "written" | "changed" | "notText";

/** Writes a file only if it still holds `expected`. */
export const replaceFile = (path: string, file: string, expected: string, content: string) =>
  invoke<ReplacedFile>("replace_file", { path, file, expected, content });
