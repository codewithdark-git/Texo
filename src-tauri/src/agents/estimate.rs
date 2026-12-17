//! What a task will roughly take, before it starts: the size of the
//! document, the requests to the model and their tokens, and the time.
//! Earlier runs in the project sharpen it; there is never a price, because
//! Texo doesn't know what the provider charges.

use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::journal;
use super::kinds::polish::document_files;
use super::kinds::polish_text::{parts_of, prose_words};
use super::kinds::Limits;
use super::types::{AgentRun, RunOptions, RunStatus};

/// Runs looked at for how long things take here.
const PAST_RUNS: usize = 8;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    pub words: usize,
    pub sections: usize,
    /// Requests to the model, from … to.
    pub calls: [u32; 2],
    pub tokens: [u64; 2],
    /// `None` until a task has finished in this project.
    pub minutes: Option<[u32; 2]>,
    /// Earlier runs the numbers are based on.
    pub based_on: usize,
    /// When the task stops at the latest.
    pub max_steps: u32,
    pub max_minutes: u32,
}

/// The size of a document, for [`guess`].
struct Size {
    words: usize,
    sections: usize,
    tokens: u64,
}

fn size(root: &Path, file: Option<&str>) -> Size {
    let mut s = Size { words: 0, sections: 0, tokens: 0 };
    for f in document_files(root, file) {
        let Ok(bytes) = std::fs::read(root.join(&f)) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        for p in parts_of(&f, &text) {
            let words = prose_words(&p.text);
            s.words += words;
            s.sections += usize::from(words >= 25);
            // About 3.5 characters a token.
            s.tokens += p.text.len() as u64 * 2 / 7;
        }
    }
    s
}

fn finished(r: &AgentRun) -> bool {
    matches!(r.status, RunStatus::Done | RunStatus::AwaitingReview)
        && r.error.is_none()
        && r.usage.llm_calls > 0
        // One that was continued counts only its last part as its time.
        && r.steps.first().is_none_or(|s| s.at >= r.started_at)
}

fn guess(kind: &str, options: &RunOptions, limits: Limits, size: &Size, runs: &[AgentRun]) -> Estimate {
    let sections = size.sections.max(1) as u32;
    let reviewers = options.extra.as_ref().and_then(|e| e.pointer("/review/reviewers")).and_then(Value::as_u64).unwrap_or(3).clamp(1, 5) as u32;
    let same: Vec<&AgentRun> = runs.iter().filter(|r| r.kind == kind && finished(r)).take(PAST_RUNS).collect();
    let max_steps = options.max_steps.unwrap_or(limits.max_steps);
    let mut calls = match kind {
        "fixer" => [3, 16],
        "reviewer" => [reviewers * 5 + 2, reviewers * 15 + 3],
        "polish" => [sections + 1, sections * 2 + 1],
        "rebuttal" => [8, 24],
        // Facts, outline, papers to cite, eight or so sections, the last reading.
        "paper" => [25, 90],
        _ => [8, (sections * 4).max(24)],
    };
    // A polish run depends on the paper; the others are told best by the
    // ones before them.
    let based_on = if kind == "polish" { 0 } else { same.len() };
    if based_on >= 2 {
        let n = |f: fn(u32, u32) -> u32| same.iter().map(|r| r.usage.llm_calls).reduce(f).unwrap_or(1);
        calls = [n(u32::min), n(u32::max)];
    }
    if !matches!(kind, "reviewer" | "paper") {
        calls = calls.map(|c| c.clamp(1, max_steps.max(1)));
    }
    let used: u64 = same.iter().map(|r| r.usage.input_tokens + r.usage.output_tokens).sum();
    let asked: u64 = same.iter().map(|r| u64::from(r.usage.llm_calls)).sum();
    let tokens = if used > 0 && kind != "polish" {
        calls.map(|c| used / asked.max(1) * u64::from(c))
    } else if kind == "polish" {
        // The paper is read once, then every section goes out and comes back.
        let once = size.tokens * 2 + 1200 * u64::from(sections);
        [size.tokens + once, size.tokens + once * 2]
    } else {
        // The conversation so far goes along with every request.
        let each = 5000 + size.tokens.min(30_000) / 2;
        [each * u64::from(calls[0]) / 2, each * u64::from(calls[1])]
    };
    // Only kinds that never wait for the user tell how long a request takes.
    let timed: Vec<&AgentRun> = runs.iter().filter(|r| matches!(r.kind.as_str(), "task" | "fixer") && finished(r)).take(PAST_RUNS).collect();
    let secs: i64 = timed.iter().filter_map(|r| Some(r.finished_at? - r.started_at)).sum();
    let timed_calls: i64 = timed.iter().map(|r| i64::from(r.usage.llm_calls)).sum();
    // Reviewers work side by side.
    let side = if kind == "reviewer" { i64::from(reviewers) } else { 1 };
    let minutes = (timed_calls > 0 && secs > 0).then(|| calls.map(|c| ((i64::from(c) * secs / timed_calls / side + 59) / 60).max(1) as u32));
    let max_minutes = (options.timeout_secs.unwrap_or(limits.timeout.as_secs()) / 60).max(1) as u32;
    // A paper is written from the material, not from the document there is.
    let words = if kind == "paper" { 0 } else { size.words };
    Estimate { words, sections: size.sections, calls, tokens, minutes, based_on, max_steps, max_minutes }
}

/// The estimate for a task of `kind` in the project at `root`.
pub fn estimate(root: &Path, kind: &str, options: &RunOptions, limits: Limits) -> Estimate {
    let file = options.extra.as_ref().and_then(|e| e.get("file")).and_then(Value::as_str);
    // Reading them must not mark a working run as interrupted.
    let runs = journal::list(root, &|_| true);
    guess(kind, options, limits, &size(root, file), &runs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::types::RunUsage;

    fn run(kind: &str, calls: u32, secs: i64) -> AgentRun {
        AgentRun {
            kind: kind.into(),
            status: RunStatus::Done,
            started_at: 1000,
            finished_at: Some(1000 + secs),
            usage: RunUsage { input_tokens: 9000 * u64::from(calls), output_tokens: 1000 * u64::from(calls), llm_calls: calls, tool_calls: 0 },
            ..Default::default()
        }
    }

    #[test]
    fn earlier_runs_sharpen_the_guess() {
        let size = Size { words: 3000, sections: 6, tokens: 7000 };
        let o = RunOptions::default();
        let l = Limits { max_steps: 120, ..Limits::default() };
        let first = guess("task", &o, l, &size, &[]);
        assert_eq!((first.calls, first.minutes, first.based_on), ([8, 24], None, 0));
        let runs = [run("task", 10, 300), run("task", 30, 900), AgentRun { error: Some("stopped".into()), ..run("task", 90, 9) }, run("chat", 1, 1)];
        let e = guess("task", &o, l, &size, &runs);
        assert_eq!((e.calls, e.tokens, e.minutes, e.based_on), ([10, 30], [100_000, 300_000], Some([5, 15]), 2));
        // Never more than the limit.
        assert_eq!(guess("task", &RunOptions { max_steps: Some(12), timeout_secs: Some(600), ..o.clone() }, l, &size, &runs).calls, [10, 12]);
        // Polishing follows the paper, with the time a request takes here.
        let p = guess("polish", &o, Limits::default(), &size, &runs);
        assert_eq!((p.calls, p.minutes), ([7, 13], Some([4, 7])));
    }

    #[test]
    fn the_document_is_measured() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("main.tex"), format!("\\begin{{document}}\n\\section{{A}}\n{}\n\\section{{B}}\nshort\n\\end{{document}}", "word ".repeat(100))).unwrap();
        let e = estimate(d.path(), "polish", &RunOptions::default(), Limits::default());
        assert_eq!((e.words, e.sections), (101, 1));
        assert!(e.tokens[0] > 0 && e.tokens[0] < e.tokens[1]);
    }
}
