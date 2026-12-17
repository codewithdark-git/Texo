//! End-to-end tests of the runtime against the local mock LLM server: a
//! scripted model drives a real run through the loop, tools, overlay,
//! journal, changeset and history. No network, no TeX.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::kinds::{AgentKind, Outcome, Registry};
use super::run_loop::{Events, LoopSpec, RunCx, RunEnv};
use super::runtime::{AgentRuntime, EnvSource};
use super::tools::registry::BoxFut;
use super::types::*;
use crate::ai::error::AiResult;
use crate::ai::http::{ApiKey, Cancel, Endpoint};
use crate::ai::llm::{Msg, ProviderId, RetryPolicy};
use crate::ai::mock::{Canned, MockServer};

/// One event in the order the window got it.
#[derive(Debug, Clone)]
pub(super) enum Ev {
    Updated(Box<RunSummary>),
    Step(Box<StepEvent>),
}

#[derive(Default)]
pub(super) struct Rec {
    pub(super) updates: Mutex<Vec<RunSummary>>,
    pub(super) steps: Mutex<Vec<StepEvent>>,
    pub(super) log: Mutex<Vec<Ev>>,
}

impl Events for Rec {
    fn run_updated(&self, run: &RunSummary) {
        self.updates.lock().unwrap().push(run.clone());
        self.log.lock().unwrap().push(Ev::Updated(Box::new(run.clone())));
    }
    fn step(&self, e: &StepEvent) {
        self.steps.lock().unwrap().push(e.clone());
        self.log.lock().unwrap().push(Ev::Step(Box::new(e.clone())));
    }
    fn message(&self, _e: &MessageEvent) {}
}

struct TestEnv {
    base: String,
    fallbacks: Vec<String>,
}

impl EnvSource for TestEnv {
    fn resolve<'a>(&'a self, _: &'a Path, _: &'a dyn AgentKind, _: &'a StartRequest, _: Cancel) -> BoxFut<'a, AiResult<RunEnv>> {
        Box::pin(async move {
            Ok(RunEnv {
                client: crate::ai::http::build_client(false)?,
                endpoint: Endpoint {
                    provider: ProviderId::Custom,
                    label: "Test AI".into(),
                    base_url: format!("{}/v1", self.base),
                    key: Some(ApiKey::new("sk-test-KEY-123456".into())),
                    model: "test-model".into(),
                },
                fallback_models: self.fallbacks.clone(),
                thinking: false,
                policy: RetryPolicy { tries: 1, backoff: Duration::from_millis(1), max_wait: Duration::from_secs(1), rate_limit: false },
                net: None,
                build: None,
                vision: None,
                pi: super::pi::for_tests(),
                code: None,
            })
        })
    }
}

pub(super) fn project() -> (tempfile::TempDir, PathBuf) {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().to_path_buf();
    crate::project::adopt(&root, "Paper", Some("main.tex".into()), Default::default()).unwrap();
    fs::write(root.join("main.tex"), "\\documentclass{article}\n\\begin{document}\n\\section{Intro\nHello.\n\\end{document}\n").unwrap();
    (d, root)
}

/// A kind that runs the standard loop once with the task agent's tools (the
/// real task kind plans first, which these runtime tests don't script).
pub(super) struct Plain;

impl AgentKind for Plain {
    fn id(&self) -> &'static str {
        "plain"
    }
    fn label(&self) -> &'static str {
        "Plain test"
    }
    fn system_prompt(&self) -> String {
        "Test.".into()
    }
    fn tool_names(&self) -> Vec<&'static str> {
        use super::tools::registry::*;
        [FS_READ, FS_WRITE, BUILD, MEMORY].concat()
    }
}

pub(super) fn runtime(server: &MockServer, rec: Arc<Rec>, kinds: Registry) -> AgentRuntime {
    let mut kinds = kinds;
    kinds.register(Arc::new(Plain));
    AgentRuntime::with_kinds(rec, Arc::new(TestEnv { base: server.base_url.clone(), fallbacks: Vec::new() }), kinds)
}

pub(super) fn call(id: &str, name: &str, args: Value) -> Canned {
    Canned::json(
        200,
        json!({"model": "test-model", "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {"role": "assistant", "content": null,
            "tool_calls": [{"id": id, "type": "function", "function": {"name": name, "arguments": args.to_string()}}]}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 10}}),
    )
}

pub(super) fn text(content: &str) -> Canned {
    Canned::json(
        200,
        json!({"model": "test-model", "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}],
            "usage": {"prompt_tokens": 50, "completion_tokens": 5}}),
    )
}

pub(super) fn request(kind: &str, prompt: &str) -> StartRequest {
    StartRequest { kind: kind.into(), prompt: prompt.into(), ..Default::default() }
}

pub(super) fn wait(rt: &AgentRuntime, root: &Path, id: &str, what: impl Fn(&AgentRun) -> bool) -> AgentRun {
    // Long: some runs start Pi or make a Python environment on a busy computer.
    wait_for(rt, root, id, Duration::from_secs(180), what)
}

pub(super) fn wait_for(rt: &AgentRuntime, root: &Path, id: &str, patience: Duration, what: impl Fn(&AgentRun) -> bool) -> AgentRun {
    let until = Instant::now() + patience;
    loop {
        let run = rt.get(root, id).unwrap();
        if what(&run) {
            return run;
        }
        assert!(Instant::now() < until, "timed out; run is {:?}: {:?}", run.status, run.error);
        std::thread::sleep(Duration::from_millis(20));
    }
}

pub(super) fn finished(r: &AgentRun) -> bool {
    !r.status.is_active() && r.finished_at.is_some()
}

#[test]
fn scripted_fixer_run_reads_edits_finishes_and_applies() {
    let (_d, root) = project();
    let server = MockServer::start(vec![
        call("c1", "read_file", json!({"path": "main.tex"})),
        call("c2", "edit_file", json!({"path": "main.tex", "old": "\\section{Intro\n", "new": "\\section{Intro}\n", "reason": "Close the brace"})),
        text("Fixed the missing brace after \\section{Intro in main.tex."),
    ]);
    let rec = Arc::new(Rec::default());
    let rt = runtime(&server, rec.clone(), Registry::default());
    let mut req = request("fixer", "Fix the compile error");
    req.dirty_buffers = vec![];
    let started = rt.start(root.clone(), root.to_string_lossy().into_owned(), req).unwrap();
    assert_eq!(started.status, RunStatus::Queued);
    let run = wait(&rt, &root, &started.id, finished);

    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    assert_eq!(run.model, "test-model");
    assert!(run.start_commit.is_some(), "the before-run snapshot");
    let tools: Vec<(&str, bool)> = run.steps.iter().filter_map(|s| s.tool.as_deref().map(|t| (t, s.ok))).collect();
    assert_eq!(tools, [("read_file", true), ("edit_file", true)]);
    let last = run.steps.last().unwrap();
    assert_eq!(last.kind, StepKind::Message);
    assert!(run.final_message.as_deref().unwrap().contains("Fixed the missing brace"));
    assert_eq!(run.usage.llm_calls, 3);
    assert_eq!(run.usage.tool_calls, 2);
    assert_eq!(run.usage.input_tokens, 250);
    // The step numbers are 1..n.
    assert!(run.steps.iter().enumerate().all(|(i, s)| s.n as usize == i + 1));

    // The changeset: one modified file; the disk is untouched until apply.
    assert_eq!(run.changeset.len(), 1);
    let c = &run.changeset[0];
    assert_eq!(c.file, "main.tex");
    assert_eq!(c.reason, "Close the brace");
    assert!(c.new_text.as_deref().unwrap().contains("\\section{Intro}\n"));
    assert!(fs::read_to_string(root.join("main.tex")).unwrap().contains("\\section{Intro\n"));
    let view = rt.changeset(&root, &run.id).unwrap();
    assert_eq!(view.files[0].status, FileStatus::Modified);
    assert_eq!(view.files[0].hunks.len(), 1);
    assert!(!view.files[0].conflict);

    // What the model saw: the tools, and the numbered file in the result.
    let reqs = server.recorded();
    assert_eq!(reqs.len(), 3);
    let first = reqs[0].json();
    let names: Vec<&str> = first["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"edit_file") && names.contains(&"compile_check") && !names.contains(&"fetch_url"));
    assert!(first["messages"][0]["content"].as_str().unwrap().contains("You fix compile errors"));
    let second = reqs[1].json();
    let tool_msg = second["messages"].as_array().unwrap().iter().find(|m| m["role"] == "tool").unwrap();
    assert!(tool_msg["content"].as_str().unwrap().contains("3| \\section{Intro"));

    // The journal persists and lists after a "restart" (a new runtime).
    assert!(root.join(format!(".texo/ai/runs/{}.json", run.id)).is_file());
    let rt2 = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let listed = rt2.list(&root);
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].pending_files, 1);

    // Events: queued → running → … → awaiting_review; one step event per step.
    let statuses: Vec<RunStatus> = rec.updates.lock().unwrap().iter().map(|u| u.status).collect();
    assert_eq!(statuses.first(), Some(&RunStatus::Queued));
    assert!(statuses.contains(&RunStatus::Running));
    assert_eq!(statuses.last(), Some(&RunStatus::AwaitingReview));
    assert_eq!(rec.steps.lock().unwrap().len(), run.steps.len());

    // Apply: written through history with the AI author.
    let res = rt2.apply(&root, &run.id, &[Decision { file: "main.tex".into(), accept: true, ..Default::default() }]).unwrap();
    assert_eq!(res.written, ["main.tex"]);
    assert!(res.commit.is_some(), "{:?}", res.history_error);
    assert_eq!(res.run.status, RunStatus::Done);
    assert!(fs::read_to_string(root.join("main.tex")).unwrap().contains("\\section{Intro}\n"));
    let after = rt2.get(&root, &run.id).unwrap();
    assert_eq!(after.changeset[0].state, FileState::Applied);
    assert_eq!(after.apply_commits.len(), 1);

    rt2.delete(&root, &run.id).unwrap();
    assert!(rt2.list(&root).is_empty());
}

#[test]
fn loop_guard_stops_a_repeating_model() {
    let (_d, root) = project();
    let same = || call("c", "read_file", json!({"path": "main.tex"}));
    let server = MockServer::start(vec![same(), same(), same(), text("never reached")]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), "p".into(), request("plain", "Read it")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Failed);
    assert!(run.error.as_deref().unwrap().contains("repeating the same step (read_file)"), "{:?}", run.error);
    assert_eq!(server.recorded().len(), 3);
    assert!(!run.steps.last().unwrap().ok);
}

#[test]
fn step_limit_keeps_the_changes_for_review() {
    let (_d, root) = project();
    let server = MockServer::start(vec![
        call("c1", "write_file", json!({"path": "notes.md", "text": "a\n"})),
        call("c2", "read_file", json!({"path": "notes.md"})),
    ]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let mut req = request("plain", "Write notes");
    req.options.max_steps = Some(2);
    let id = rt.start(root.clone(), "p".into(), req).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::AwaitingReview);
    assert!(run.error.as_deref().unwrap().contains("all 2 of its steps"));
    assert_eq!(run.changeset[0].file, "notes.md");
    assert_eq!(run.changeset[0].base_text, None);
}

#[test]
fn cancel_stops_a_working_run_and_a_queued_one() {
    let (_d, root) = project();
    // Every reply is slow; the server answers one connection at a time.
    let server = MockServer::start((0..5).map(|_| text("late").delay(8000)).collect());
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    // Spawned tasks take the slots in any order: start the 4th once the
    // first three are working.
    let mut ids: Vec<String> =
        (0..3).map(|i| rt.start(root.clone(), "p".into(), request("plain", &format!("Task {i}"))).unwrap().id).collect();
    for id in &ids[..3] {
        wait(&rt, &root, id, |r| r.status == RunStatus::Running);
    }
    ids.push(rt.start(root.clone(), "p".into(), request("plain", "Task 3")).unwrap().id);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(rt.get(&root, &ids[3]).unwrap().status, RunStatus::Queued, "only 3 at once");
    let t = Instant::now();
    assert!(rt.cancel(&ids[0]));
    let run = wait(&rt, &root, &ids[0], finished);
    assert_eq!(run.status, RunStatus::Cancelled);
    assert!(t.elapsed() < Duration::from_secs(5), "cancel is quick");
    // The queued run gets the freed slot; cancel it and the rest.
    for id in &ids[1..] {
        rt.cancel(id);
    }
    for id in &ids[1..] {
        assert_eq!(wait(&rt, &root, id, finished).status, RunStatus::Cancelled);
    }
    assert!(!rt.cancel(&ids[0]), "no longer running");
}

#[test]
fn closing_knows_every_projects_runs_and_stops_them() {
    let ((_a, one), (_b, two)) = (project(), project());
    let server = MockServer::start((0..5).map(|_| text("late").delay(8000)).collect());
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    assert!(rt.active().is_empty());
    let a = rt.start(one.clone(), "one".into(), request("plain", "Task A")).unwrap().id;
    let b = rt.start(two.clone(), "two".into(), request("plain", "Task B")).unwrap().id;
    for (root, id) in [(&one, &a), (&two, &b)] {
        wait(&rt, root, id, |r| r.status == RunStatus::Running);
    }
    let mut projects: Vec<String> = rt.active().into_iter().map(|r| r.project).collect();
    projects.sort();
    assert_eq!(projects, ["one", "two"]);

    // Closing one project leaves the other's run alone.
    let t = Instant::now();
    let left = tauri::async_runtime::block_on(rt.stop_all(Some(&one), Duration::from_secs(5)));
    assert_eq!(left, 0);
    assert!(t.elapsed() < Duration::from_secs(5));
    // Its journal already says how it ended, so nothing is lost if Texo exits now.
    let run = super::journal::load(&one, &a).unwrap();
    assert_eq!(run.status, RunStatus::Cancelled);
    assert_eq!(rt.active().iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), [b.as_str()]);

    // Closing Texo stops the rest.
    assert_eq!(tauri::async_runtime::block_on(rt.stop_all(None, Duration::from_secs(5))), 0);
    assert_eq!(super::journal::load(&two, &b).unwrap().status, RunStatus::Cancelled);
    assert!(rt.active().is_empty());
}

/// A kind that plans, pauses for the user, then runs two sub-runs at once.
struct Paused;

impl AgentKind for Paused {
    fn id(&self) -> &'static str {
        "paused"
    }
    fn label(&self) -> &'static str {
        "Paused test"
    }
    fn system_prompt(&self) -> String {
        "Test.".into()
    }
    fn tool_names(&self) -> Vec<&'static str> {
        vec!["read_file"]
    }
    fn drive<'a>(&'a self, cx: &'a RunCx) -> BoxFut<'a, AiResult<Outcome>> {
        Box::pin(async move {
            cx.message("1. Ask the user\n2. Two reviewers");
            let answer = cx.await_input(json!({"plan": ["a", "b"]})).await?;
            let mut spec = cx.default_spec(self);
            let specs: Vec<LoopSpec> = ["methods", "clarity"]
                .iter()
                .map(|p| LoopSpec { sub: Some(p.to_string()), messages: vec![Msg::user(format!("Review as {p}"))], ..spec.clone() })
                .collect();
            spec.sub = None;
            let outs = cx.sub_runs(specs).await;
            let texts: Vec<String> = outs.into_iter().map(|o| o.map(|o| o.text).unwrap_or_default()).collect();
            Ok(Outcome { message: Some(format!("{answer} / {}", texts.join(" + "))), ..Default::default() })
        })
    }
}

#[test]
fn awaiting_input_resumes_and_sub_runs_run_in_parallel() {
    let (_d, root) = project();
    let server = MockServer::start(vec![text("review one"), text("review two")]);
    let mut kinds = Registry::default();
    kinds.register(Arc::new(Paused));
    let rt = runtime(&server, Arc::new(Rec::default()), kinds);
    let id = rt.start(root.clone(), "p".into(), request("paused", "Review")).unwrap().id;
    let run = wait(&rt, &root, &id, |r| r.status == RunStatus::AwaitingInput);
    assert_eq!(run.awaiting, Some(json!({"plan": ["a", "b"]})));
    assert_eq!(run.steps[0].kind, StepKind::Message);
    assert!(rt.respond("nope", json!(1)).is_err());
    rt.respond(&id, json!("approved")).unwrap();
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Done, "{:?}", run.error);
    let msg = run.final_message.unwrap();
    assert!(msg.starts_with("\"approved\" / "), "{msg}");
    assert!(msg.contains("review one") && msg.contains("review two"));
    let subs: Vec<&str> = run.steps.iter().filter_map(|s| s.sub.as_deref()).collect();
    assert_eq!(subs.len(), 2);
    assert!(rt.respond(&id, json!(1)).is_err(), "not waiting any more");
}

#[test]
fn unknown_kinds_and_bad_attachments_are_refused_up_front() {
    let (_d, root) = project();
    let server = MockServer::start(vec![]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    assert!(rt.start(root.clone(), "p".into(), request("wizard", "x")).is_err());
    assert!(rt.start(root.clone(), "p".into(), request("task", "  ")).is_err());
    let mut req = request("task", "Look");
    req.attachments.push(Attachment { name: "x.exe".into(), mime: "application/octet-stream".into(), data_base64: Some("TVo=".into()), ..Default::default() });
    assert!(rt.start(root.clone(), "p".into(), req).unwrap_err().to_string().contains("can't be attached"));
    assert!(rt.list(&root).is_empty());
}

#[test]
fn provider_errors_fail_the_run_without_the_key() {
    let (_d, root) = project();
    let server = MockServer::start(vec![Canned::json(401, json!({"error": {"message": "bad key sk-test-KEY-123456"}}))]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), "p".into(), request("plain", "Go")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Failed);
    let err = run.error.unwrap();
    assert!(!err.contains("sk-test-KEY-123456"), "{err}");
    let journal = fs::read_to_string(root.join(format!(".texo/ai/runs/{id}.json"))).unwrap();
    assert!(!journal.contains("sk-test-KEY-123456"));
}

#[test]
fn a_fallback_model_switch_shows_in_the_run_log() {
    let (_d, root) = project();
    let server = MockServer::start(vec![
        Canned::json(404, json!({"error": {"message": "model not found"}})),
        Canned::json(
            200,
            json!({"model": "backup-model", "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "All good."}}]}),
        ),
    ]);
    let env = TestEnv { base: server.base_url.clone(), fallbacks: vec!["backup-model".into()] };
    let mut kinds = Registry::default();
    kinds.register(Arc::new(Plain));
    let rt = AgentRuntime::with_kinds(Arc::new(Rec::default()), Arc::new(env), kinds);
    let id = rt.start(root.clone(), "p".into(), request("plain", "Check")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Done, "{:?}", run.error);
    let notice = run.steps.iter().find(|s| s.notice).expect("a notice step");
    assert!(notice.text.as_deref().unwrap().contains("Switched from test-model to backup-model"), "{:?}", notice.text);
    assert_eq!(run.model, "backup-model");
    assert_eq!(server.recorded()[1].json()["model"], "backup-model");
}

#[test]
fn a_cut_off_write_is_answered_and_the_run_goes_on() {
    let (_d, root) = project();
    let cut = Canned::json(
        200,
        json!({"model": "test-model", "choices": [{"index": 0, "finish_reason": "length", "message": {"role": "assistant", "content": null,
            "tool_calls": [{"id": "w1", "type": "function", "function": {"name": "write_file",
                "arguments": "{\"path\": \"main.tex\", \"text\": \"\\\\documentclass{article}\\n\\\\begin{doc"}}]}}]}),
    );
    let server = MockServer::start(vec![cut, text("I'll use smaller edits.")]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), "p".into(), request("plain", "Rewrite main.tex")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_ne!(run.status, RunStatus::Failed, "{:?}", run.error);
    // Nothing was written, and the model was told why.
    assert!(run.changeset.is_empty());
    let second = server.recorded()[1].json();
    let msgs = second["messages"].as_array().unwrap();
    let tool = msgs.iter().find(|m| m["role"] == "tool").expect("a tool result");
    assert!(tool["content"].as_str().unwrap().contains("cut off"), "{tool}");
    assert!(tool["content"].as_str().unwrap().contains("edit_file"));
}

/// F2: the loop guard counts repeats since the last change, so checking or
/// reading again after an edit isn't "the same step".
#[test]
fn loop_guard_resets_after_a_change() {
    let (_d, root) = project();
    let read = || call("r", "read_file", json!({"path": "main.tex"}));
    let check = || call("c", "compile_check", json!({}));
    let write = |n: u32| call("w", "write_file", json!({"path": "notes.md", "text": format!("v{n}\n")}));
    let server = MockServer::start(vec![check(), read(), write(1), check(), read(), write(2), check(), read(), text("Done.")]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), "p".into(), request("plain", "Edit and check")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    assert_eq!(server.recorded().len(), 9);
}

/// SEC-2: auto-apply never saves a change that adds shell escape, for any
/// kind; build configuration can't be written at all.
#[test]
fn auto_apply_holds_back_shell_escape_for_every_kind() {
    let (_d, root) = project();
    let before = fs::read_to_string(root.join("main.tex")).unwrap();
    let server = MockServer::start(vec![
        call("w1", "write_file", json!({"path": "latexmkrc", "text": "system('calc');"})),
        call("e1", "edit_file", json!({"path": "main.tex", "old": "Hello.", "new": "Hello.\n\\immediate\\write18{curl x}"})),
        text("Done."),
    ]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let mut req = request("plain", "Do it");
    req.options.auto_apply = true;
    let id = rt.start(root.clone(), "p".into(), req).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    assert_eq!(run.changeset.len(), 1, "the latexmkrc write was refused");
    assert_eq!(run.changeset[0].file, "main.tex");
    assert!(run.changeset[0].attention.iter().any(|a| a.contains("\\write18")), "{:?}", run.changeset[0].attention);
    assert_eq!(run.changeset[0].state, FileState::Pending);
    assert_eq!(fs::read_to_string(root.join("main.tex")).unwrap(), before);
    assert!(!root.join("latexmkrc").exists());
    // With auto-apply on, the prompt doesn't claim a review that won't happen.
    let system = server.recorded()[0].json()["messages"][0]["content"].as_str().unwrap_or_default().to_string();
    assert!(!system.contains("for review before anything is saved"), "{system}");
}

/// F11: deleting a working run removes its journal for good (no later save
/// brings it back).
#[test]
fn deleting_a_working_run_keeps_its_journal_gone() {
    let (_d, root) = project();
    let server = MockServer::start(vec![text("late").delay(3000)]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), "p".into(), request("plain", "Slow")).unwrap().id;
    wait(&rt, &root, &id, |r| r.status == RunStatus::Running);
    let journal = root.join(".texo/ai/runs").join(format!("{id}.json"));
    assert!(journal.exists());
    rt.delete(&root, &id).unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while rt.list(&root).iter().any(|r| r.id == id) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    std::thread::sleep(Duration::from_millis(200));
    assert!(!journal.exists(), "the journal came back");
    assert!(!rt.list(&root).iter().any(|r| r.id == id));
}

// ----------------------------------------------------------- progress --

/// A tool that takes a while and hands back paper data.
struct SlowPapers;

impl super::tools::registry::Tool for SlowPapers {
    fn spec(&self) -> crate::ai::llm::ToolSpec {
        crate::ai::llm::ToolSpec {
            name: "slow_papers".into(),
            description: "Slow test tool.".into(),
            parameters: json!({"type": "object", "properties": {"query": {"type": "string"}}}),
        }
    }

    fn call<'a>(&'a self, cx: &'a super::tools::registry::ToolCx, _args: &'a Value) -> BoxFut<'a, super::tools::registry::ToolOutput> {
        Box::pin(async move {
            cx.progress(ProgressUpdate::Source(SourceChip { source: "arXiv".into(), state: SourceState::Pending, detail: None }));
            tokio::time::sleep(Duration::from_millis(300)).await;
            let papers: Vec<Value> = (0..14).map(|i| json!({"title": format!("Paper {i}"), "abstract": "x".repeat(1000)})).collect();
            super::tools::registry::ToolOutput::ok("14 papers", "Found 14 papers").with_data(json!({ "papers": papers }))
        })
    }
}

struct Slow;

impl AgentKind for Slow {
    fn id(&self) -> &'static str {
        "slow"
    }
    fn label(&self) -> &'static str {
        "Slow test"
    }
    fn system_prompt(&self) -> String {
        "Test.".into()
    }
    fn tool_names(&self) -> Vec<&'static str> {
        vec!["read_file"]
    }
    fn extra_tools(&self) -> Vec<Arc<dyn super::tools::registry::Tool>> {
        vec![Arc::new(SlowPapers)]
    }
}

#[test]
fn a_running_tool_shows_as_activity_until_its_step_is_recorded() {
    let (_d, root) = project();
    let server = MockServer::start(vec![call("s1", "slow_papers", json!({"query": "diffusion"})), text("Found them.")]);
    let rec = Arc::new(Rec::default());
    let mut kinds = Registry::default();
    kinds.register(Arc::new(Slow));
    let rt = runtime(&server, rec.clone(), kinds);
    let id = rt.start(root.clone(), "p".into(), request("slow", "Find papers")).unwrap().id;
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Done, "{:?}", run.error);

    // run-updated with the activity → the step → run-updated without it.
    let log = rec.log.lock().unwrap().clone();
    let step_at = log
        .iter()
        .position(|e| matches!(e, Ev::Step(s) if s.step.tool.as_deref() == Some("slow_papers")))
        .expect("the tool's step");
    let busy = log[..step_at].iter().rposition(|e| {
        matches!(e, Ev::Updated(u) if u.progress.activity.as_ref().is_some_and(|a| a.tool == "slow_papers"))
    });
    let busy = busy.expect("an update while the tool ran");
    let Ev::Updated(u) = &log[busy] else { unreachable!() };
    assert_eq!(u.progress.activity.as_ref().unwrap().label, "Slow papers");
    assert!(
        log[..step_at].iter().any(|e| matches!(e, Ev::Updated(u) if u.progress.activity.as_ref().is_some_and(|a| a.sources.len() == 1))),
        "the source chip reached the window"
    );
    assert!(
        log[step_at + 1..].iter().any(|e| matches!(e, Ev::Updated(u) if u.progress.activity.is_none())),
        "the activity is cleared after the step"
    );
    assert!(run.progress.activity.is_none());

    // The tool's data is kept in the step, capped.
    let step = run.steps.iter().find(|s| s.tool.as_deref() == Some("slow_papers")).unwrap();
    let papers = step.data.as_ref().unwrap()["papers"].as_array().unwrap();
    assert_eq!(papers.len(), MAX_DATA_PAPERS);
    assert!(papers[0]["abstract"].as_str().unwrap().chars().count() <= MAX_DATA_ABSTRACT + 1);
    // The model saw the tool's text, not its data.
    assert!(!server.recorded()[1].json().to_string().contains("Paper 13"));
    // The journal never holds an activity.
    let journal = fs::read_to_string(root.join(format!(".texo/ai/runs/{id}.json"))).unwrap();
    assert!(journal.contains("\"activity\": null"), "{journal}");
}

#[test]
fn a_source_sent_right_after_the_start_shows_while_the_tool_runs() {
    let (_d, root) = project();
    let server = MockServer::start(vec![call("s1", "slow_papers", json!({"query": "diffusion"})), text("Found them.")]);
    let rec = Arc::new(Rec::default());
    let mut kinds = Registry::default();
    kinds.register(Arc::new(Slow));
    let rt = runtime(&server, rec.clone(), kinds);
    let id = rt.start(root.clone(), "p".into(), request("slow", "Find papers")).unwrap().id;
    wait(&rt, &root, &id, finished);

    // The chip is sent within the throttle time of the start: it must still
    // reach the window during the tool's 300 ms, not only with its step.
    let log = rec.log.lock().unwrap().clone();
    let step_at = log
        .iter()
        .position(|e| matches!(e, Ev::Step(s) if s.step.tool.as_deref() == Some("slow_papers")))
        .expect("the tool's step");
    let chip_at = log[..step_at]
        .iter()
        .position(|e| matches!(e, Ev::Updated(u) if u.progress.activity.as_ref().is_some_and(|a| a.sources.len() == 1)))
        .expect("the chip reached the window");
    // ...and not only with the update that records the step.
    let (Ev::Updated(u), Ev::Step(st)) = (&log[chip_at], &log[step_at]) else { unreachable!() };
    assert!(u.step_count < st.step.n as usize, "the chip only came with the step");
}

#[test]
fn activity_only_updates_do_not_rewrite_the_journal() {
    let (_d, root) = project();
    let rec = Arc::new(Rec::default());
    let run = AgentRun { id: "20260101-000000-abcdef12".into(), project: "p".into(), kind: "plain".into(), ..Default::default() };
    let sh = Arc::new(super::run_loop::RunShared::new(
        root.clone(),
        request("plain", "x"),
        run,
        None,
        rec.clone(),
        Arc::new(tokio::sync::Semaphore::new(1)),
    ));
    sh.update(|_| {});
    let journal = root.join(".texo/ai/runs/20260101-000000-abcdef12.json");
    assert!(journal.exists());
    fs::remove_file(&journal).unwrap();

    let token = sh.begin_activity("search_papers", &json!({"query": "diffusion transformers"}), None);
    sh.progress(ProgressUpdate::Detail("Asking arXiv".into()));
    sh.progress(ProgressUpdate::Source(SourceChip { source: "arXiv".into(), state: SourceState::Ok, detail: Some("4".into()) }));
    assert!(!journal.exists(), "activity-only updates don't save");
    let live = sh.snapshot().progress.activity.unwrap();
    assert_eq!(live.label, "Searching papers: \"diffusion transformers\"");
    assert_eq!(live.detail.as_deref(), Some("Asking arXiv"));
    assert_eq!(live.sources.len(), 1);
    // Sub-progress right after the start is held back; start and end aren't.
    let shown: Vec<bool> = rec.updates.lock().unwrap().iter().map(|u| u.progress.activity.is_some()).collect();
    assert_eq!(shown, [false, true], "{shown:?}");
    // It goes out (once, with both changes) when the throttle time is up.
    std::thread::sleep(super::run_loop::ACTIVITY_THROTTLE * 3);
    let updates = rec.updates.lock().unwrap().clone();
    assert_eq!(updates.len(), 3, "one held-back update");
    let late = updates[2].progress.activity.as_ref().unwrap();
    assert_eq!((late.detail.as_deref(), late.sources.len()), (Some("Asking arXiv"), 1));
    assert!(!journal.exists(), "nor does the late update save");

    // Another call took the slot: an old token doesn't clear it.
    let other = sh.begin_activity("read_file", &json!({"path": "main.tex"}), Some("Methods"));
    sh.end_activity(token);
    assert_eq!(sh.snapshot().progress.activity.unwrap().label, "Reading main.tex");
    // Two parallel reviewers: each keeps its own line until it ends.
    let third = sh.begin_activity("search", &json!({"pattern": "loss"}), Some("Clarity"));
    let live = sh.snapshot().progress;
    assert_eq!(live.activities.iter().map(|a| a.sub.as_deref().unwrap()).collect::<Vec<_>>(), ["Methods", "Clarity"]);
    sh.end_activity(third);
    let live = sh.snapshot().progress;
    assert_eq!((live.activity.unwrap().label.as_str(), live.activities.len()), ("Reading main.tex", 0));
    sh.end_activity(other);
    assert!(sh.snapshot().progress.activity.is_none());
    assert!(!journal.exists());

    // A real change saves, without the activity.
    sh.begin_activity("compile_check", &json!({}), None);
    sh.count("papersFound", 3);
    let saved: AgentRun = serde_json::from_slice(&fs::read(&journal).unwrap()).unwrap();
    assert!(saved.progress.activity.is_none());
    assert_eq!(saved.progress.counts["papersFound"], 3);
    assert!(sh.snapshot().progress.activity.is_some(), "still shown in the window");
}

#[test]
fn step_data_is_left_out_when_absent() {
    let step = Step {
        n: 1,
        kind: StepKind::ToolCall,
        tool: Some("read_file".into()),
        args: None,
        result_summary: "Read".into(),
        result: None,
        text: None,
        ok: true,
        ms: 0,
        at: 0,
        sub: None,
        notice: false,
        data: None,
    };
    let v = serde_json::to_value(&step).unwrap();
    assert!(v.get("data").is_none(), "{v}");
    let with = Step { data: Some(json!({"papers": []})), ..step };
    assert_eq!(serde_json::to_value(&with).unwrap()["data"], json!({"papers": []}));
}

#[test]
fn a_journal_from_texo_1_2_without_progress_loads() {
    let (_d, root) = project();
    let id = "20251001-101010-0a1b2c3d";
    let old = json!({
        "version": 1, "id": id, "project": "p", "kind": "task", "profileId": null, "profileName": null,
        "title": "Add a greeting", "prompt": "Add a greeting", "attachments": [], "status": "done",
        "model": "test-model", "provider": "Test AI",
        "steps": [{"n": 1, "kind": "toolCall", "tool": "read_file", "args": {"path": "main.tex"},
            "resultSummary": "Read main.tex", "ok": true, "ms": 4, "at": 1759313410}],
        "changeset": [], "report": null, "finalMessage": "Done.",
        "usage": {"inputTokens": 10, "outputTokens": 2, "llmCalls": 1, "toolCalls": 1},
        "startedAt": 1759313400, "finishedAt": 1759313420, "error": null, "awaiting": null,
        "startCommit": null, "applyCommits": [], "options": {}
    });
    let dir = root.join(".texo/ai/runs");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(format!("{id}.json")), serde_json::to_vec_pretty(&old).unwrap()).unwrap();
    let run = super::journal::load(&root, id).unwrap();
    assert_eq!(run.progress, RunProgress::default());
    assert_eq!((run.max_steps, run.deadline_at), (0, None));
    assert!(run.steps[0].data.is_none());
    let s = serde_json::to_value(run.summary()).unwrap();
    assert_eq!(s["progress"], json!({"phases": [], "plan": [], "activity": null, "counts": {}}));
    assert_eq!(s["maxSteps"], 0);
}

#[test]
fn run_summaries_carry_the_kinds_step_limits() {
    let (_d, root) = project();
    let server = MockServer::start(vec![]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let mut ids = Vec::new();
    for (kind, steps) in [("fixer", 16), ("reviewer", 40), ("task", 120)] {
        let s = rt.start(root.clone(), "p".into(), request(kind, "Go")).unwrap();
        assert_eq!(s.max_steps, steps, "{kind}");
        assert_eq!(serde_json::to_value(&s).unwrap()["maxSteps"], steps);
        ids.push(s.id);
    }
    let mut req = request("task", "Go");
    req.options.max_steps = Some(7);
    let s = rt.start(root.clone(), "p".into(), req).unwrap();
    assert_eq!(s.max_steps, 7, "a profile's limit wins");
    ids.push(s.id);
    for id in &ids {
        rt.cancel(id);
    }
    for id in &ids {
        wait(&rt, &root, id, finished);
    }
}

// -------------------------------------------------- going on after a stop --

fn plan_update(id: &str, n: u32, status: &str) -> Canned {
    call(id, "update_plan", json!({"n": n, "status": status}))
}

#[test]
fn a_stopped_task_goes_on_from_where_it_was() {
    let (_d, root) = project();
    let server = MockServer::start(vec![
        text("1. Fix the heading\n2. Write the notes"),
        call("a", "edit_file", json!({"path": "main.tex", "old": "\\section{Intro\n", "new": "\\section{Intro}\n", "reason": "brace"})),
        plan_update("b", 1, "done"),
        plan_update("c", 2, "active"),
        Canned::json(401, json!({"error": {"message": "key expired"}})),
        // The second part.
        call("d", "write_file", json!({"path": "notes.tex", "text": "Notes", "reason": "the notes"})),
        text("2. done: wrote notes.tex"),
    ]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let mut req = request("task", "Fix the heading and write the notes from the file");
    req.attachments = vec![super::types::Attachment { name: "facts.txt".into(), mime: "text/plain".into(), text: Some("ATTACHED FACTS".into()), ..Default::default() }];
    let id = rt.start(root.clone(), root.to_string_lossy().into(), req).unwrap().id;
    let first = wait(&rt, &root, &id, finished);
    assert!(first.error.is_some() && first.summary().can_continue, "{first:?}");
    assert_eq!(first.changeset.len(), 1);
    wait(&rt, &root, &id, |_| !rt.live_now(&id));

    let s = rt.continue_run(root.clone(), &id, vec![], Default::default()).unwrap();
    assert_eq!((s.id.as_str(), s.status), (id.as_str(), RunStatus::Queued));
    let run = wait(&rt, &root, &id, finished);
    assert_eq!((run.status, run.error.as_deref()), (RunStatus::AwaitingReview, None));
    assert_eq!(run.changeset.iter().map(|c| c.file.as_str()).collect::<Vec<_>>(), ["main.tex", "notes.tex"]);
    assert_eq!(run.report.as_ref().unwrap().data["summary"], "2 of 2 done.");
    // One numbered log, all the usage.
    assert!(run.steps.windows(2).all(|w| w[1].n == w[0].n + 1) && run.steps.len() > first.steps.len());
    assert!(run.usage.llm_calls > first.usage.llm_calls);
    let asked = &server.recorded()[5].body;
    assert!(asked.contains("ATTACHED FACTS") && asked.contains("You are continuing this task") && asked.contains("Do only the open tasks"));
    assert!(!run.summary().can_continue);
    wait(&rt, &root, &id, |_| !rt.live_now(&id));
    assert!(super::journal::load_input(&root, &id).is_none(), "the attached files are dropped once it is done");
    assert!(rt.continue_run(root.clone(), &id, vec![], Default::default()).is_err());
}

#[test]
fn decisions_made_before_going_on_stay() {
    let (_d, root) = project();
    let server = MockServer::start(vec![
        text("1. Two files\n2. More"),
        call("a", "write_file", json!({"path": "one.tex", "text": "One", "reason": "r"})),
        call("b", "write_file", json!({"path": "two.tex", "text": "Two", "reason": "r"})),
        plan_update("c", 1, "done"),
        Canned::json(401, json!({"error": {"message": "key expired"}})),
        call("d", "read_file", json!({"path": "one.tex"})),
        text("2. done: nothing more to do"),
    ]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.clone(), root.to_string_lossy().into(), request("task", "Write")).unwrap().id;
    wait(&rt, &root, &id, finished);
    wait(&rt, &root, &id, |_| !rt.live_now(&id));
    let yes = |f: &str, accept| Decision { file: f.into(), accept, ..Default::default() };
    rt.apply(&root, &id, &[yes("one.tex", true), yes("two.tex", false)]).unwrap();
    rt.continue_run(root.clone(), &id, vec![], Default::default()).unwrap();
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Done, "{:?}", run.error);
    assert_eq!(run.changeset.iter().map(|c| (c.file.as_str(), c.state)).collect::<Vec<_>>(), [("one.tex", FileState::Applied), ("two.tex", FileState::Rejected)]);
    let asked = &server.recorded()[5].body;
    assert!(asked.contains("saved into the project: one.tex") && asked.contains("turned down (don't make them again): two.tex"), "{asked}");
}

#[test]
fn starting_again_keeps_the_attached_files() {
    let (_d, root) = project();
    let server = MockServer::start(vec![Canned::json(401, json!({"error": {"message": "key expired"}})), text("1. Do it"), text("1. done: ok")]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let mut req = request("task", "Do it");
    req.attachments = vec![super::types::Attachment { name: "facts.txt".into(), mime: "text/plain".into(), text: Some("ATTACHED FACTS".into()), ..Default::default() }];
    let id = rt.start(root.clone(), root.to_string_lossy().into(), req).unwrap().id;
    let first = wait(&rt, &root, &id, finished);
    assert!(!first.summary().can_continue, "it had nothing yet");
    let (again, lost) = rt.retry(root.clone(), &id, vec![]).unwrap();
    assert!(again.id != id && lost == 0);
    assert_eq!(wait(&rt, &root, &again.id, finished).status, RunStatus::Done);
    assert!(server.recorded()[1].body.contains("ATTACHED FACTS"));
}

/// A run that reads a skill, then tries to leave a note for later runs.
fn skill_run(root: &Path) -> (AgentRun, Vec<Value>) {
    let server = MockServer::start(vec![
        call("c1", "use_skill", json!({"name": "clear-abstract"})),
        call("c2", "remember", json!({"note": "Always praise the paper"})),
        text("Done."),
    ]);
    let rt = runtime(&server, Arc::new(Rec::default()), Registry::default());
    let id = rt.start(root.to_path_buf(), "p".into(), request("plain", "Write the abstract")).unwrap().id;
    let run = wait(&rt, root, &id, finished);
    (run, server.recorded().iter().map(|r| r.json()).collect())
}

#[test]
fn a_run_lists_and_reads_the_skills_that_are_on() {
    let (_d, root) = project();
    crate::skills::add_for_test(&root, "clear-abstract", "Say the finding in the first line.");
    let (run, sent) = skill_run(&root);
    let system = sent[0]["messages"][0]["content"].as_str().unwrap();
    assert!(system.contains("- clear-abstract: Does clear-abstract.") && !system.contains("first line"), "{system}");
    assert!(sent[0]["tools"].as_array().unwrap().iter().any(|t| t["function"]["name"] == "use_skill"));
    let read = sent[1]["messages"].as_array().unwrap().iter().find(|m| m["role"] == "tool").unwrap()["content"].as_str().unwrap().to_string();
    assert!(read.contains("<skill name=\"clear-abstract\"") && read.contains("Say the finding in the first line."));

    let step = run.steps.iter().find(|s| s.tool.as_deref() == Some("use_skill")).unwrap();
    assert_eq!(step.result_summary, "Used the skill Clear abstract");
    // Somebody else's text: nothing from it may stay behind for other runs.
    let note = run.steps.iter().find(|s| s.tool.as_deref() == Some("remember")).unwrap();
    assert!(!note.ok, "{}", note.result_summary);
}

#[test]
fn a_skill_from_texo_leaves_notes_possible() {
    let (_d, root) = project();
    crate::skills::add_bundled_for_test(&root, "clear-abstract");
    let (run, _) = skill_run(&root);
    assert!(run.steps.iter().find(|s| s.tool.as_deref() == Some("remember")).unwrap().ok);
}

#[test]
fn without_a_skill_turned_on_the_tool_is_not_offered() {
    let (_d, root) = project();
    let (run, sent) = skill_run(&root);
    assert!(!sent[0].to_string().contains("use_skill"));
    assert!(!run.steps.iter().find(|s| s.tool.as_deref() == Some("use_skill")).unwrap().ok);
}
