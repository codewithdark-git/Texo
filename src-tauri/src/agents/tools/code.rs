//! Tools that run programs in the project's own Python environment
//! ([`crate::agents::project_env`]): `run_python`, `install_packages`, and
//! `keep_file` to bring a result into the project.
//!
//! Programs run in the run's private copy of the project, with the changes
//! made so far. What they write stays there until `keep_file` puts a text
//! file into the run's changes, where the user reviews it like any other.
//! The tools are only offered when the user allowed it for the project.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::agents::project_env::{self, CodeEnv, Ended, ProjectEnv, RunOutput, INSTALL_TIMEOUT, RUN_TIMEOUT};
use crate::agents::types::{cap, one_line, text_hash, ProgressUpdate};
use crate::ai::llm::ToolSpec;
use crate::error::{AppError, AppResult};

use super::build::{mirror, shadow_root};
use super::registry::{BoxFut, Tool, ToolCx, ToolOutput};

pub const RUN_PYTHON: &str = "run_python";
pub const INSTALL_PACKAGES: &str = "install_packages";
pub const KEEP_FILE: &str = "keep_file";
pub const NAMES: &[&str] = &[RUN_PYTHON, INSTALL_PACKAGES, KEEP_FILE];

/// Output the model gets back of one program.
const SHOWN: usize = 10_000;
const MAX_CODE: usize = 100_000;
const MAX_KEPT: u64 = 2 * 1024 * 1024;

/// The run's private working copy for programs.
#[derive(Clone)]
pub struct CodeState {
    pub env: CodeEnv,
    dir: PathBuf,
    /// The text last written per file, so a file a program changed isn't
    /// put back on the next run. `None` until the copy is made.
    synced: Arc<Mutex<Option<HashMap<String, String>>>>,
}

impl CodeState {
    pub fn new(run_id: &str, env: CodeEnv) -> Self {
        CodeState { env, dir: shadow_root().join(format!("{run_id}-code")), synced: Arc::default() }
    }

    pub fn cleanup(&self) {
        let _ = fs::remove_dir_all(&self.dir);
    }

    /// Makes the copy, or brings the run's newest changes into it.
    fn sync(&self, root: &Path, files: &[(String, Option<String>)]) -> AppResult<()> {
        let mut synced = self.synced.lock().unwrap_or_else(|e| e.into_inner());
        if synced.is_none() {
            self.cleanup();
            mirror(root, &self.dir)?;
        }
        let known = synced.get_or_insert_with(HashMap::new);
        for (rel, text) in files {
            let hash = text_hash(text.as_deref());
            if known.get(rel) == Some(&hash) {
                continue;
            }
            let dest = self.dir.join(rel);
            match text {
                Some(t) => {
                    if let Some(p) = dest.parent() {
                        fs::create_dir_all(p)?;
                    }
                    fs::write(&dest, t)?;
                }
                None => {
                    let _ = fs::remove_file(&dest);
                }
            }
            known.insert(rel.clone(), hash);
        }
        Ok(())
    }

    /// The text of a file a program made, by its path in the copy.
    fn read(&self, rel: &str) -> AppResult<String> {
        let path = crate::fsops::resolve(&self.dir, rel)?;
        // A link a program made could lead anywhere.
        let real = path.canonicalize().map_err(|_| AppError::msg(format!("There is no file {rel} in the working copy.")))?;
        if !real.starts_with(self.dir.canonicalize()?) || !real.is_file() {
            return Err(AppError::msg(format!("{rel} isn't a file in the working copy.")));
        }
        if fs::metadata(&real)?.len() > MAX_KEPT {
            return Err(AppError::msg(format!("{rel} is larger than 2 MB. Write a smaller file (a summary, fewer rows).")));
        }
        // Programs write the line ends of the computer they run on.
        String::from_utf8(fs::read(&real)?).map(|t| t.replace("\r\n", "\n"))
            .map_err(|_| AppError::msg(format!("{rel} isn't a text file. Only text can be kept: write the numbers as CSV and draw them with pgfplots.")))
    }
}

/// Name and time of every file, to say what a program made.
fn listing(dir: &Path) -> HashMap<String, (u64, Option<std::time::SystemTime>)> {
    walkdir::WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| e.file_name() != ".texo" && e.file_name() != "__pycache__")
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .take(crate::history::walk::MAX_FILES)
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let rel = e.path().strip_prefix(dir).ok()?;
            Some((crate::project::to_slash(rel), (m.len(), m.modified().ok())))
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeTool {
    RunPython,
    InstallPackages,
    KeepFile,
}

impl CodeTool {
    pub fn from_name(name: &str) -> Option<CodeTool> {
        Some(match name {
            RUN_PYTHON => CodeTool::RunPython,
            INSTALL_PACKAGES => CodeTool::InstallPackages,
            KEEP_FILE => CodeTool::KeepFile,
            _ => return None,
        })
    }

    async fn run(self, cx: &ToolCx, args: &Value) -> Result<ToolOutput, ToolOutput> {
        let app = |e: AppError| ToolOutput::err(e.to_string());
        let code = cx.code.clone().ok_or_else(|| ToolOutput::err("The user hasn't allowed this project's agents to run code."))?;
        let text = |k: &str| args.get(k).and_then(Value::as_str).map(str::to_string).filter(|t| !t.trim().is_empty());
        match self {
            CodeTool::RunPython => {
                let source = text("code").ok_or_else(|| ToolOutput::err("`code` is required."))?;
                if source.len() > MAX_CODE {
                    return Err(ToolOutput::err("That program is too long."));
                }
                let limit = args.get("minutes").and_then(Value::as_u64).map_or(RUN_TIMEOUT, |m| Duration::from_secs(60 * m.clamp(1, 30)));
                let first = source.lines().map(str::trim).find_map(|l| l.strip_prefix('#')).map(|c| one_line(c.trim(), 80)).unwrap_or_default();
                let files = cx.overlay().shadow_files();
                let (root, progress) = (cx.root.clone(), cx.progress.clone());
                let (out, made) = project_env::blocking(&cx.cancel, move |stop| -> AppResult<_> {
                    code.env.ready(&stop)?;
                    code.sync(&root, &files)?;
                    let before = listing(&code.dir);
                    let env = &code.env.env;
                    let mut say = throttled(progress);
                    // From a pipe: no script file ends up in the copy.
                    let out = project_env::run_program(&env.python(), &["-".into()], &code.dir, &env.vars(), Some(&source), limit, &stop, &mut say)?;
                    let mut made: Vec<String> = listing(&code.dir).into_iter().filter(|(k, v)| before.get(k) != Some(v)).map(|(k, _)| k).collect();
                    made.sort();
                    Ok((out, made))
                })
                .await
                .ok_or_else(|| ToolOutput::err("Something went wrong inside Texo."))?
                .map_err(app)?;
                let mut s = format!("{}\n{}", ended(&out), cap(&out.output, SHOWN));
                if !made.is_empty() {
                    let more = made.len().saturating_sub(20);
                    s.push_str(&format!("\nFiles written in the working copy: {}", made[..made.len().min(20)].join(", ")));
                    if more > 0 {
                        s.push_str(&format!(" and {more} more"));
                    }
                    s.push_str(". They are not in the project yet: use keep_file for each text file the project needs.");
                }
                let what = if first.is_empty() { "Ran Python".to_string() } else { format!("Ran Python: {first}") };
                Ok(if out.ok() {
                    ToolOutput::ok(s, what)
                } else {
                    ToolOutput { ok: false, summary: format!("{what} ({})", ended(&out).to_lowercase().trim_end_matches('.')), content: s, control: None, data: None }
                })
            }
            CodeTool::InstallPackages => {
                let names: Vec<String> = match args.get("packages") {
                    Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
                    Some(Value::String(s)) => s.split_whitespace().map(str::to_string).collect(),
                    _ => Vec::new(),
                };
                let names = project_env::package_names(&names).map_err(app)?;
                let (list, progress) = (names.clone(), cx.progress.clone());
                let out = project_env::blocking(&cx.cancel, move |stop| -> AppResult<RunOutput> {
                    code.env.ready(&stop)?;
                    install(&code.env.env, &list, &stop, &mut throttled(progress))
                })
                .await
                .ok_or_else(|| ToolOutput::err("Something went wrong inside Texo."))?
                .map_err(app)?;
                let list = names.join(", ");
                if out.ok() {
                    Ok(ToolOutput::ok(format!("Installed {list} in the project's environment."), format!("Installed {list}")))
                } else {
                    Err(ToolOutput::err(format!("{list} couldn't be installed. {}\n{}", ended(&out), cap(&tail(&out.output, 3000), 3000))))
                }
            }
            CodeTool::KeepFile => {
                let from = text("path").ok_or_else(|| ToolOutput::err("`path` is required."))?;
                let to = text("save_as").unwrap_or_else(|| from.clone());
                let reason = text("reason").unwrap_or_else(|| "Made by a program the agent ran".into());
                let rel = from.trim().replace('\\', "/");
                let body = tokio::task::spawn_blocking(move || code.read(&rel)).await.map_err(|_| ToolOutput::err("Something went wrong inside Texo."))?.map_err(app)?;
                let file = cx.overlay().write(to.trim(), &body, &reason).map_err(app)?;
                Ok(ToolOutput::ok(format!("{file} is now part of your changes ({} characters). The user reviews it.", body.len()), format!("Kept {file}")))
            }
        }
    }
}

/// Installs once at a time per computer: pip runs don't mix.
pub fn install(env: &ProjectEnv, names: &[String], stop: &std::sync::atomic::AtomicBool, say: &mut dyn FnMut(&str)) -> AppResult<RunOutput> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    debug_assert!(INSTALL_TIMEOUT > RUN_TIMEOUT);
    env.install(names, stop, say)
}

/// Shows the latest line of a program on the task page.
fn throttled(progress: Option<super::registry::ProgressFn>) -> impl FnMut(&str) {
    move |line: &str| {
        if let (Some(f), false) = (&progress, line.trim().is_empty()) {
            f(ProgressUpdate::Detail(line.trim().to_string()));
        }
    }
}

fn ended(out: &RunOutput) -> String {
    let secs = out.ms as f64 / 1000.0;
    match out.ended {
        Ended::Exit(0) => format!("Finished in {secs:.1} s."),
        Ended::Exit(n) => format!("Failed (exit code {n}) after {secs:.1} s."),
        Ended::Timeout => format!("Stopped after {secs:.0} s: it took too long."),
        Ended::Stopped => "Stopped.".into(),
    }
}

fn tail(s: &str, max: usize) -> String {
    let skip = s.chars().count().saturating_sub(max);
    s.chars().skip(skip).collect()
}

impl Tool for CodeTool {
    fn spec(&self) -> ToolSpec {
        let (name, description, parameters) = match self {
            CodeTool::RunPython => (
                RUN_PYTHON,
                "Run a Python program in the project's own environment, in a private copy of the project (so read data files by their project path). Print what you need to know. Start with a comment that says what it does.",
                json!({"type": "object", "properties": {
                    "code": {"type": "string", "description": "The whole program"},
                    "minutes": {"type": "integer", "description": "Time limit, 1-30 (default 5)"}}, "required": ["code"]}),
            ),
            CodeTool::InstallPackages => (
                INSTALL_PACKAGES,
                "Install Python packages from PyPI in the project's environment, by name (e.g. numpy, pandas).",
                json!({"type": "object", "properties": {"packages": {"type": "array", "items": {"type": "string"}}}, "required": ["packages"]}),
            ),
            CodeTool::KeepFile => (
                KEEP_FILE,
                "Put a text file that your program wrote (CSV, .tex, .txt …) into the project. The user reviews it like your other changes.",
                json!({"type": "object", "properties": {
                    "path": {"type": "string", "description": "The file in the working copy"},
                    "save_as": {"type": "string", "description": "Where it goes in the project (default: the same path)"},
                    "reason": {"type": "string", "description": "Short reason, shown to the user in review"}}, "required": ["path"]}),
            ),
        };
        ToolSpec { name: name.into(), description: description.into(), parameters }
    }

    fn read_only(&self) -> bool {
        *self != CodeTool::KeepFile
    }

    fn call<'a>(&'a self, cx: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move { self.run(cx, args).await.unwrap_or_else(|e| e) })
    }
}
