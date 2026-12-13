//! Windows notifications for background tasks: one when a task finishes, fails
//! or waits for the user, and only while Texo's window isn't in front.
//!
//! The window asks for one with [`task_notify`]; the words are put together
//! here from the task's title and how it stands, so nothing from the paper or
//! the model can get into a notification. The webview itself has no
//! notification permission. A click brings the window forward and sends
//! `task-notification-clicked`, so the window can open that task.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::error::{AppError, AppResult};

pub const CLICKED_EVENT: &str = "task-notification-clicked";

/// How a task stands, as far as a notification says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    Finished,
    Review,
    NeedsYou,
    Failed,
}

impl TaskState {
    fn text(self) -> &'static str {
        match self {
            TaskState::Finished => "Finished.",
            TaskState::Review => "Finished. Its changes are ready to review.",
            TaskState::NeedsYou => "Waiting for your answer.",
            TaskState::Failed => "Didn't finish.",
        }
    }
}

/// Which task a click is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Clicked {
    run_id: String,
    project: String,
}

/// The title and the text of a notification.
fn words(title: &str, state: TaskState) -> (String, &'static str) {
    let title = crate::agents::types::one_line(title, 80);
    (if title.is_empty() { "Background task".into() } else { title }, state.text())
}

/// Shows a notification, unless the window is in front. False when none was
/// shown, so the window can say it itself.
#[tauri::command]
pub async fn task_notify(app: AppHandle, run_id: String, project: String, title: String, state: TaskState) -> AppResult<bool> {
    let in_front = app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
    if in_front {
        return Ok(false);
    }
    let (title, body) = words(&title, state);
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .extra("runId", run_id)
        .extra("project", project)
        .show()
        .map_err(|e| AppError::msg(e.to_string()))?;
    Ok(true)
}

/// Follows clicks (call once in `setup`). Windows reports one while the
/// notification is on screen, not after it has moved to the Action Center.
pub fn follow_clicks(app: &AppHandle) {
    let handle = app.clone();
    let followed = app.notification().on_action(move |action| {
        let extra = |key: &str| {
            let n = action.notification()?;
            Some(n.extra().get(key)?.as_str()?.to_string())
        };
        if let Some(w) = handle.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        if let (Some(run_id), Some(project)) = (extra("runId"), extra("project")) {
            let _ = handle.emit(CLICKED_EVENT, Clicked { run_id, project });
        }
    });
    if let Err(e) = followed {
        eprintln!("texo: clicks on notifications won't be followed: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_the_title_and_the_state_and_nothing_else() {
        assert_eq!(words("Fix compile errors", TaskState::Failed), ("Fix compile errors".into(), "Didn't finish."));
        assert_eq!(words("  Shorten it\nand more  ", TaskState::NeedsYou).0, "Shorten it");
        assert_eq!(words(" ", TaskState::Finished), ("Background task".into(), "Finished."));
        assert!(words(&"x".repeat(500), TaskState::Review).0.chars().count() <= 81);
    }

    #[test]
    fn reads_the_states_the_window_sends() {
        for (json, state) in [
            ("\"finished\"", TaskState::Finished),
            ("\"review\"", TaskState::Review),
            ("\"needsYou\"", TaskState::NeedsYou),
            ("\"failed\"", TaskState::Failed),
        ] {
            assert_eq!(serde_json::from_str::<TaskState>(json).unwrap(), state);
        }
        // Free text is refused, so a notification can't carry any.
        assert!(serde_json::from_str::<TaskState>("\"The model said hello\"").is_err());
    }

    #[test]
    fn the_webview_may_not_send_notifications_itself() {
        let capabilities = include_str!("../capabilities/default.json");
        assert!(!capabilities.contains("notification"));
    }
}
