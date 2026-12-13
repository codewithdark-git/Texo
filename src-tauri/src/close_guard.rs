//! Keeps the window closable. The window asks before it closes (unsaved work,
//! tasks at work), so Tauri leaves closing to the page. If the page doesn't
//! answer, because it hangs or can't reach this side, pressing close again
//! after [`PATIENCE`] closes the window anyway.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, State, Window};

pub const PATIENCE: Duration = Duration::from_secs(8);

#[derive(Default)]
pub struct CloseGuard(Mutex<Option<Instant>>);

impl CloseGuard {
    /// The user asked to close at `now`. True when an earlier request has
    /// waited for an answer longer than [`PATIENCE`].
    fn asked(&self, now: Instant) -> bool {
        let mut since = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let first = *since.get_or_insert(now);
        now.saturating_duration_since(first) > PATIENCE
    }

    fn answered(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

/// Call for every close request of a window.
pub fn on_close_requested(window: &Window) {
    if window.state::<CloseGuard>().asked(Instant::now()) {
        // Not from inside the event itself.
        let window = window.clone();
        std::thread::spawn(move || window.destroy());
    }
}

/// The page has the close request in hand.
#[tauri::command]
pub async fn close_seen(guard: State<'_, CloseGuard>) -> Result<(), ()> {
    guard.answered();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_that_never_answers_can_still_be_closed() {
        let g = CloseGuard::default();
        let t = Instant::now();
        assert!(!g.asked(t));
        // An impatient second click isn't enough.
        assert!(!g.asked(t + Duration::from_secs(2)));
        assert!(g.asked(t + PATIENCE + Duration::from_secs(1)));
    }

    #[test]
    fn a_page_that_answers_is_never_closed_from_here() {
        let g = CloseGuard::default();
        let t = Instant::now();
        for minutes in 0..3 {
            assert!(!g.asked(t + Duration::from_secs(60 * minutes)));
            g.answered();
        }
    }
}
