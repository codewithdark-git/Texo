//! Agent runs on the real Pi with a stand-in AI server. They need Pi in
//! `binaries/pi` (scripts/fetch-pi.mjs) and Node.js, and are skipped without.
//! `TEXO_TEST_PI=<src-tauri/binaries>` runs the other agent tests on Pi too.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use super::kinds::{AgentKind, Registry};
use super::pi::PiEngine;
use super::project_env::{find_python, CodeEnv, ProjectEnv};
use super::run_loop::RunEnv;
use super::runtime::{AgentRuntime, EnvSource};
use super::tests::{call, finished as ended, project, request, text, wait_for, Plain, Rec};
use super::tools::registry::BoxFut;
use super::types::{AgentRun, RunStatus, StartRequest, StepKind};
use crate::ai::error::AiResult;
use crate::ai::http::{ApiKey, Cancel, Endpoint};
use crate::ai::llm::RetryPolicy;
use crate::ai::mock::{Canned, MockServer};
use crate::ai::llm::ProviderId;

struct PiEnv {
    base: String,
    pi: PiEngine,
    code: Option<CodeEnv>,
}

impl EnvSource for PiEnv {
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
                fallback_models: Vec::new(),
                thinking: false,
                policy: RetryPolicy { tries: 1, backoff: Duration::from_millis(1), max_wait: Duration::from_secs(1), rate_limit: false },
                net: None,
                build: None,
                vision: None,
                pi: Some(self.pi.clone()),
                code: self.code.clone(),
            })
        })
    }
}

fn pi(work: &Path) -> Option<PiEngine> {
    let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
    // As the app gets it from Windows.
    let resources = resources.canonicalize().unwrap_or(resources);
    let found = PiEngine::find(&resources, work, &work.join("pi"));
    if found.is_none() {
        eprintln!("skipped: no Pi in binaries/pi, or no Node.js");
    }
    found
}

fn runtime(server: &MockServer, pi: PiEngine, code: Option<CodeEnv>) -> AgentRuntime {
    let mut kinds = Registry::default();
    kinds.register(Arc::new(Plain));
    AgentRuntime::with_kinds(Arc::new(Rec::default()), Arc::new(PiEnv { base: server.base_url.clone(), pi, code }), kinds)
}

/// Several calls in one answer.
fn calls(list: &[(&str, &str, Value)]) -> Canned {
    let calls: Vec<Value> = list
        .iter()
        .map(|(id, name, args)| json!({"id": id, "type": "function", "function": {"name": name, "arguments": args.to_string()}}))
        .collect();
    Canned::json(200, json!({"choices": [{"message": {"role": "assistant", "content": "", "tool_calls": calls}, "finish_reason": "tool_calls"}]}))
}

fn notices(run: &AgentRun) -> String {
    run.steps.iter().filter(|s| s.notice).filter_map(|s| s.text.clone()).collect::<Vec<_>>().join("\n")
}

async fn finished(rt: &AgentRuntime, root: &Path, id: &str) -> AgentRun {
    tokio::task::block_in_place(|| wait_for(rt, root, id, Duration::from_secs(400), ended))
}

async fn go(rt: &AgentRuntime, root: &Path) -> AgentRun {
    let s = rt.start(root.to_path_buf(), root.to_string_lossy().into(), request("plain", "Go")).unwrap();
    finished(rt, root, &s.id).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_task_runs_on_pi() {
    let (d, root) = project();
    let Some(pi) = pi(&d.path().join("work")) else { return };
    // The model repeats its call ids, and asks for a tool that doesn't exist.
    let server = MockServer::start(vec![
        calls(&[("c", "read_file", json!({"path": "main.tex"})), ("c", "list_files", json!({})), ("c", "make_coffee", json!({}))]),
        call("c", "edit_file", json!({"path": "main.tex", "old": "\\section{Intro", "new": "\\section{Intro}", "reason": "brace"})),
        text("Fixed the heading."),
    ]);
    let rt = runtime(&server, pi.clone(), None);
    let run = go(&rt, &root).await;
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?} {}", run.error, notices(&run));
    assert_eq!(run.final_message.as_deref(), Some("Fixed the heading."));
    assert_eq!(notices(&run), "", "it really ran on Pi");
    assert!(run.changeset[0].new_text.as_deref().unwrap().contains("\\section{Intro}"));
    let sent = server.recorded();
    assert_eq!(sent.len(), 3);
    assert!(sent.iter().all(|r| r.header("authorization") == Some("Bearer sk-test-KEY-123456")));
    // The results come in the order of the calls, whatever ended first.
    let second = sent[1].json();
    let results: Vec<&str> = second["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "tool").map(|m| m["content"].as_str().unwrap()).collect();
    assert_eq!(results.len(), 3);
    assert!(results[0].contains("documentclass") && results[1].contains("main.tex") && results[2].contains("no tool named make_coffee"), "{results:?}");
    // Only Texo's own prompt and tools reach the model.
    let system = second["messages"][0]["content"].as_str().unwrap();
    assert!(system.starts_with("Test.") && !system.contains("AGENTS"), "{system}");
    assert!(second["tools"].as_array().unwrap().iter().all(|t| t["function"]["name"] != "bash"));
    // Nothing is left behind.
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(std::fs::read_dir(&pi.work).map(|r| r.count()).unwrap_or(0), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn tasks_run_on_pi_at_the_same_time() {
    let (d, root) = project();
    let Some(pi) = pi(&d.path().join("work")) else { return };
    let one = |n: &str| MockServer::start(vec![call("c", "read_file", json!({"path": "main.tex"})), text(&format!("Done {n}."))]);
    let (a, b) = (one("a"), one("b"));
    let (ra, rb) = (runtime(&a, pi.clone(), None), runtime(&b, pi, None));
    let (x, y) = tokio::join!(go(&ra, &root), go(&rb, &root));
    assert_eq!((x.final_message.as_deref(), y.final_message.as_deref()), (Some("Done a."), Some("Done b.")));
    assert_eq!(notices(&x) + &notices(&y), "");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failing_pi_hands_over_to_texo() {
    let (d, root) = project();
    let Some(mut pi) = pi(&d.path().join("work")) else { return };
    pi.cli = d.path().join("broken.js");
    std::fs::write(&pi.cli, "process.exit(3)").unwrap();
    let server = MockServer::start(vec![call("c", "read_file", json!({"path": "main.tex"})), text("Done.")]);
    let run = go(&runtime(&server, pi, None), &root).await;
    assert_eq!((run.status, run.final_message.as_deref()), (RunStatus::Done, Some("Done.")), "{:?}", run.error);
    assert!(notices(&run).contains("built-in agent"));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_agent_hears_what_the_user_adds() {
    let (d, root) = project();
    let Some(pi) = pi(&d.path().join("work")) else { return };
    // The message arrives while the model writes its last answer.
    let server = MockServer::start(vec![text("Done.").delay(4000), text("Also in German.")]);
    let rt = runtime(&server, pi, None);
    let s = rt.start(root.clone(), root.to_string_lossy().into(), request("plain", "Go")).unwrap();
    while server.recorded().is_empty() {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(rt.say(&s.id, "Say it in German too."));
    let run = finished(&rt, &root, &s.id).await;
    assert_eq!(run.final_message.as_deref(), Some("Also in German."), "{:?}", run.error);
    assert!(server.recorded()[1].body.contains("Say it in German too."));
    assert!(!rt.say(&s.id, "Too late."));
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_a_task_stops_pi() {
    let (d, root) = project();
    let Some(pi) = pi(&d.path().join("work")) else { return };
    let server = MockServer::start(vec![text("Late.").delay(30_000)]);
    let rt = runtime(&server, pi.clone(), None);
    let s = rt.start(root.clone(), root.to_string_lossy().into(), request("plain", "Go")).unwrap();
    while server.recorded().is_empty() {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    rt.cancel(&s.id);
    let run = finished(&rt, &root, &s.id).await;
    assert_eq!(run.status, RunStatus::Cancelled);
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(std::fs::read_dir(&pi.work).map(|r| r.count()).unwrap_or(0), 0, "Pi let go of its folder");
}

/// The standard loop with the code tools.
struct Coder;

impl AgentKind for Coder {
    fn id(&self) -> &'static str {
        "plain"
    }
    fn label(&self) -> &'static str {
        "Coder"
    }
    fn system_prompt(&self) -> String {
        "Test.".into()
    }
    fn tool_names(&self) -> Vec<&'static str> {
        use super::tools::registry::*;
        [FS_READ, FS_WRITE, CODE].concat()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_computes_in_the_projects_environment() {
    let (d, root) = project();
    let work = d.path().join("work");
    let (Some(pi), Some(_)) = (pi(&work), find_python(&work)) else { return };
    std::fs::write(root.join("cooling.csv"), "minute,temp\n0,90\n5,70\n").unwrap();
    let data = tempfile::tempdir().unwrap();
    let code = CodeEnv { env: ProjectEnv::of(data.path(), &root), tools_dir: work };
    let program = "# Mean temperature\nimport csv,os\nt=[float(r['temp']) for r in csv.DictReader(open('cooling.csv'))]\nos.makedirs('out',exist_ok=True)\nopen('out/mean.csv','w').write('mean\\n%g\\n'%(sum(t)/len(t)))\nprint('mean',sum(t)/len(t), open('new.txt').read())\n";
    let script = || {
        vec![
            call("a", "write_file", json!({"path": "new.txt", "text": "from the run"})),
            call("b", "run_python", json!({"code": program})),
            call("c", "keep_file", json!({"path": "out/mean.csv", "save_as": "data/mean.csv"})),
            call("d", "keep_file", json!({"path": "../../secret.txt"})),
            text("The mean is 80."),
        ]
    };
    let server = MockServer::start(script());
    let start = |code: Option<CodeEnv>, server: &MockServer| {
        let mut kinds = Registry::default();
        kinds.register(Arc::new(Coder));
        AgentRuntime::with_kinds(Arc::new(Rec::default()), Arc::new(PiEnv { base: server.base_url.clone(), pi: pi.clone(), code }), kinds)
    };
    let run = go(&start(Some(code.clone()), &server), &root).await;
    let steps: Vec<_> = run.steps.iter().filter(|s| s.kind == StepKind::ToolCall).collect();
    assert!(steps[1].ok, "{:?}", steps[1].result);
    let shown = steps[1].result.clone().unwrap();
    assert!(shown.contains("mean 80.0 from the run") && shown.contains("out/mean.csv"), "{shown}");
    assert_eq!(steps[1].result_summary, "Ran Python: Mean temperature");
    let kept = run.changeset.iter().find(|c| c.file == "data/mean.csv").expect("kept file");
    assert_eq!(kept.new_text.as_deref(), Some("mean\n80\n"));
    assert!(!steps[3].ok);
    // The project itself wasn't touched, and the copy is gone.
    assert!(!root.join("out").exists() && !root.join("data").exists() && !root.join("new.txt").exists());
    let copy: PathBuf = super::tools::build::shadow_root().join(format!("{}-code", run.id));
    assert!(!copy.exists());
    assert!(code.env.exists(), "the environment stays for the next task");

    // Without the user's permission the tools aren't there.
    let server = MockServer::start(script());
    let run = go(&start(None, &server), &root).await;
    assert!(!server.recorded()[0].body.contains("run_python"));
    assert!(run.steps.iter().any(|s| s.tool.as_deref() == Some("run_python") && !s.ok));
}
