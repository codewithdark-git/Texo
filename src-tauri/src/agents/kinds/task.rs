//! The task agent: plans first, then works through the plan.
//!
//! 1. A planning call (no tools) writes a short numbered plan, shown as a
//!    message step and parsed by [`parse_plan`].
//! 2. The standard loop works through it, with every tool. A model that stops
//!    while tasks are open is sent back to them ([`MAX_STALLED`] times in a
//!    row without getting anywhere, then the run says it stopped early).
//! 3. The final message has one line per task (done / partly / not done and
//!    why), parsed by [`parse_summary`] into the report (kind `task`).
//!
//! Attachments: images go as image parts when the model can see them, else
//! through the vision fallback's description (runtime + `attach.rs`); text
//! and PDF excerpts as text; "Also save into project" files go into the
//! changeset.

use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{AgentKind, Limits, Outcome};
use crate::agents::run_loop::{LoopEnd, LoopSpec, RunCx};
use crate::agents::tools::registry::*;
use crate::agents::types::{cap, one_line, Phase, PhaseStatus, PlanItem, PlanStatus, Report, RunProgress};
use crate::ai::error::{AiResult, Kind};
use crate::ai::llm::{Msg, Part};

pub struct Task;

const PROMPT: &str = include_str!("prompts/task.md");
const PLAN_PROMPT: &str = include_str!("prompts/task_plan.md");
pub const REPORT_KIND: &str = "task";
pub const MAX_TASKS: usize = 24;
/// A whole paper, section by section, needs far more than a quick fix.
pub const MAX_STEPS: u32 = 120;
pub const TIMEOUT: Duration = Duration::from_secs(90 * 60);
/// Turns in a row that settle no task and call no tool before giving up.
const MAX_STALLED: u32 = 3;
/// How much of the outline the planner sees.
const OUTLINE_CHARS: usize = 6000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskStatus {
    Done,
    Partly,
    NotDone,
    /// The final message didn't say.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskResult {
    /// 1-based, as in the plan.
    pub n: usize,
    pub task: String,
    pub status: TaskStatus,
    /// What was done, or why not.
    pub note: String,
}

impl AgentKind for Task {
    fn id(&self) -> &'static str {
        "task"
    }

    fn label(&self) -> &'static str {
        "Task agent"
    }

    fn system_prompt(&self) -> String {
        PROMPT.to_string()
    }

    fn tool_names(&self) -> Vec<&'static str> {
        [FS_READ, FS_WRITE, BUILD, LITERATURE, BIB_WRITE, WEB, COLLECT, COLLECT_WRITE, MEMORY, PLAN, CODE].concat()
    }

    fn limits(&self) -> Limits {
        Limits { max_steps: MAX_STEPS, timeout: TIMEOUT, ..Limits::default() }
    }

    fn drive<'a>(&'a self, cx: &'a RunCx) -> BoxFut<'a, AiResult<Outcome>> {
        Box::pin(drive(self, cx))
    }
}

fn numbered() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)^\s*(?:\*\*)?(?:task\s*)?(\d{1,2})\s*[.):]\s*(?:\*\*)?\s*(.+?)\s*$").expect("regex"))
}

fn bullet() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\s*[-*\u{2022}]\s+(.+?)\s*$").expect("regex"))
}

/// The tasks of a numbered (or bulleted) plan; at most [`MAX_TASKS`].
pub fn parse_plan(text: &str) -> Vec<String> {
    let mut tasks: Vec<String> = text
        .lines()
        .filter_map(|l| numbered().captures(l).map(|c| c[2].trim().trim_end_matches("**").trim().to_string()))
        .filter(|t| !t.is_empty())
        .collect();
    if tasks.is_empty() {
        tasks = text.lines().filter_map(|l| bullet().captures(l).map(|c| c[1].to_string())).collect();
    }
    tasks.truncate(MAX_TASKS);
    tasks
}

fn status_of(word: &str) -> Option<TaskStatus> {
    let w = word.trim().trim_matches(|c: char| c == '*' || c == '[' || c == ']' || c == '_').to_lowercase();
    if w.starts_with("not done") || w.starts_with("not") || w.starts_with("skipped") || w.starts_with("failed") || w.starts_with("couldn") {
        Some(TaskStatus::NotDone)
    } else if w.starts_with("partly") || w.starts_with("partial") {
        Some(TaskStatus::Partly)
    } else if w.starts_with("done") || w.starts_with("complete") || w.starts_with("finished") {
        Some(TaskStatus::Done)
    } else {
        None
    }
}

/// Per task of the plan: the status and note from the final message's
/// numbered lines ("1. done: …", "2. partly: …", "3. not done: …").
pub fn parse_summary(text: &str, tasks: &[String]) -> Vec<TaskResult> {
    let mut out: Vec<TaskResult> = tasks
        .iter()
        .enumerate()
        .map(|(i, t)| TaskResult { n: i + 1, task: t.clone(), status: TaskStatus::Unknown, note: String::new() })
        .collect();
    for line in text.lines() {
        let Some(c) = numbered().captures(line) else { continue };
        let Ok(n) = c[1].parse::<usize>() else { continue };
        let rest = c[2].trim();
        let Some(slot) = out.iter_mut().find(|r| r.n == n) else { continue };
        // "done: note", "Done — note", "**partly** - note".
        let (head, note) = match rest.find([':', '\u{2014}', '\u{2013}']).or_else(|| rest.find(" - ")) {
            Some(i) => {
                let sep_len = rest[i..].chars().next().map(char::len_utf8).unwrap_or(1);
                let skip = if rest[i..].starts_with(" - ") { 3 } else { sep_len };
                (&rest[..i], rest[i + skip..].trim())
            }
            None => (rest, ""),
        };
        if let Some(s) = status_of(head) {
            slot.status = s;
            slot.note = note.to_string();
        } else if let Some(s) = status_of(rest) {
            slot.status = s;
            slot.note = rest.to_string();
        }
    }
    out
}

/// The task kind's phases: plan, work, summary.
pub fn phases() -> Vec<Phase> {
    vec![Phase::new("plan", "Plan"), Phase::new("work", "Work"), Phase::new("summary", "Summary")]
}

/// The plan checklist from the parsed tasks.
pub fn plan_items(tasks: &[String]) -> Vec<PlanItem> {
    tasks.iter().enumerate().map(|(i, t)| PlanItem { n: i as u32 + 1, task: t.clone(), ..Default::default() }).collect()
}

/// The final per-task statuses onto the plan (a task the summary doesn't
/// mention keeps what `update_plan` gave it).
pub fn apply_results(progress: &mut RunProgress, results: &[TaskResult]) {
    for r in results {
        let status = match r.status {
            TaskStatus::Done => PlanStatus::Done,
            TaskStatus::Partly => PlanStatus::Partly,
            TaskStatus::NotDone => PlanStatus::NotDone,
            TaskStatus::Unknown => continue,
        };
        let note = Some(r.note.clone()).filter(|n| !n.trim().is_empty());
        progress.update_plan(r.n as u32, status, note, None);
    }
}

/// The project's .tex files with their size and headings, so the plan can name
/// real sections (the planner has no tools). Empty when there is nothing to list.
pub fn outline(root: &Path) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let heading = R.get_or_init(|| Regex::new(r"^\s*\\(part|chapter|section|subsection)\*?\s*(?:\[[^\]]*\])?\{(.+)").expect("regex"));
    let mut out = String::new();
    let files = crate::project::list_files(root);
    for f in files.iter().filter(|f| f.path.to_lowercase().ends_with(".tex")).take(40) {
        let Ok(bytes) = std::fs::read(root.join(&f.path)) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        out.push_str(&format!("{} ({} lines)\n", f.path, text.lines().count()));
        for (i, line) in text.lines().enumerate() {
            if let Some(c) = heading.captures(line) {
                let title = c[2].rsplit_once('}').map_or(&c[2], |(t, _)| t);
                let indent = if &c[1] == "subsection" { "    " } else { "  " };
                out.push_str(&format!("{indent}line {}: {}\n", i + 1, one_line(title, 80)));
            }
        }
    }
    if out.trim().is_empty() { out } else { format!("\n\nOutline of the project's .tex files:\n{}", cap(&out, OUTLINE_CHARS)) }
}

fn plan_spec(kind: &Task, cx: &RunCx, outline: &str) -> LoopSpec {
    let mut spec = cx.default_spec(kind);
    spec.system = format!("{PLAN_PROMPT}{}{outline}", cx.system_extra);
    spec.tools = Vec::new();
    spec.max_steps = 1;
    spec.stream = false;
    spec
}

/// Takes over what `new` says about a task; what it doesn't mention stays.
fn merge_results(old: &mut [TaskResult], new: Vec<TaskResult>) {
    for (o, n) in old.iter_mut().zip(new) {
        if n.status != TaskStatus::Unknown {
            *o = n;
        }
    }
}

/// Fills in tasks the final text didn't mention from what `update_plan` said.
fn fill_from_plan(results: &mut [TaskResult], plan: &[PlanItem]) {
    for r in results.iter_mut().filter(|r| r.status == TaskStatus::Unknown) {
        let Some(item) = plan.iter().find(|i| i.n as usize == r.n) else { continue };
        r.status = match item.status {
            PlanStatus::Done => TaskStatus::Done,
            PlanStatus::Partly => TaskStatus::Partly,
            PlanStatus::NotDone | PlanStatus::Skipped => TaskStatus::NotDone,
            _ => continue,
        };
        r.note = item.note.clone().unwrap_or_default();
    }
}

/// The plan a continued run goes on with: what is done or can't be done
/// stays, the rest is open again. `None` when there was no plan yet.
fn reopened(plan: &[PlanItem]) -> Option<Vec<PlanItem>> {
    let mut plan = plan.to_vec();
    for i in plan.iter_mut().filter(|i| !matches!(i.status, PlanStatus::Done | PlanStatus::NotDone)) {
        i.status = PlanStatus::Pending;
    }
    (!plan.is_empty()).then_some(plan)
}

/// The message that sends the model back to the tasks nothing was said about.
fn go_on(open: &[&TaskResult], repeated: Option<&str>) -> String {
    let list: String = open.iter().map(|r| format!("{}. {}\n", r.n, r.task)).collect();
    let why = match repeated {
        Some(tool) => format!("You made the same {tool} call again; its result is above. Do something else with it.\n"),
        None => String::new(),
    };
    format!(
        "{why}These tasks of the plan are still open:\n{list}Go on with task {} now: call a tool, don't only say what you will do. If a task can't be done, say \"{}. not done: <why>\". When all are settled, finish with one line per task.",
        open[0].n, open[0].n
    )
}

async fn drive(kind: &Task, cx: &RunCx) -> AiResult<Outcome> {
    let sh = &cx.shared;
    sh.set_phases(phases());
    sh.set_phase("plan", PhaseStatus::Active, None, None, None);
    // 1. The plan (recorded as a message step by the loop).
    let root = sh.root.clone();
    let outline = tokio::task::spawn_blocking(move || outline(&root)).await.unwrap_or_default();
    let kept = sh.previous.as_ref().and_then(|p| reopened(&p.progress.plan));
    let (mut tasks, plan_steps) = match &kept {
        Some(plan) => (plan.iter().map(|i| i.task.clone()).collect(), 0),
        None => {
            let out = cx.run_loop(plan_spec(kind, cx, &outline)).await?;
            (parse_plan(&out.text), out.steps)
        }
    };
    if tasks.is_empty() {
        let first = cx.request().prompt.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("Do what the user asked");
        tasks = vec![one_line(first, 200)];
        cx.message(&format!("Plan:\n1. {}", tasks[0]));
    }
    let plan: String = tasks.iter().enumerate().map(|(i, t)| format!("{}. {t}\n", i + 1)).collect();
    let continued = kept.is_some();
    sh.set_plan(kept.unwrap_or_else(|| plan_items(&tasks)));
    sh.update(|run| {
        let count = if tasks.len() == 1 { "1 task".to_string() } else { format!("{} tasks", tasks.len()) };
        run.progress.set_phase("plan", PhaseStatus::Done, Some(count), None, None);
        run.progress.set_phase("work", PhaseStatus::Active, None, None, None);
    });

    // 2. The work.
    let mut spec = cx.default_spec(kind);
    let budget = spec.max_steps.saturating_sub(plan_steps).max(1);
    spec.messages.push(Msg::Assistant { text: format!("Plan:\n{plan}"), tool_calls: Vec::new(), replay: None });
    let mut ask = "Now carry out the plan, task by task. Finish with one line per task, numbered as in the plan: \"1. done: ...\", \"2. partly: ...\" or \"3. not done: ...\"."
        .to_string();
    if spec.tools.iter().any(|t| t.spec().name == UPDATE_PLAN) {
        ask.push_str(" As you go, call update_plan with the task number: status \"active\" when you start a task, then \"done\", \"partly\" or \"notDone\".");
    }
    if continued {
        let state: String = sh.snapshot().progress.plan.iter().map(|i| {
            let s = match i.status { PlanStatus::Done => "done", PlanStatus::NotDone => "not done", _ => "open" };
            format!("\n{}. {s}{}", i.n, i.note.as_ref().map(|n| format!(": {n}")).unwrap_or_default())
        }).collect();
        ask.push_str(&format!("\nSome of it was settled before you stopped. Do only the open tasks.{state}"));
    }
    ask.push_str(&outline);
    spec.messages.push(Msg::User { content: vec![Part::Text { text: ask }] });

    let mut results = parse_summary("", &tasks);
    fill_from_plan(&mut results, &sh.snapshot().progress.plan);
    let (mut used, mut stalled) = (0u32, 0u32);
    let mut text = String::new();
    let stopped = loop {
        let before = sh.snapshot().progress.plan;
        spec.max_steps = budget.saturating_sub(used).max(1);
        let out = match cx.run_loop(spec.clone()).await {
            Ok(out) => out,
            // Nothing done yet: the error is all there is to say.
            Err(e) if e.kind == Kind::Cancelled || sh.snapshot().steps.len() <= 1 => return Err(e),
            // Later, what got done is reported along with what went wrong.
            Err(e) => break Some(e.message),
        };
        used += out.steps;
        if !out.text.trim().is_empty() {
            text = out.text.trim().to_string();
        }
        let known = |r: &[TaskResult]| r.iter().filter(|r| r.status != TaskStatus::Unknown).count();
        let settled_before = known(&results);
        // Text of a turn that was cut short is a thought, not a summary.
        if matches!(out.end, LoopEnd::Finished | LoopEnd::Report) {
            merge_results(&mut results, parse_summary(&out.text, &tasks));
        }
        let plan_now = sh.snapshot().progress.plan;
        let mut seen = results.clone();
        fill_from_plan(&mut seen, &plan_now);
        let open: Vec<&TaskResult> = seen.iter().filter(|r| r.status == TaskStatus::Unknown).collect();
        let repeated = match &out.end {
            LoopEnd::Finished | LoopEnd::Report if open.is_empty() => break None,
            LoopEnd::Finished | LoopEnd::Report => None,
            LoopEnd::LoopGuard(tool) if !open.is_empty() => Some(tool.as_str()),
            _ => break Some(out.end_message()),
        };
        if used >= budget {
            break Some(format!("The agent used all {} of its steps before it finished.", budget + plan_steps));
        }
        let moved = repeated.is_none() && (out.steps > 1 || known(&results) > settled_before || plan_now != before);
        stalled = if moved { 0 } else { stalled + 1 };
        if stalled >= MAX_STALLED {
            break Some("The agent stopped working before it finished the plan.".to_string());
        }
        spec.messages = out.messages.clone();
        spec.messages.push(Msg::user(go_on(&open, repeated)));
    };

    // 3. The per-task summary.
    fill_from_plan(&mut results, &sh.snapshot().progress.plan);
    sh.update(|run| {
        let p = &mut run.progress;
        let work = if stopped.is_some() { PhaseStatus::Failed } else { PhaseStatus::Done };
        p.set_phase("work", work, stopped.as_ref().map(|_| "Stopped early".to_string()), None, None);
        apply_results(p, &results);
        p.set_phase("summary", PhaseStatus::Done, None, None, None);
    });
    let counts = |s: TaskStatus| results.iter().filter(|r| r.status == s).count();
    let mut parts = vec![format!("{} of {} done", counts(TaskStatus::Done), results.len())];
    for (n, what) in [(counts(TaskStatus::Partly), "partly"), (counts(TaskStatus::NotDone), "not done"), (counts(TaskStatus::Unknown), "not reached")] {
        if n > 0 {
            parts.push(format!("{n} {what}"));
        }
    }
    let mut summary = format!("{}.", parts.join(", "));
    if let Some(why) = &stopped {
        summary = format!("Stopped early. {why} {summary}");
    }
    let mut data = serde_json::Map::new();
    data.insert("tasks".into(), json!(results));
    data.insert("summary".into(), json!(summary));
    let message = if text.is_empty() || stopped.is_some() { summary.clone() } else { text };
    Ok(Outcome { message: Some(message), report: Some(Report { kind: REPORT_KIND.into(), data }), stopped })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_are_parsed_from_numbered_or_bulleted_lines() {
        let text = "Here is my plan:\n\n1. Shorten the abstract.\n2) Add the figure\n**3.** Fix the bibliography\nThat's all.";
        assert_eq!(parse_plan(text), ["Shorten the abstract.", "Add the figure", "Fix the bibliography"]);
        assert_eq!(parse_plan("- Do A\n* Do B"), ["Do A", "Do B"]);
        assert!(parse_plan("Just one paragraph with no list.").is_empty());
        let many: String = (1..=30).map(|i| format!("{i}. Task {i}\n")).collect();
        assert_eq!(parse_plan(&many).len(), MAX_TASKS);
        assert_eq!(parse_plan("Task 1: Add a title"), ["Add a title"]);
    }

    #[test]
    fn summaries_map_to_the_plan() {
        let tasks: Vec<String> = ["Shorten", "Add figure", "Fix bib", "Translate"].iter().map(|s| s.to_string()).collect();
        let text = "All finished.\n1. done: shortened to 148 words\n2. Partly \u{2014} added, caption missing\n3. not done: no .bib file found\n9. done: extra line";
        let r = parse_summary(text, &tasks);
        assert_eq!(r.iter().map(|x| x.status).collect::<Vec<_>>(), [TaskStatus::Done, TaskStatus::Partly, TaskStatus::NotDone, TaskStatus::Unknown]);
        assert_eq!(r[0].note, "shortened to 148 words");
        assert_eq!(r[1].note, "added, caption missing");
        assert_eq!(r[2].note, "no .bib file found");
        assert_eq!((r[3].n, r[3].task.as_str()), (4, "Translate"));
        let r = parse_summary("1. **Done** - all good\n2. Not done (needs data)", &tasks[..2]);
        assert_eq!(r[0].status, TaskStatus::Done);
        assert_eq!(r[0].note, "all good");
        assert_eq!(r[1].status, TaskStatus::NotDone);
    }
}
