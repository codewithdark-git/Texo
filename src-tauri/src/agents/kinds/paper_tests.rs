//! Whole paper runs against a local server that answers by role (the roles
//! work at the same time, so their order isn't fixed). The data is made up:
//! cups of hot water cooling down.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use super::*;
use crate::agents::kinds::Registry;
use crate::agents::run_loop::RunEnv;
use crate::agents::runtime::{AgentRuntime, EnvSource};
use crate::agents::tests::{call, finished, request, text, wait, Rec};
use crate::agents::tools::build::BuildEnv;
use crate::agents::project_env::CodeEnv;
use crate::agents::tools::net::NetCtx;
use crate::agents::types::{AgentRun, Decision, FileState, RunStatus, StartRequest};
use crate::ai::http::{ApiKey, Cancel, Endpoint};
use crate::ai::llm::{ProviderId, RetryPolicy};
use crate::ai::mock::Canned;

const CUPS: &str = "cup;minute;temp (°C)\nsteel;0;81,5\nsteel;10;71,25\nglass;0;81,0\nglass;10;58,5\n";
const NOTES: &str = "Kitchen notes\nThe room was 21.5 °C all day.\nWe stirred each cup for 30 s.\n";
const FILLER: &str = "The cups stood on a wooden table in a closed room, and nobody touched them while the water in them cooled down.";

type Answer = dyn Fn(&Ask) -> Canned + Send + Sync;

/// One request as the fake model sees it.
struct Ask {
    role: &'static str,
    /// The section's id, for a writer.
    unit: String,
    /// Answers this conversation already had.
    turn: usize,
    all: String,
}

struct Server {
    base: String,
    asked: Arc<Mutex<Vec<(String, String)>>>,
}

fn ask_of(v: &Value) -> Ask {
    let messages = v["messages"].as_array().cloned().unwrap_or_default();
    let system = messages[0]["content"].as_str().unwrap_or_default().to_string();
    let role = [
        ("You collect the facts", "facts"),
        ("You plan a scientific paper", "outline"),
        ("You find the related papers", "literature"),
        ("You write one section", "section"),
        ("You draw one diagram", "diagram"),
        ("You are the editor", "editor"),
    ]
    .iter()
    .find(|(p, _)| system.starts_with(p))
    .map(|x| x.1)
    .unwrap_or("?");
    let all = messages.iter().map(|m| m["content"].as_str().map(str::to_string).unwrap_or_else(|| m["content"].to_string())).collect::<Vec<_>>().join("\n");
    let unit = all.split("Your section: ").nth(1).and_then(|s| s.split("(id ").nth(1)).and_then(|s| s.split(')').next()).unwrap_or_default().to_string();
    Ask { role, unit, turn: messages.iter().filter(|m| m["role"] == "assistant").count(), all }
}

fn serve(answer: Box<Answer>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let (log, answer) = (asked.clone(), Arc::new(answer));
    std::thread::spawn(move || {
        while let Ok((stream, _)) = listener.accept() {
            let (log, answer) = (log.clone(), answer.clone());
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                let _ = reader.read_line(&mut first);
                let mut length = 0usize;
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).is_err() || h.trim().is_empty() {
                        break;
                    }
                    if let Some(n) = h.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = n.trim().parse().unwrap_or(0);
                    }
                }
                let mut body = vec![0u8; length];
                let _ = reader.read_exact(&mut body);
                let path = first.split_whitespace().nth(1).unwrap_or_default().to_string();
                let reply = if path.starts_with("/doi/") {
                    if path.contains("10.1000/cooling") {
                        Canned { body: "@article{n1701, title={A scale of the degrees of heat}, author={Newton, I.}, journal={Phil. Trans.}, year={1701}, doi={10.1000/cooling}}".into(), content_type: "application/x-bibtex", ..Canned::json(200, Value::Null) }
                    } else {
                        Canned::json(404, json!({}))
                    }
                } else {
                    let ask = ask_of(&serde_json::from_slice(&body).unwrap_or(Value::Null));
                    log.lock().unwrap().push((format!("{}:{}:{}", ask.role, ask.unit, ask.turn), ask.all.clone()));
                    answer(&ask)
                };
                let mut out = stream;
                let _ = write!(out, "HTTP/1.1 {} X\r\ncontent-type: {}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}", reply.status, reply.content_type, reply.body.len(), reply.body);
                let _ = out.flush();
            });
        }
    });
    Server { base, asked }
}

impl Server {
    fn asked(&self) -> Vec<String> {
        self.asked.lock().unwrap().iter().map(|x| x.0.clone()).collect()
    }
    fn text_of(&self, key: &str) -> String {
        self.asked.lock().unwrap().iter().find(|x| x.0 == key).map(|x| x.1.clone()).unwrap_or_else(|| panic!("{key} not in {:?}", self.asked()))
    }
}

struct Env {
    base: String,
    tex: Option<PathBuf>,
    code: Option<CodeEnv>,
}

impl EnvSource for Env {
    fn resolve<'a>(&'a self, _: &'a Path, _: &'a dyn AgentKind, _: &'a StartRequest, cancel: Cancel) -> BoxFut<'a, AiResult<RunEnv>> {
        Box::pin(async move {
            let mut net = NetCtx::new(cancel);
            net.services.pacing = false;
            net.services.doi = format!("{}/doi", self.base);
            net.services.arxiv_bibtex = "http://127.0.0.1:9".into();
            Ok(RunEnv {
                client: crate::ai::http::build_client(false)?,
                endpoint: Endpoint { provider: ProviderId::Custom, label: "Test AI".into(), base_url: format!("{}/v1", self.base), key: Some(ApiKey::new("sk-test-KEY-123456".into())), model: "test-model".into() },
                fallback_models: Vec::new(),
                thinking: false,
                policy: RetryPolicy { tries: 1, backoff: Duration::from_millis(1), max_wait: Duration::from_secs(1), rate_limit: false },
                net: Some(net),
                build: self.tex.clone().map(|tools_dir| BuildEnv { tools_dir, compiler: crate::compile::Compiler::Auto, trusted: false }),
                vision: None,
                code: self.code.clone(),
                pi: crate::agents::pi::for_tests(),
            })
        })
    }
}

fn project() -> (tempfile::TempDir, PathBuf) {
    let d = tempfile::tempdir().unwrap();
    let p = crate::project::create(d.path(), "Cups", crate::templates::Template::Conference).unwrap();
    let root = PathBuf::from(p.path);
    fs::create_dir_all(root.join("data")).unwrap();
    fs::write(root.join("data/cups.csv"), CUPS).unwrap();
    fs::write(root.join("data/notes.txt"), NOTES).unwrap();
    (d, root)
}

fn start(server: &Server, root: &Path, extra: Value, tex: Option<PathBuf>) -> (AgentRuntime, String) {
    start_in(Env { base: server.base.clone(), tex, code: None }, root, extra)
}

fn start_in(env: Env, root: &Path, extra: Value) -> (AgentRuntime, String) {
    let rt = AgentRuntime::with_kinds(Arc::new(Rec::default()), Arc::new(env), Registry::default());
    let mut req = request("paper", "How fast do cups cool?");
    req.options.auto_apply = true;
    req.options.extra = Some(extra);
    let id = rt.start(root.to_path_buf(), "p".into(), req).unwrap().id;
    (rt, id)
}

/// Continues the run in a new Texo (as after a restart).
fn go_on(server: &Server, root: &Path, id: &str) -> (AgentRuntime, String) {
    let rt = AgentRuntime::with_kinds(Arc::new(Rec::default()), Arc::new(Env { base: server.base.clone(), tex: None, code: None }), Registry::default());
    let s = rt.continue_run(root.to_path_buf(), id, vec![], Default::default()).unwrap();
    (rt, s.id)
}

fn paper() -> Value {
    json!({"paper": {"idea": "We compare 2 cups of hot water. They start at about 80 degrees.", "files": ["data\\cups.csv", "./data/notes.txt", "data/gone.csv"], "venue": "a workshop"}})
}

fn waits_for(kind: &'static str) -> impl Fn(&AgentRun) -> bool {
    move |r| finished(r) || r.status == RunStatus::AwaitingInput && r.awaiting.as_ref().is_some_and(|a| a["type"] == kind)
}

fn fact_id(run: &AgentRun, label: &str) -> String {
    let facts = run.checkpoint.as_ref().unwrap()["facts"].as_array().unwrap().clone();
    facts.iter().find(|f| f["label"] == label).unwrap_or_else(|| panic!("{label} in {facts:#?}"))["id"].as_str().unwrap().to_string()
}

fn outline() -> Value {
    json!({"title": "How fast cups cool", "sections": [
        {"title": "Introduction", "purpose": "Why cups cool"},
        {"title": "Method", "purpose": "How it was done", "figures": ["setup"]},
        {"title": "Results", "purpose": "What was found", "claims": [{"text": "Steel stays warm longer", "facts": ["F2", "F4"]}], "figures": ["cooling", "values"]},
        {"title": "Conclusion", "purpose": "What it means"}],
      "figures": [
        {"id": "cooling", "kind": "line", "caption": "Temperature of the cups", "file": "data/cups.csv", "x": "minute", "y": ["temp"], "group": "cup"},
        {"id": "values", "kind": "table", "caption": "All readings", "file": "data/cups.csv"},
        {"id": "setup", "kind": "diagram", "caption": "The setup", "shows": "pour, wait, measure"}],
      "searches": ["cooling of hot water"]})
}

/// The model of the happy path; `section` answers for the writers.
fn model(a: &Ask, section: &dyn Fn(&Ask) -> Option<Canned>) -> Canned {
    let add = |id: &str, args: Value| call(id, "add_fact", args);
    match (a.role, a.turn) {
        ("facts", 0) => add("c1", json!({"label": "Room temperature", "value": "21.5", "unit": "°C", "file": "data/notes.txt", "line": 2})),
        // Not in the file: refused.
        ("facts", 1) => add("c2", json!({"label": "Humidity", "value": "45", "unit": "%", "file": "data/notes.txt", "line": 2})),
        ("facts", 2) => call("c3", "calculate", json!({"operation": "difference", "facts": ["F2", "F4"], "label": "Steel over glass after ten minutes"})),
        ("facts", _) => text("The sheet has the readings."),
        ("outline", _) => call("c1", "submit_outline", outline()),
        ("literature", 0) => call("c1", "add_reference", json!({"id": "10.1000/cooling", "why": "The law of cooling"})),
        ("literature", 1) => call("c2", "add_reference", json!({"id": "10.9999/invented", "why": "Sounds right"})),
        ("literature", _) => text("One paper found."),
        ("diagram", _) => call("c1", "submit_diagram", json!({"latex": "\\begin{tikzpicture}\\node[draw] (a) at (0,0) {Pour};\\node[draw] (b) at (3,0) {Wait};\\draw[->] (a) -- (b);\\end{tikzpicture}"})),
        ("editor", _) => text("It reads well. Look at the limitations."),
        ("section", _) => section(a).unwrap_or_else(|| {
            let t = match a.unit.as_str() {
                "results" => format!("After ten minutes the steel cup was at \\fact{{F2}} and the glass cup at \\fact{{F4}} (Figure~\\ref{{fig:cooling}} and Table~\\ref{{tab:values}}). {FILLER}"),
                "introduction" => format!("Hot water cools by a known law \\cite{{newton1701scale}}. {FILLER}"),
                "limitations" => format!("Only one run was made for each cup. [TBD: repeat the runs]. {FILLER}"),
                _ => FILLER.to_string(),
            };
            call("c1", "submit_section", json!({"latex": t}))
        }),
        _ => text("?"),
    }
}

fn approve(rt: &AgentRuntime, root: &Path, id: &str) -> AgentRun {
    let run = wait(rt, root, id, waits_for(FACTS_KIND));
    assert_eq!(run.status, RunStatus::AwaitingInput, "{:?}", run.error);
    rt.respond(id, json!({"approved": true})).unwrap();
    let run = wait(rt, root, id, waits_for(OUTLINE_KIND));
    assert_eq!(run.status, RunStatus::AwaitingInput, "{:?}", run.error);
    rt.respond(id, json!({"approved": true})).unwrap();
    wait(rt, root, id, finished)
}

fn tex_of(run: &AgentRun, file: &str) -> String {
    run.changeset.iter().find(|c| c.file == file).unwrap_or_else(|| panic!("{file} in {:?}", run.changeset.iter().map(|c| &c.file).collect::<Vec<_>>())).new_text.clone().unwrap()
}

#[test]
fn from_an_idea_and_data_to_a_paper_with_both_pauses() {
    let (_d, root) = project();
    let server = serve(Box::new(|a| model(a, &|_| None)));
    let (rt, id) = start(&server, &root, paper(), None);

    // 1. The facts, with the values of the file.
    let run = wait(&rt, &root, &id, waits_for(FACTS_KIND));
    assert_eq!(run.status, RunStatus::AwaitingInput, "{:?}", run.error);
    let facts = run.checkpoint.as_ref().unwrap()["facts"].as_array().unwrap().clone();
    assert_eq!((facts[1]["id"].as_str(), facts[1]["value"].as_str(), facts[1]["written"].as_str()), (Some("F2"), Some("71.25"), Some("71,25")));
    assert_eq!(facts[1]["source"]["line"], 3);
    let diff = facts.iter().find(|f| f["label"] == "Steel over glass after ten minutes").unwrap();
    assert_eq!((diff["value"].as_str(), diff["unit"].as_str(), diff["source"]["formula"].as_str()), (Some("12.75"), Some("°C"), Some("F2 - F4")));
    assert!(!facts.iter().any(|f| f["label"] == "Humidity"), "a number that isn't in the file never gets on the sheet");
    assert!(server.text_of("facts::2").contains("45 isn't in data/notes.txt"));
    // The user corrects one value, drops one, adds one.
    let room = fact_id(&run, "Room temperature");
    rt.respond(&id, json!({"approved": true, "note": "Say that it was winter.", "facts": [{"id": "F2", "value": "71.5"}, {"id": room, "use": false}], "added": [{"label": "Cup volume", "value": "250", "unit": "mL"}]})).unwrap();

    // 2. The outline.
    let run = wait(&rt, &root, &id, waits_for(OUTLINE_KIND));
    assert_eq!(run.status, RunStatus::AwaitingInput, "{:?}", run.error);
    assert_eq!(run.awaiting.as_ref().unwrap()["targets"], json!(["main.tex", "paper.tex"]), "a fresh template may be replaced");
    let told = server.text_of("outline::0");
    assert!(told.contains("71.5 °C | entered by you (it was 71.25") && told.contains("Say that it was winter") && !told.contains("Room temperature"), "{told}");
    let mut o = run.checkpoint.as_ref().unwrap()["outline"].clone();
    assert_eq!(o["sections"].as_array().unwrap().len(), 6, "abstract and limitations were added");
    o["title"] = json!("Cups & cooling");
    rt.respond(&id, json!({"approved": true, "outline": o})).unwrap();

    // 3. The paper.
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::AwaitingReview, "never applied by itself: {:?}", run.error);
    assert!(run.error.is_none() && run.changeset.iter().all(|c| !c.attention.is_empty() && c.state == FileState::Pending));
    assert!(fs::read_to_string(root.join("main.tex")).unwrap().contains("A Concise and Informative Title"), "nothing is on the disk yet");
    let t = tex_of(&run, "main.tex");
    assert!(t.contains("Cups \\& cooling") && t.contains("\\author{}"));
    assert!(t.contains("the steel cup was at 71.5\\,$^\\circ$C and the glass cup at 58.5\\,$^\\circ$C"), "{t}");
    assert!(!t.contains("\\fact") && !t.contains("placeholder") && t.contains("[TBD: repeat the runs]"));
    assert!(t.contains("(0,81.5) (10,71.5)"), "the chart has the corrected value: {t}");
    assert!(t.contains("\\label{tab:values}") && t.contains("{Pour}") && t.contains("\\usepackage{pgfplots}"));
    assert!(t.find("\\label{sec:results}").unwrap() < t.find("\\label{fig:cooling}").unwrap());
    let bib = tex_of(&run, "references.bib");
    assert!(bib.contains("A scale of the degrees of heat") && !bib.contains("invented"));
    assert!(t.contains("\\cite{newton1701scale}"));

    // The order of the work: what is written about the results comes later.
    let asked = server.asked();
    let at = |k: &str| asked.iter().position(|a| a == k).unwrap_or_else(|| panic!("{k} in {asked:?}"));
    assert!(at("section:introduction:0") > at("section:results:0") && at("section:abstract:0") > at("section:introduction:0") && at("editor::0") > at("section:abstract:0"));
    assert!(server.text_of("section:abstract:0").contains("the steel cup was at \\fact{F2}"));

    // The report.
    let r = run.report.unwrap();
    assert_eq!(r.kind, "paper");
    let d = Value::Object(r.data);
    let f2 = d["facts"].as_array().unwrap().iter().find(|f| f["id"] == "F2").unwrap();
    assert_eq!((f2["value"].as_str(), f2["entered"].as_bool(), f2["places"][0].as_str()), (Some("71.5 °C"), Some(true), Some("Results")));
    assert_eq!(d["references"][0]["key"], "newton1701scale");
    assert_eq!(d["references"][0]["cited"], true);
    assert_eq!(d["tbd"][0]["section"], "Limitations");
    assert!(d["skipped"].to_string().contains("gone.csv"));
    assert_eq!(d["compile"]["ok"], Value::Null);
    assert_eq!(d["editorNotes"], "It reads well. Look at the limitations.");
    // The lanes and the checklist.
    for lane in ["Find related papers", "Results", "Figure: The setup", "Read the whole paper"] {
        assert!(run.steps.iter().any(|s| s.sub.as_deref() == Some(lane)), "{lane}");
    }
    let plan = run.progress.plan;
    assert_eq!(plan.len(), 1 + 3 + 6 + 2);
    assert!(plan.iter().all(|p| p.status.is_settled()), "{plan:?}");

    // Accepting writes the files.
    let all: Vec<Decision> = run.changeset.iter().map(|c| Decision { file: c.file.clone(), accept: true, ..Default::default() }).collect();
    // The runtime lets go of a run a moment after it is marked as finished.
    let applied = (0..100).find_map(|_| rt.apply(&root, &id, &all).map_err(|_| std::thread::sleep(Duration::from_millis(50))).ok());
    assert!(applied.is_some(), "{:?}", rt.apply(&root, &id, &all).err());
    assert!(fs::read_to_string(root.join("main.tex")).unwrap().contains("Cups \\& cooling"));
}

/// With the user's permission the facts can come from an analysis the agent
/// runs itself; without it the tools aren't even offered.
#[test]
fn a_result_of_the_agents_own_analysis_gets_into_the_paper() {
    let (d, root) = project();
    let work = d.path().join("work");
    if crate::agents::project_env::find_python(&work).is_none() {
        return;
    }
    let program = "# Mean of the last readings\nimport csv,os\nr=[x for x in csv.reader(open('data/cups.csv',encoding='utf8'),delimiter=';')][1:]\nv=[float(x[2].replace(',','.')) for x in r if x[1]=='10']\nos.makedirs('results',exist_ok=True)\nopen('results/analysis.txt','w').write('mean after ten minutes: %g\\n'%(sum(v)/len(v)))\n";
    let server = serve(Box::new(move |a| match (a.role, a.turn) {
        ("facts", 0) => call("p1", "run_python", json!({"code": program})),
        ("facts", 1) => call("p2", "keep_file", json!({"path": "results/analysis.txt"})),
        ("facts", 2) => call("p3", "add_fact", json!({"label": "Mean after ten minutes", "value": "64.875", "unit": "°C", "file": "results/analysis.txt", "line": 1})),
        ("facts", _) => text("Done."),
        _ => model(a, &|_| None),
    }));
    let data = tempfile::tempdir().unwrap();
    let code = CodeEnv { env: crate::agents::project_env::ProjectEnv::of(data.path(), &root), tools_dir: work };
    let (rt, id) = start_in(Env { base: server.base.clone(), tex: None, code: Some(code) }, &root, paper());
    let run = wait(&rt, &root, &id, waits_for(FACTS_KIND));
    let facts = run.checkpoint.as_ref().unwrap()["facts"].as_array().unwrap().clone();
    let mean = facts.iter().find(|f| f["label"] == "Mean after ten minutes").unwrap_or_else(|| panic!("{:?}", run.steps.iter().map(|s| (&s.tool, &s.result)).collect::<Vec<_>>()));
    assert_eq!((mean["value"].as_str(), mean["source"]["file"].as_str()), (Some("64.875"), Some("results/analysis.txt")));
    assert!(!root.join("results").exists(), "nothing is in the project before the review");
    let run = approve(&rt, &root, &id);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    assert!(tex_of(&run, "results/analysis.txt").contains("64.875"), "the analysis is there to check");

    // Not allowed: the run goes on without it.
    let (rt, id) = start(&server, &root, paper(), None);
    let run = wait(&rt, &root, &id, waits_for(FACTS_KIND));
    assert!(run.steps.iter().any(|s| s.tool.as_deref() == Some("run_python") && !s.ok));
    assert!(!run.checkpoint.as_ref().unwrap()["facts"].to_string().contains("64.875"));
}

#[test]
fn an_invented_number_and_a_made_up_citation_are_caught() {
    let (_d, root) = project();
    // The results writer insists on its inventions; the method writer mends.
    let server = serve(Box::new(|a| {
        model(a, &|a| {
            let bad = format!("Steel kept 93.7\\% of its heat \\cite{{smith2020}}, see \\ref{{fig:ghost}}; it was at \\fact{{F2}} and \\fact{{F99}}. {FILLER}");
            match (a.unit.as_str(), a.turn) {
                ("results", _) => Some(call("c1", "submit_section", json!({"latex": bad}))),
                ("method", 0) => Some(call("c1", "submit_section", json!({"latex": format!("We used 48 cups. {FILLER}")}))),
                ("method", _) => Some(call("c2", "submit_section", json!({"latex": format!("We used [TBD: number of cups] cups. {FILLER}")}))),
                _ => None,
            }
        })
    }));
    let (rt, id) = start(&server, &root, paper(), None);
    let run = approve(&rt, &root, &id);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    let back = server.text_of("section:results:1");
    for s in ["The number 93.7\\%", "no reference with the key smith2020", "no label fig:ghost", "no confirmed fact F99"] {
        assert!(back.contains(s), "{s} in {back}");
    }
    assert!(!server.asked().contains(&"section:results:2".to_string()), "sent back once, not for ever");
    let t = tex_of(&run, "main.tex");
    assert!(!t.contains("93.7") && !t.contains("smith2020") && !t.contains("ghost") && !t.contains("48 cups"), "{t}");
    assert!(t.contains("Steel kept {[TBD: result]} of its heat {[TBD: citation]}, see {[TBD: reference]}; it was at 71.25"));
    let d = Value::Object(run.report.unwrap().data);
    let un = d["unverified"].to_string();
    for s in ["93.7", "smith2020", "fig:ghost", "F99"] {
        assert!(un.contains(s), "{s} in {un}");
    }
    assert!(!un.contains("48"), "mended by its writer: nothing to report");
    assert_eq!(d["tbd"].as_array().unwrap().iter().filter(|t| t["section"] == "Results").count(), 4);
    assert_eq!(d["sections"].as_array().unwrap().iter().find(|s| s["title"] == "Results").unwrap()["state"], "gaps");
}

#[test]
fn a_run_that_broke_off_goes_on_where_it_was() {
    let (_d, root) = project();
    let broken = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let b = broken.clone();
    // The service fails for the introduction, after the results are done.
    let server = serve(Box::new(move |a| {
        model(a, &|a| (a.unit == "introduction" && b.load(Ordering::SeqCst)).then(|| Canned::json(500, json!({"error": {"message": "down"}}))))
    }));
    let (rt, id) = start(&server, &root, paper(), None);
    let run = approve(&rt, &root, &id);
    assert_eq!(run.status, RunStatus::Failed);
    assert!(run.error.as_deref().unwrap().contains("continue the run"), "{:?}", run.error);
    let saved = run.checkpoint.clone().unwrap();
    assert!(saved["drafts"]["results"]["latex"].as_str().unwrap().contains("\\fact{F2}"));
    assert!(saved["drafts"]["limitations"].is_object(), "the others of the same batch are kept too");
    assert!(saved["drafts"].get("introduction").is_none() && saved["outlineApproved"] == true);

    // Going on, also after a restart: no pause again, nothing twice.
    broken.store(false, Ordering::SeqCst);
    let before = server.asked().len();
    fs::write(root.join("data/cups.csv"), CUPS.replace("71,25", "70,00")).unwrap();
    let (rt2, id2) = go_on(&server, &root, &id);
    let run = wait(&rt2, &root, &id2, finished);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    let mut after = server.asked().split_off(before);
    // The abstract and the conclusion are asked at the same time.
    after[1..3].sort_by(|a, b| b.cmp(a));
    assert_eq!(after, ["section:introduction:0", "section:conclusion:0", "section:abstract:0", "editor::0"]);
    let t = tex_of(&run, "main.tex");
    assert!(t.contains("the steel cup was at 71.25") && t.contains("\\label{sec:introduction}") && t.contains("{Pour}"));
    // The file changed behind a confirmed fact: said, not silently swapped.
    let d = Value::Object(run.report.unwrap().data);
    assert!(d["warnings"].to_string().contains("now says 70.00"), "{}", d["warnings"]);
}

#[test]
fn stopping_at_a_pause_and_in_the_middle() {
    let (_d, root) = project();
    let server = serve(Box::new(|a| model(a, &|_| None)));
    // "Stop" at the facts: nothing changes, and the sheet waits.
    let (rt, id) = start(&server, &root, paper(), None);
    wait(&rt, &root, &id, waits_for(FACTS_KIND));
    rt.respond(&id, json!({"approved": false})).unwrap();
    let run = wait(&rt, &root, &id, finished);
    assert_eq!(run.status, RunStatus::Done);
    assert!(run.changeset.is_empty());
    // Going on asks for the facts again without reading everything again.
    let asked = server.asked().len();
    let (rt, id2) = go_on(&server, &root, &id);
    let run = wait(&rt, &root, &id2, waits_for(FACTS_KIND));
    assert_eq!(run.status, RunStatus::AwaitingInput);
    assert_eq!(server.asked().len(), asked);
    // Cancelled while it waits: the state is still there for a third run.
    assert!(rt.cancel(&id2));
    let run = wait(&rt, &root, &id2, finished);
    assert_eq!(run.status, RunStatus::Cancelled);
    assert!(run.checkpoint.is_some());
    let (rt, id3) = go_on(&server, &root, &id2);
    assert_eq!(approve(&rt, &root, &id3).status, RunStatus::AwaitingReview);
}

#[test]
fn only_an_idea_is_enough() {
    let d = tempfile::tempdir().unwrap();
    let root = PathBuf::from(crate::project::create(d.path(), "Idea", crate::templates::Template::Blank).unwrap().path);
    // The writers answer in plain text, without the tool.
    let server = serve(Box::new(|a| match a.role {
        "outline" => text("{\"title\": \"Why cups cool\", \"sections\": [{\"title\": \"Method\"}, {\"title\": \"Results\"}]}"),
        "section" if a.unit == "results" => text(&format!("```latex\n\\section{{Results}}\nThe result is [TBD: measure it]. {FILLER} {FILLER}\n```")),
        "section" => text(&format!("{FILLER} {FILLER} {FILLER}")),
        "literature" => text("Nothing fits."),
        _ => text("Fine."),
    }));
    let (rt, id) = start(&server, &root, json!({"paper": {"idea": "Why do cups cool?"}}), None);
    let run = wait(&rt, &root, &id, waits_for(FACTS_KIND));
    assert_eq!(run.awaiting.as_ref().unwrap()["count"], 0);
    assert!(!server.asked().iter().any(|a| a.starts_with("facts")), "nothing to look through");
    let run = approve(&rt, &root, &id);
    assert_eq!(run.status, RunStatus::AwaitingReview, "{:?}", run.error);
    let t = tex_of(&run, "main.tex");
    assert_eq!(t.matches("\\section{Results}").count(), 1);
    assert!(t.contains("[TBD: measure it]") && !t.contains("```") && !t.contains("\\bibliography{"), "{t}");
    assert_eq!(run.changeset.len(), 1);
    let d = Value::Object(run.report.unwrap().data);
    assert!(d["skipped"].to_string().contains("No related papers"));
}

#[test]
fn the_users_own_text_is_not_replaced_unasked() {
    let (_d, root) = project();
    let own = format!("\\documentclass{{article}}\n\\title{{Mine}}\n\\author{{A. Cook}}\n\\begin{{document}}\n\\maketitle\n{}\n\\end{{document}}\n", "I wrote these words about tea myself. ".repeat(20));
    fs::write(root.join("main.tex"), &own).unwrap();
    let server = serve(Box::new(|a| model(a, &|_| None)));
    let (rt, id) = start(&server, &root, paper(), None);
    let run = approve(&rt, &root, &id);
    assert!(!run.changeset.iter().any(|c| c.file == "main.tex"));
    let t = tex_of(&run, "paper.tex");
    assert!(t.contains("\\author{A. Cook}") && !t.contains("about tea"));
}

#[test]
fn asking_for_another_outline() {
    let (_d, root) = project();
    let server = serve(Box::new(|a| {
        if a.role == "outline" && a.all.contains("The user wants it changed: shorter") {
            return call("c1", "submit_outline", json!({"title": "Short", "sections": ["Method", "Results"]}));
        }
        model(a, &|_| None)
    }));
    let (rt, id) = start(&server, &root, paper(), None);
    wait(&rt, &root, &id, waits_for(FACTS_KIND));
    rt.respond(&id, json!({"approved": true})).unwrap();
    wait(&rt, &root, &id, waits_for(OUTLINE_KIND));
    rt.respond(&id, json!({"approved": false, "again": true, "note": "shorter"})).unwrap();
    let run = wait(&rt, &root, &id, |r| finished(r) || waits_for(OUTLINE_KIND)(r) && r.checkpoint.as_ref().unwrap()["outline"]["title"] == "Short");
    assert_eq!(run.status, RunStatus::AwaitingInput, "{:?}", run.error);
    rt.cancel(&id);
    wait(&rt, &root, &id, finished);
}

#[test]
fn errors_lead_to_their_part() {
    let a = Assembled { text: "a\nb\nc\nd\n".into(), units: vec![("method".into(), 2, 3)] };
    let issue = |file: &str, line: u32| crate::texlog::Issue { severity: Severity::Error, message: "Undefined control sequence".into(), file: Some(file.into()), line: Some(line), ..Default::default() };
    let r = CompileResult {
        status: Status::Failed,
        document: None,
        compiler: None,
        engine: Default::default(),
        pdf_path: None,
        duration_ms: 0,
        issues: vec![issue("./main.tex", 3), issue("./other.sty", 3), issue("./main.tex", 1), issue("./main.tex", 2)],
        hints: Vec::new(),
        log: String::new(),
        output: String::new(),
        rc_ignored: false,
        saved_pdf: None,
    };
    let e = errors_by_unit(&a, &r, "main.tex");
    assert_eq!(e.len(), 1);
    assert_eq!(e[0].0, "method");
    assert_eq!(e[0].1, ["Undefined control sequence (at: c)", "Undefined control sequence (at: b)"]);
}

/// With a real compiler: charts, table, diagram and references compile, and
/// a section with a LaTeX error is mended by its writer.
#[test]
#[ignore = "needs a TeX installation"]
fn a_paper_compiles_and_is_mended() {
    let (_d, root) = project();
    let tools = tempfile::tempdir().unwrap();
    let server = serve(Box::new(|a| {
        model(a, &|a| {
            let mend = a.all.contains("doesn't compile");
            (a.unit == "method").then(|| call("c1", "submit_section", json!({"latex": format!("{}{FILLER}", if mend { "" } else { "\\undefinedthing " })})))
        })
    }));
    let (rt, id) = start(&server, &root, paper(), Some(tools.path().to_path_buf()));
    let until = std::time::Instant::now() + Duration::from_secs(600);
    let long = |what: &dyn Fn(&AgentRun) -> bool| loop {
        let r = rt.get(&root, &id).unwrap();
        if what(&r) {
            return r;
        }
        assert!(std::time::Instant::now() < until, "{:?}", r.progress);
        std::thread::sleep(Duration::from_millis(100));
    };
    long(&waits_for(FACTS_KIND));
    rt.respond(&id, json!({"approved": true})).unwrap();
    long(&waits_for(OUTLINE_KIND));
    rt.respond(&id, json!({"approved": true})).unwrap();
    let run = long(&finished);
    let d = Value::Object(run.report.unwrap().data);
    assert_eq!(d["compile"]["ok"], true, "{}", d["compile"]);
    assert_eq!(d["compile"]["rounds"], 2);
    assert!(!tex_of_changes(&run.changeset).contains("undefinedthing"));
}

fn tex_of_changes(c: &[ChangeEntry]) -> String {
    c.iter().filter_map(|c| c.new_text.clone()).collect()
}
