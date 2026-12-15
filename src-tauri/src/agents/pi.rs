//! Pi as the agent engine (<https://pi.dev>, MIT): it decides when to ask
//! the model, runs the tool calls (several searches at once) and ends the
//! turn. Texo keeps everything that matters for safety on its side:
//!
//! - **Keys and the conversation.** Pi talks to a small server in Texo on
//!   `127.0.0.1` with a token made for this one loop. Texo sends the real
//!   request with the user's key ([`RunCx::ask`]), so every provider,
//!   fallback model, limit and cost count works as without Pi, and the key
//!   never reaches another program.
//! - **Tools.** Pi only has Texo's tools. Each call comes back over the pipe
//!   and runs in Texo ([`RunCx::run_call`]): file changes go to the run's
//!   overlay for review as always. Pi's own file and shell tools are off.
//! - **Nothing of the user's.** Pi starts in an empty folder with its own
//!   settings: no personal instructions, extensions, skills or servers.
//!
//! When Pi can't start or stops midway, Texo's built-in loop carries on with
//! the same conversation.

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc as std_mpsc, Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, Semaphore};
use tokio::task::JoinSet;

use crate::ai::error::AiResult;
use crate::ai::llm::{LlmReply, Msg, ToolCall};

use super::project_env::clean_env;
use super::run_loop::{Asked, Book, Called, LoopEnd, LoopOutcome, LoopSpec, RunCx, Talk, REPEATED};
use super::types::Report;

/// The oldest Node.js Pi runs on.
pub const MIN_NODE: (u32, u32) = (22, 19);
/// Pi processes at once over all runs (each needs about 100 MB of memory).
const MAX_PROCESSES: usize = 4;
/// Pi must send its first request within this time.
const START_TIMEOUT: Duration = Duration::from_secs(45);
/// Pi must do something within this time after an answer or a tool result.
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// While a model thinks, Pi hears something this often.
const KEEP_ALIVE: Duration = Duration::from_secs(10);
/// The name Pi knows for calls to tools that don't exist.
const UNKNOWN: &str = "texo_unknown";

/// Where Pi is. Made once the files were found ([`PiEngine::find`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PiEngine {
    pub node: PathBuf,
    /// Pi's `cli.js`.
    pub cli: PathBuf,
    /// Where each loop gets its own empty folder.
    pub work: PathBuf,
}

/// What the UI shows about the engine.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiStatus {
    /// Pi runs the agents.
    pub ready: bool,
    pub version: Option<String>,
    pub node_version: Option<String>,
    /// Pi came with Texo, but there is no Node.js to run it.
    pub needs_node: bool,
}

/// How [`drive`] ended.
pub enum Ended {
    Outcome(Box<LoopOutcome>),
    /// Pi failed (not the model); the conversation is whole and can go on.
    Broke(String),
}

impl PiEngine {
    /// Pi from Texo's own files, and a Node.js to run it: one Texo
    /// downloaded, or the computer's.
    pub fn find(resources: &Path, tools_dir: &Path, work: &Path) -> Option<PiEngine> {
        let cli = cli_path(resources)?;
        Some(PiEngine { node: find_node(tools_dir)?.0, cli, work: work.to_path_buf() })
    }
}

fn cli_path(resources: &Path) -> Option<PathBuf> {
    let cli = plain(resources).join("pi").join("dist").join("bundle").join("cli.js");
    cli.is_file().then_some(cli)
}

/// `\\?\C:\Texo` as `C:\Texo`. Windows gives the app its own folder in the
/// first form, which older Node.js versions can't start a program from.
fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

pub fn status(resources: &Path, tools_dir: &Path) -> PiStatus {
    let version = cli_path(resources).and_then(|_| {
        let text = std::fs::read_to_string(resources.join("pi").join("package.json")).ok()?;
        serde_json::from_str::<Value>(&text).ok()?.get("version")?.as_str().map(str::to_string)
    });
    let node = find_node(tools_dir);
    PiStatus {
        ready: version.is_some() && node.is_some(),
        needs_node: version.is_some() && node.is_none(),
        node_version: node.map(|(_, v)| v),
        version,
    }
}

/// Where Texo puts the Node.js it downloads.
pub fn own_node(tools_dir: &Path) -> PathBuf {
    tools_dir.join("node").join(if cfg!(windows) { "node.exe" } else { "node" })
}

/// A Node.js new enough for Pi and its version, remembered once found.
pub fn find_node(tools_dir: &Path) -> Option<(PathBuf, String)> {
    static FOUND: Mutex<Option<(PathBuf, String)>> = Mutex::new(None);
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    if found.as_ref().is_some_and(|(p, _)| p.is_file()) {
        return found.clone();
    }
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let path = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default();
    *found = std::iter::once(own_node(tools_dir))
        .chain(path.into_iter().filter(|d| d.is_absolute()).map(|d| d.join(name)))
        .filter(|p| p.is_file())
        .find_map(|p| node_version(&p).map(|v| (p, v)));
    found.clone()
}

/// "24.18.0" when it starts and is new enough.
pub fn node_version(program: &Path) -> Option<String> {
    let off = std::sync::atomic::AtomicBool::new(false);
    let args = ["--version".to_string()];
    let out = super::project_env::run_program(
        program,
        &args,
        &std::env::temp_dir(),
        &clean_env(),
        None,
        Duration::from_secs(20),
        &off,
        &mut |_| {},
    )
    .ok()?;
    if !out.ok() {
        return None;
    }
    good_version(out.output.trim())
}

fn good_version(text: &str) -> Option<String> {
    let v = text.strip_prefix('v')?;
    let mut n = v.split('.').map(|p| p.parse::<u32>().ok());
    let at = (n.next()??, n.next()??);
    (at >= MIN_NODE).then(|| v.to_string())
}

/// Tools that only look something up can run at the same time; everything
/// else keeps the order the model asked for.
fn may_run_together(name: &str) -> bool {
    matches!(
        name,
        "list_files"
            | "read_file"
            | "search"
            | "search_papers"
            | "library_search"
            | "paper_details"
            | "get_bibtex"
            | "verify_citation"
            | "fetch_url"
            | "web_search"
            | "search_sources"
            | "search_datasets"
            | "dataset_details"
            | "collect_page_tables"
    )
}

/// The extension Pi loads: one Pi tool per Texo tool, each answered by Texo
/// over the pipe. The parameters are left open because Texo checks them.
fn bridge(spec: &LoopSpec) -> String {
    let mut tools: Vec<Value> = spec
        .tools
        .iter()
        .map(|t| {
            let s = t.spec();
            json!({"name": s.name, "description": s.description, "together": may_run_together(&s.name)})
        })
        .collect();
    tools.push(json!({"name": UNKNOWN, "description": "Not a tool.", "together": true}));
    format!(
        r#"const tools = {};
export default function (pi) {{
  for (const t of tools) {{
    pi.registerTool({{
      name: t.name,
      label: t.name,
      description: t.description,
      parameters: {{ type: "object", properties: {{}}, additionalProperties: true }},
      ...(t.together ? {{}} : {{ executionMode: "sequential" }}),
      async execute(id, _params, _signal, _onUpdate, ctx) {{
        const answer = await ctx.ui.input("texo-tool", id);
        return {{ content: [{{ type: "text", text: String(answer ?? "") }}], details: {{}} }};
      }},
    }});
  }}
}}
"#,
        Value::Array(tools)
    )
}

fn models(port: u16) -> Value {
    json!({"providers": {"texo": {
        "baseUrl": format!("http://127.0.0.1:{port}/v1"),
        "apiKey": "$TEXO_RUN_TOKEN",
        "api": "openai-completions",
        // Texo shortens long conversations itself, so Pi never needs to.
        "models": [{"id": "texo", "name": "texo", "reasoning": false, "input": ["text"], "contextWindow": 100_000_000, "maxTokens": 8192,
            "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}]
    }}})
}

/// Texo does the retries and knows when to give up.
fn settings() -> Value {
    json!({
        "compaction": {"enabled": false},
        "retry": {"enabled": false, "provider": {"timeoutMs": 3_600_000, "maxRetries": 0}},
        "httpIdleTimeoutMs": 3_600_000
    })
}

/// One folder per loop, removed with it.
struct WorkDir(PathBuf);

impl Drop for WorkDir {
    fn drop(&mut self) {
        // Pi may still be letting go of it.
        let dir = std::mem::take(&mut self.0);
        std::thread::spawn(move || {
            for _ in 0..20 {
                if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        });
    }
}

/// The running process. Dropping it stops Pi and all it started.
struct Process {
    child: Child,
    input: std_mpsc::Sender<String>,
}

impl Process {
    fn start(pi: &PiEngine, dir: &Path, token: &str, lines: mpsc::UnboundedSender<String>) -> std::io::Result<Process> {
        let mut cmd = Command::new(&pi.node);
        cmd.arg(&pi.cli)
            .args(["--mode", "rpc", "--no-session", "--offline", "--provider", "texo", "--model", "texo"])
            .args(["--no-builtin-tools", "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes"])
            .args(["--no-context-files", "--no-approve", "--system-prompt", "Texo fills this in."])
            .arg("--agent-dir")
            .arg(dir)
            .arg("-e")
            .arg(dir.join("bridge.js"))
            .current_dir(dir.join("empty"))
            .env_clear()
            .envs(pi_env(token))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let mut child = cmd.spawn()?;
        let mut stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let stderr = child.stderr.take().expect("piped");
        // What it complains about goes to Texo's own log.
        std::thread::spawn(move || {
            let mut said = 0;
            // Read to the end: a full pipe would stop Pi.
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if said < 5 && line.contains("Error") {
                    said += 1;
                    eprintln!("texo: Pi: {line}");
                }
            }
        });
        let (input, rx) = std_mpsc::channel::<String>();
        std::thread::spawn(move || {
            for line in rx {
                if stdin.write_all(line.as_bytes()).and_then(|()| stdin.write_all(b"\n")).and_then(|()| stdin.flush()).is_err() {
                    return;
                }
            }
        });
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            // Split at LF only: the JSON may hold other line separators.
            while reader.read_until(b'\n', &mut buf).is_ok_and(|n| n > 0) {
                if lines.send(String::from_utf8_lossy(&buf).trim_end().to_string()).is_err() {
                    return;
                }
                buf.clear();
            }
        });
        Ok(Process { child, input })
    }

    fn send(&self, message: &Value) {
        let _ = self.input.send(message.to_string());
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            crate::compile::kill_tree(self.child.id());
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

/// No secrets, no proxy for the local address, nothing that changes Node.
fn pi_env(token: &str) -> BTreeMap<OsString, OsString> {
    let mut env = clean_env();
    env.retain(|k, _| {
        let k = k.to_string_lossy().to_uppercase();
        !k.ends_with("_PROXY") && !k.starts_with("NODE_") && !k.starts_with("PI_") && !k.starts_with("NPM_")
    });
    for (k, v) in [("TEXO_RUN_TOKEN", token), ("PI_OFFLINE", "1"), ("PI_TELEMETRY", "0"), ("NO_PROXY", "127.0.0.1")] {
        env.insert(k.into(), v.into());
    }
    env
}

fn slots() -> Arc<Semaphore> {
    static S: OnceLock<Arc<Semaphore>> = OnceLock::new();
    S.get_or_init(|| Arc::new(Semaphore::new(MAX_PROCESSES))).clone()
}

/// A model request from Pi: the connection to answer on.
type Asking = TcpStream;

/// Reads one HTTP request. Only a chat request with the loop's token gets
/// through; what Pi sends in it isn't used (Texo has the conversation).
async fn read_request(mut s: TcpStream, token: &str) -> Option<Asking> {
    let mut head = Vec::new();
    let mut buf = [0u8; 16 * 1024];
    let end = loop {
        let n = s.read(&mut buf).await.ok().filter(|n| *n > 0)?;
        head.extend_from_slice(&buf[..n]);
        if let Some(i) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if head.len() > 64 * 1024 {
            return None;
        }
    };
    let text = String::from_utf8_lossy(&head[..end]).to_string();
    let header = |name: &str| {
        text.lines().skip(1).find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim().eq_ignore_ascii_case(name).then(|| v.trim().to_string())
        })
    };
    let first = text.lines().next().unwrap_or_default();
    let refuse = if header("authorization").as_deref() != Some(&format!("Bearer {token}")) {
        Some("401 Unauthorized")
    } else if !(first.starts_with("POST ") && first.contains("/chat/completions")) {
        Some("404 Not Found")
    } else {
        None
    };
    if let Some(status) = refuse {
        let _ = s.write_all(format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").as_bytes()).await;
        let _ = s.shutdown().await;
        return None;
    }
    // Read the body to its end; closing with unread data resets the connection.
    let mut left = header("content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0).saturating_sub(head.len() - end);
    while left > 0 {
        let n = s.read(&mut buf).await.ok().filter(|n| *n > 0)?;
        left = left.saturating_sub(n);
    }
    Some(s)
}

/// The answer for Pi, with Texo's own call ids (models repeat theirs).
fn reply_events(reply: &LlmReply, ids: &[(String, ToolCall)], known: &(dyn Fn(&str) -> bool + Sync)) -> String {
    let mut delta = json!({"role": "assistant", "content": reply.text});
    if !ids.is_empty() {
        delta["tool_calls"] = ids
            .iter()
            .enumerate()
            .map(|(i, (id, c))| {
                let name = if known(&c.name) { c.name.as_str() } else { UNKNOWN };
                json!({"index": i, "id": id, "type": "function", "function": {"name": name, "arguments": "{}"}})
            })
            .collect();
    }
    let chunk = |delta: Value, finish: Value| json!({"id": "texo", "object": "chat.completion.chunk", "created": 0, "model": "texo", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]});
    let mut last = chunk(json!({}), json!(if ids.is_empty() { "stop" } else { "tool_calls" }));
    let (i, o) = (reply.usage.input_tokens, reply.usage.output_tokens);
    last["usage"] = json!({"prompt_tokens": i, "completion_tokens": o, "total_tokens": i + o});
    format!("data: {}\n\ndata: {last}\n\ndata: [DONE]\n\n", chunk(delta, Value::Null))
}

/// The calls of the model's latest answer and what came of them.
#[derive(Default)]
struct Turn {
    calls: Vec<(String, ToolCall)>,
    done: HashMap<String, Called>,
}

impl Turn {
    fn complete(&self) -> bool {
        self.done.len() == self.calls.len()
    }

    /// Adds the results to the conversation in the order of the calls.
    fn settle(&mut self, talk: &mut Talk) -> Option<Report> {
        let mut report = None;
        for (id, call) in std::mem::take(&mut self.calls) {
            match self.done.remove(&id) {
                Some(d) => {
                    report = d.report.or(report);
                    talk.messages.push(Msg::tool_result(&call, d.content, !d.ok));
                }
                None => talk.messages.push(Msg::tool_result(&call, "Not run. Call it again if you still need it.", true)),
            }
        }
        self.done.clear();
        report
    }
}

/// Runs one loop on Pi.
pub async fn drive(cx: &RunCx, pi: &PiEngine, spec: &Arc<LoopSpec>, book: &Arc<Mutex<Book>>, talk: &mut Talk) -> AiResult<Ended> {
    let cancel = cx.cancel().clone();
    let slots = slots();
    let _slot = cancel.run(async { slots.acquire().await.map_err(|_| crate::ai::error::AiError::cancelled()) }).await?;
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let broke = |why: String| Ok(Ended::Broke(why));
    let listener = match TcpListener::bind("127.0.0.1:0").await {
        Ok(l) => l,
        Err(e) => return broke(format!("no local address: {e}")),
    };
    let port = match listener.local_addr() {
        Ok(a) => a.port(),
        Err(e) => return broke(format!("no local address: {e}")),
    };
    let dir = WorkDir(pi.work.join(uuid::Uuid::new_v4().simple().to_string()));
    let files = std::fs::create_dir_all(dir.0.join("empty"))
        .and_then(|()| std::fs::write(dir.0.join("models.json"), models(port).to_string()))
        .and_then(|()| std::fs::write(dir.0.join("settings.json"), settings().to_string()))
        .and_then(|()| std::fs::write(dir.0.join("bridge.js"), bridge(spec)));
    if let Err(e) = files {
        return broke(format!("its folder couldn't be written: {e}"));
    }
    let (lines_tx, mut lines) = mpsc::unbounded_channel::<String>();
    let process = match Process::start(pi, &dir.0, &token, lines_tx) {
        Ok(p) => p,
        Err(e) => return broke(format!("it couldn't be started: {e}")),
    };
    let prompt = || process.send(&json!({"type": "prompt", "message": "Go on."}));
    prompt();

    let (asking_tx, mut asking) = mpsc::unbounded_channel::<Asking>();
    // Aborted with the set when this loop ends.
    let mut servers: JoinSet<()> = JoinSet::new();
    servers.spawn(async move {
        while let Ok((s, _)) = listener.accept().await {
            let (tx, token) = (asking_tx.clone(), token.clone());
            tokio::spawn(async move {
                if let Ok(Some(s)) = tokio::time::timeout(Duration::from_secs(30), read_request(s, &token)).await {
                    let _ = tx.send(s);
                }
            });
        }
    });

    let known = |name: &str| spec.tools.iter().any(|t| t.spec().name == name);
    let mut tools: JoinSet<(String, String, AiResult<Called>)> = JoinSet::new();
    let mut turn = Turn::default();
    // The model's final text, once it has answered without tools.
    let mut answer: Option<String> = None;
    let mut started = false;
    loop {
        let patience = if started { IDLE_TIMEOUT } else { START_TIMEOUT };
        let Some(remaining) = cx.shared.remaining() else {
            turn.settle(talk);
            return Ok(Ended::Outcome(Box::new(talk.outcome(LoopEnd::TimeLimit, None))));
        };
        let busy = !tools.is_empty();
        tokio::select! {
            // Stopped by the user: everything ends with this function.
            r = cancel.run(std::future::pending::<AiResult<()>>()) => { r?; }
            _ = tokio::time::sleep(remaining.min(Duration::from_secs(24 * 3600))) => {}
            _ = tokio::time::sleep(patience), if !busy => {
                turn.settle(talk);
                return broke("it stopped answering".into());
            }
            Some(stream) = asking.recv() => {
                started = true;
                if answer.is_some() || !turn.complete() {
                    // Not part of the plan: Pi asks only after all results.
                    drop(stream);
                    continue;
                }
                turn.settle(talk);
                let reply = match ask(cx, spec, book, talk, stream, &mut turn, &known).await? {
                    Asked::Reply(r) => r,
                    Asked::End(end) => return Ok(Ended::Outcome(Box::new(talk.outcome(end, None)))),
                };
                if reply.tool_calls.is_empty() {
                    // `None`: the conversation goes on once Pi has settled.
                    answer = Some(cx.answered(spec, talk, &reply).map_or(String::new(), |t| format!("={t}")));
                    if let Some(text) = answer.as_deref().and_then(|a| a.strip_prefix('=')) {
                        return Ok(Ended::Outcome(Box::new(talk.finished(text.to_string()))));
                    }
                }
            }
            line = lines.recv() => {
                let Some(line) = line else {
                    turn.settle(talk);
                    return broke("it closed".into());
                };
                let Ok(ev) = serde_json::from_str::<Value>(&line) else { continue };
                match ev.get("type").and_then(Value::as_str).unwrap_or_default() {
                    "extension_ui_request" if ev["title"] == "texo-tool" => {
                        let request = ev["id"].as_str().unwrap_or_default().to_string();
                        let id = ev["placeholder"].as_str().unwrap_or_default().to_string();
                        let Some((_, call)) = turn.calls.iter().find(|(i, _)| *i == id).cloned() else {
                            process.send(&json!({"type": "extension_ui_response", "id": request, "value": REPEATED}));
                            continue;
                        };
                        let (cx, spec, book) = (cx.clone(), spec.clone(), book.clone());
                        tools.spawn(async move {
                            let r = cx.run_call(&spec, &book, &call).await;
                            (request, id, r)
                        });
                    }
                    "agent_settled" if answer.take().is_some() => prompt(),
                    "agent_settled" if started => {
                        // It ended its turn although the model wants more.
                        turn.settle(talk);
                        return broke("it ended too early".into());
                    }
                    "response" if ev["success"] == false => {
                        turn.settle(talk);
                        return broke(format!("it refused: {}", super::types::one_line(&ev["error"].to_string(), 200)));
                    }
                    _ => {}
                }
            }
            Some(joined) = tools.join_next(), if busy => {
                let Ok((request, id, result)) = joined else {
                    turn.settle(talk);
                    return broke("a tool crashed".into());
                };
                let called = result?;
                if called.repeated {
                    let name = turn.calls.iter().find(|(i, _)| *i == id).map(|(_, c)| c.name.clone()).unwrap_or_default();
                    turn.done.insert(id, called);
                    turn.settle(talk);
                    return Ok(Ended::Outcome(Box::new(talk.outcome(LoopEnd::LoopGuard(name), None))));
                }
                let text = called.content.clone();
                turn.done.insert(id, called);
                if turn.complete() && turn.done.values().any(|d| d.report.is_some()) {
                    let report = turn.settle(talk);
                    return Ok(Ended::Outcome(Box::new(talk.outcome(LoopEnd::Report, report))));
                }
                process.send(&json!({"type": "extension_ui_response", "id": request, "value": text}));
            }
        }
    }
}

/// Asks the model for Pi and hands it the answer. Pi gets a sign of life
/// while the model thinks.
async fn ask(
    cx: &RunCx,
    spec: &LoopSpec,
    book: &Mutex<Book>,
    talk: &mut Talk,
    mut stream: Asking,
    turn: &mut Turn,
    known: &(dyn Fn(&str) -> bool + Sync),
) -> AiResult<Asked> {
    const HEAD: &str = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-cache\r\nconnection: close\r\n\r\n";
    // Errors writing to Pi show up as Pi going quiet.
    let _ = stream.write_all(HEAD.as_bytes()).await;
    let asked = {
        let mut asking = std::pin::pin!(cx.ask(spec, book, talk));
        loop {
            tokio::select! {
                r = &mut asking => break r?,
                _ = tokio::time::sleep(KEEP_ALIVE) => {
                    let _ = stream.write_all(b": waiting\n\n").await;
                }
            }
        }
    };
    if let Asked::Reply(reply) = &asked {
        turn.calls = reply.tool_calls.iter().enumerate().map(|(i, c)| (format!("texo_{}_{i}", talk.steps), c.clone())).collect();
        turn.done.clear();
        let _ = stream.write_all(reply_events(reply, &turn.calls, known).as_bytes()).await;
        let _ = stream.shutdown().await;
    }
    Ok(asked)
}

/// Pi for the runtime tests when asked (`TEXO_TEST_PI=<folder that has
/// pi/>`): the whole agent test suite then runs on the real Pi.
#[cfg(test)]
pub fn for_tests() -> Option<PiEngine> {
    let resources = PathBuf::from(std::env::var_os("TEXO_TEST_PI")?);
    let work = std::env::temp_dir().join("texo-pi-tests");
    // As the app gets it from Windows.
    let resources = resources.canonicalize().unwrap_or(resources);
    Some(PiEngine::find(&resources, &work, &work).expect("TEXO_TEST_PI has no usable Pi or there is no Node.js"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_gets_a_plain_path() {
        assert_eq!(plain(Path::new(r"\\?\C:\Program Files\Texo")), Path::new(r"C:\Program Files\Texo"));
        for same in [r"C:\Texo", "/usr/lib/texo", r"\\?\UNC\server\texo"] {
            assert_eq!(plain(Path::new(same)), Path::new(same));
        }
    }

    #[test]
    fn only_new_enough_node_is_used() {
        assert_eq!(good_version("v24.18.0").as_deref(), Some("24.18.0"));
        assert_eq!(good_version("v22.19.0").as_deref(), Some("22.19.0"));
        assert_eq!(good_version("v22.18.9"), None);
        assert_eq!(good_version("v18.20.1"), None);
        assert_eq!(good_version("24.1.0"), None);
    }

    #[test]
    fn pi_gets_no_secrets_and_no_proxy() {
        let env = pi_env("tok");
        assert_eq!(env.get(&OsString::from("TEXO_RUN_TOKEN")), Some(&OsString::from("tok")));
        assert!(env.keys().all(|k| {
            let k = k.to_string_lossy().to_uppercase();
            k == "NO_PROXY" || (!k.ends_with("_PROXY") && !k.starts_with("NODE_") && !k.contains("API_KEY"))
        }));
    }

    #[tokio::test]
    async fn the_local_server_needs_the_token() {
        async fn send(request: String) -> (bool, String) {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = l.local_addr().unwrap();
            let client = tokio::spawn(async move {
                let mut c = TcpStream::connect(addr).await.unwrap();
                c.write_all(request.as_bytes()).await.unwrap();
                let mut got = String::new();
                let _ = c.read_to_string(&mut got).await;
                got
            });
            let (s, _) = l.accept().await.unwrap();
            let ok = read_request(s, "good").await.is_some();
            (ok, client.await.unwrap())
        }
        let req = |line: &str, token: &str| format!("{line} HTTP/1.1\r\nAuthorization: Bearer {token}\r\nContent-Length: 2\r\n\r\n{{}}");
        assert!(send(req("POST /v1/chat/completions", "good")).await.0);
        let (ok, got) = send(req("POST /v1/chat/completions", "bad")).await;
        assert!(!ok && got.starts_with("HTTP/1.1 401"), "{got}");
        let (ok, got) = send(req("GET /v1/models", "good")).await;
        assert!(!ok && got.starts_with("HTTP/1.1 404"), "{got}");
    }
}
