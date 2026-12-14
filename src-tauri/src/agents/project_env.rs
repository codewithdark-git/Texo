//! A project's own environment: a Python virtual environment where its
//! agents run their code, several at a time.
//!
//! - One environment per project, in Texo's data folder (not inside the
//!   project: project folders are synced, zipped and shared).
//! - Every run works in its own private copy of the project, so agents that
//!   run at the same time don't get in each other's way.
//! - It keeps projects apart from each other, it is not a security wall: a
//!   program an agent runs can do what the user can. So nothing runs until
//!   the user allows it for the project ([`crate::settings::Settings::allows_code`]),
//!   and programs get an environment without keys and tokens ([`clean_env`]).

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// The oldest Python Texo makes environments with.
pub const MIN_PYTHON: (u32, u32) = (3, 10);
/// Output kept of one program (the end matters most: that's where errors are).
pub const MAX_OUTPUT: usize = 60_000;
/// Longest a program may run when the caller doesn't say.
pub const RUN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const INSTALL_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// At most this many packages in one request.
pub const MAX_PACKAGES: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Python {
    pub program: PathBuf,
    /// Arguments before any others (`-3` for the Windows launcher).
    pub args: Vec<String>,
    pub version: String,
}

/// What the UI shows about a project's environment.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvStatus {
    /// The environment exists and its Python starts.
    pub ready: bool,
    pub python: Option<String>,
    pub path: Option<String>,
    /// A Python to make one with was found on this computer.
    pub can_create: bool,
    /// The user lets this project's agents run code.
    pub allowed: bool,
    pub packages: Vec<Package>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Package {
    pub name: String,
    pub version: String,
}

/// A project's environment on disk (it may not exist yet).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectEnv {
    pub dir: PathBuf,
}

/// How a program ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ended {
    Exit(i32),
    Timeout,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunOutput {
    pub ended: Ended,
    pub output: String,
    pub ms: u64,
}

impl RunOutput {
    pub fn ok(&self) -> bool {
        self.ended == Ended::Exit(0)
    }
}

impl ProjectEnv {
    /// The environment of the project at `root`; `data_dir` is Texo's data
    /// folder.
    pub fn of(data_dir: &Path, root: &Path) -> ProjectEnv {
        let mut key = root.to_string_lossy().trim_end_matches(['/', '\\']).to_string();
        // Windows takes both slashes and ignores capitals; elsewhere they tell folders apart.
        if cfg!(windows) {
            key = key.replace('\\', "/").to_lowercase();
        }
        let hash = super::types::text_hash(Some(&key));
        let name: String = root
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).take(16).collect())
            .unwrap_or_default();
        ProjectEnv { dir: data_dir.join("envs").join(format!("{name}-{}", &hash[..12])) }
    }

    /// Where the environment's programs are.
    pub fn bin(&self) -> PathBuf {
        self.dir.join(if cfg!(windows) { "Scripts" } else { "bin" })
    }

    pub fn python(&self) -> PathBuf {
        self.bin().join(if cfg!(windows) { "python.exe" } else { "python" })
    }

    pub fn exists(&self) -> bool {
        self.python().is_file() && self.dir.join("pyvenv.cfg").is_file()
    }

    /// The environment variables of a program run in it.
    pub fn vars(&self) -> BTreeMap<OsString, OsString> {
        let mut vars = clean_env();
        let path = vars.iter().find(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case("path")).map(|(k, v)| (k.clone(), v.clone()));
        let old = path.as_ref().map(|(_, v)| v.clone()).unwrap_or_default();
        if let Some((k, _)) = path {
            vars.remove(&k);
        }
        let all = std::iter::once(self.bin()).chain(std::env::split_paths(&old));
        if let Ok(joined) = std::env::join_paths(all) {
            vars.insert("PATH".into(), joined);
        }
        vars.insert("VIRTUAL_ENV".into(), self.dir.clone().into());
        for (k, v) in [
            ("PYTHONUTF8", "1"),
            ("PYTHONUNBUFFERED", "1"),
            ("PYTHONDONTWRITEBYTECODE", "1"),
            // Plots go to files; there is no window to show them in.
            ("MPLBACKEND", "Agg"),
            ("PIP_DISABLE_PIP_VERSION_CHECK", "1"),
            ("PIP_NO_INPUT", "1"),
            ("NoDefaultCurrentDirectoryInExePath", "1"),
        ] {
            vars.insert(k.into(), v.into());
        }
        vars
    }

    /// Makes the environment when it isn't there. Blocking.
    pub fn create(&self, python: &Python, cancel: &AtomicBool) -> AppResult<()> {
        let _one = making().lock().unwrap_or_else(|e| e.into_inner());
        if self.exists() {
            return Ok(());
        }
        // Left by an attempt that was cut short.
        let _ = std::fs::remove_dir_all(&self.dir);
        if let Some(parent) = self.dir.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut args = python.args.clone();
        args.extend(["-m".into(), "venv".into(), self.dir.to_string_lossy().into_owned()]);
        let vars = clean_env();
        let out = run_program(&python.program, &args, &std::env::temp_dir(), &vars, None, INSTALL_TIMEOUT, cancel, &mut |_| {})?;
        if !out.ok() || !self.exists() {
            let _ = std::fs::remove_dir_all(&self.dir);
            return Err(match out.ended {
                Ended::Stopped => AppError::msg("Stopped."),
                _ => AppError::msg(format!("Python couldn't make the project's environment. {}", last_line(&out.output)).trim_end().to_string()),
            });
        }
        Ok(())
    }

    /// Installs packages from PyPI. Blocking.
    pub fn install(&self, names: &[String], cancel: &AtomicBool, on_line: &mut dyn FnMut(&str)) -> AppResult<RunOutput> {
        let names = package_names(names)?;
        let mut args: Vec<String> = ["-m", "pip", "install", "--no-input", "--progress-bar", "off"].iter().map(|s| s.to_string()).collect();
        args.extend(names);
        run_program(&self.python(), &args, &self.dir, &self.vars(), None, INSTALL_TIMEOUT, cancel, on_line)
    }

    /// What is installed, without pip itself.
    pub fn packages(&self) -> Vec<Package> {
        if !self.exists() {
            return Vec::new();
        }
        let args: Vec<String> = ["-m", "pip", "list", "--format", "json"].iter().map(|s| s.to_string()).collect();
        let off = AtomicBool::new(false);
        let Ok(out) = run_program(&self.python(), &args, &self.dir, &self.vars(), None, Duration::from_secs(60), &off, &mut |_| {}) else {
            return Vec::new();
        };
        out.output
            .lines()
            .find_map(|l| serde_json::from_str::<Vec<Package>>(l.trim()).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|p| !matches!(p.name.as_str(), "pip" | "setuptools" | "wheel"))
            .collect()
    }

    pub fn remove(&self) -> AppResult<()> {
        match std::fs::remove_dir_all(&self.dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(AppError::msg(
                "The environment is in use, so it couldn't be removed. Stop the project's tasks and try again.",
            )),
            _ => Ok(()),
        }
    }
}

/// One environment is made at a time (two tasks may want the same one).
fn making() -> &'static Mutex<()> {
    static M: OnceLock<Mutex<()>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(()))
}

fn last_line(text: &str) -> String {
    super::types::one_line(text.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or(""), 300)
}

/// Plain PyPI names, with a version if asked (`numpy`, `pandas>=2`). No
/// addresses, files or options: those could bring in code from anywhere.
pub fn package_names(names: &[String]) -> AppResult<Vec<String>> {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    let re = R.get_or_init(|| {
        regex::Regex::new(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?(?:\[[A-Za-z0-9,._-]+\])?(?:(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9.*+!_-]+(?:,(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9.*+!_-]+)*)?$")
            .expect("regex")
    });
    let names: Vec<String> = names.iter().map(|n| n.split_whitespace().collect::<String>()).filter(|n| !n.is_empty()).collect();
    if names.is_empty() {
        return Err(AppError::msg("Name at least one package."));
    }
    if names.len() > MAX_PACKAGES {
        return Err(AppError::msg(format!("That's too many packages at once (at most {MAX_PACKAGES}).")));
    }
    match names.iter().find(|n| !re.is_match(n)) {
        Some(bad) => Err(AppError::msg(format!("\"{bad}\" isn't a plain package name. Only packages from PyPI can be installed, by name."))),
        None => Ok(names),
    }
}

/// A variable that may hold a secret, by its name.
fn secret_name(name: &str) -> bool {
    let n = name.to_uppercase();
    ["KEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "AUTH", "COOKIE", "SESSION", "DSN", "CONNECTION_STRING"]
        .iter()
        .any(|w| n.contains(w))
}

/// The user's environment variables without secrets, and without another
/// Python environment's settings.
pub fn clean_env() -> BTreeMap<OsString, OsString> {
    std::env::vars_os()
        .filter(|(k, v)| {
            let k = k.to_string_lossy();
            // An address with a name and password in it (a proxy, a package index).
            let v = v.to_string_lossy();
            let holds_login = v.contains("://") && v.split("://").nth(1).is_some_and(|r| r.split('/').next().is_some_and(|h| h.contains('@')));
            !secret_name(&k) && !holds_login && !k.starts_with("PYTHON") && !k.starts_with("PIP_") && !k.starts_with("CONDA") && k != "VIRTUAL_ENV"
        })
        .collect()
}

/// The newest usable Python on this computer, remembered once found.
pub fn find_python(tools_dir: &Path) -> Option<Python> {
    static FOUND: Mutex<Option<Python>> = Mutex::new(None);
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    if found.as_ref().is_some_and(|p| p.program.is_file()) {
        return found.clone();
    }
    *found = search_python(tools_dir);
    found.clone()
}

fn search_python(tools_dir: &Path) -> Option<Python> {
    let mut seen: Vec<PathBuf> = Vec::new();
    let names: &[&str] = if cfg!(windows) { &["py.exe", "python.exe", "python3.exe"] } else { &["python3", "python"] };
    let dirs: Vec<PathBuf> = [tools_dir.join("python"), tools_dir.join("python").join("bin")]
        .into_iter()
        .chain(std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default())
        .collect();
    for name in names {
        for dir in &dirs {
            let program = dir.join(name);
            // Windows puts a "python.exe" there that only opens the Store.
            let store = cfg!(windows) && dir.to_string_lossy().to_lowercase().contains("windowsapps");
            if store || !program.is_file() || seen.contains(&program) {
                continue;
            }
            seen.push(program.clone());
            let args: Vec<String> = if *name == "py.exe" { vec!["-3".into()] } else { Vec::new() };
            if let Some(version) = python_version(&program, &args) {
                return Some(Python { program, args, version });
            }
        }
    }
    None
}

/// "3.13.1" when it starts, is new enough and can make environments.
fn python_version(program: &Path, args: &[String]) -> Option<String> {
    let mut a = args.to_vec();
    a.extend(["-c".into(), "import sys, venv, ensurepip; print('%d.%d.%d' % sys.version_info[:3])".into()]);
    let off = AtomicBool::new(false);
    let out = run_program(program, &a, &std::env::temp_dir(), &clean_env(), None, Duration::from_secs(20), &off, &mut |_| {}).ok()?;
    if !out.ok() {
        return None;
    }
    parse_version(&out.output)
}

fn parse_version(text: &str) -> Option<String> {
    let v = text.lines().map(str::trim).find(|l| l.starts_with(|c: char| c.is_ascii_digit()))?;
    let mut n = v.split('.').map(|p| p.parse::<u32>().ok());
    let at = (n.next()??, n.next()??);
    (at >= MIN_PYTHON).then(|| v.to_string())
}

/// Runs a program to its end, a limit or a stop, and keeps what it printed
/// (both streams in the order they came). Everything it started ends with it.
#[allow(clippy::too_many_arguments)]
pub fn run_program(
    program: &Path,
    args: &[String],
    cwd: &Path,
    vars: &BTreeMap<OsString, OsString>,
    stdin: Option<&str>,
    timeout: Duration,
    cancel: &AtomicBool,
    on_line: &mut dyn FnMut(&str),
) -> AppResult<RunOutput> {
    let started = Instant::now();
    let mut cmd = Command::new(program);
    cmd.args(args).current_dir(cwd).env_clear().envs(vars).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() });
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
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::msg(format!("{} couldn't be started: {e}", program.file_name().unwrap_or_default().to_string_lossy())))?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        use std::io::Write;
        let text = text.to_string();
        std::thread::spawn(move || {
            let _ = pipe.write_all(text.as_bytes());
        });
    }
    let (tx, rx) = mpsc::channel::<String>();
    read_lines(Box::new(child.stdout.take().expect("piped")), tx.clone());
    read_lines(Box::new(child.stderr.take().expect("piped")), tx);
    let mut kept = Tail::default();
    let ended = loop {
        while let Ok(line) = rx.recv_timeout(Duration::from_millis(40)) {
            on_line(&line);
            kept.push(&line);
            if cancel.load(Ordering::SeqCst) || started.elapsed() > timeout {
                break;
            }
        }
        if let Some(status) = child.try_wait()? {
            break Ended::Exit(status.code().unwrap_or(-1));
        }
        let stop = cancel.load(Ordering::SeqCst);
        if stop || started.elapsed() > timeout {
            crate::compile::kill_tree(child.id());
            let _ = child.kill();
            let _ = child.wait();
            break if stop { Ended::Stopped } else { Ended::Timeout };
        }
    };
    // What was still in the pipes. A program left in the background may keep
    // them open, so don't wait for the end of the streams.
    let until = Instant::now() + Duration::from_millis(500);
    while let Ok(line) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
        on_line(&line);
        kept.push(&line);
    }
    Ok(RunOutput { ended, output: kept.text(), ms: started.elapsed().as_millis() as u64 })
}

fn read_lines(stream: Box<dyn Read + Send>, tx: mpsc::Sender<String>) {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            // One endless line must not fill the memory.
            match (&mut reader).take(256 * 1024).read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => return,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim_end_matches(['\n', '\r']).to_string();
                    if tx.send(line).is_err() {
                        return;
                    }
                }
            }
        }
    });
}

/// The start and the end of a long output.
#[derive(Default)]
struct Tail {
    head: String,
    tail: std::collections::VecDeque<String>,
    tail_len: usize,
    dropped: usize,
}

impl Tail {
    fn push(&mut self, line: &str) {
        let head_max = MAX_OUTPUT / 4;
        if self.tail.is_empty() && self.head.len() + line.len() < head_max {
            self.head.push_str(line);
            self.head.push('\n');
            return;
        }
        let line = if line.len() > MAX_OUTPUT / 2 { super::types::cap(line, MAX_OUTPUT / 8) } else { line.to_string() };
        self.tail_len += line.len() + 1;
        self.tail.push_back(line);
        while self.tail_len > MAX_OUTPUT - head_max {
            let Some(old) = self.tail.pop_front() else { break };
            self.tail_len -= old.len() + 1;
            self.dropped += 1;
        }
    }

    fn text(self) -> String {
        let mut s = self.head;
        if self.dropped > 0 {
            s.push_str(&format!("[… {} lines left out …]\n", self.dropped));
        }
        for l in self.tail {
            s.push_str(&l);
            s.push('\n');
        }
        s
    }
}

/// What a run needs to run programs; `None` in the run's environment when
/// the user hasn't allowed it for the project.
#[derive(Debug, Clone)]
pub struct CodeEnv {
    pub env: ProjectEnv,
    pub tools_dir: PathBuf,
}

impl CodeEnv {
    /// Makes the environment when a tool first needs it.
    pub fn ready(&self, cancel: &AtomicBool) -> AppResult<()> {
        if self.env.exists() {
            return Ok(());
        }
        let python = find_python(&self.tools_dir).ok_or_else(|| {
            AppError::msg("There is no Python on this computer, so this project has no environment to run code in. Tell the user to set it up in Settings, Project environment.")
        })?;
        self.env.create(&python, cancel)
    }
}

/// Bridges a run's cancel switch to the flag blocking code watches.
pub async fn blocking<T: Send + 'static>(
    cancel: &crate::ai::http::Cancel,
    f: impl FnOnce(Arc<AtomicBool>) -> T + Send + 'static,
) -> Option<T> {
    /// Also stops the work when nobody waits for it any more.
    struct StopOnDrop(Arc<AtomicBool>);
    impl Drop for StopOnDrop {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }
    let flag = Arc::new(AtomicBool::new(false));
    let f2 = flag.clone();
    let _stop = StopOnDrop(flag.clone());
    let mut task = tokio::task::spawn_blocking(move || f(f2));
    loop {
        tokio::select! {
            r = &mut task => return r.ok(),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {
                if cancel.is_cancelled() {
                    flag.store(true, Ordering::SeqCst);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn off() -> AtomicBool {
        AtomicBool::new(false)
    }

    #[test]
    fn projects_have_their_own_folder() {
        let data = Path::new("/data");
        let a = ProjectEnv::of(data, Path::new("/papers/Cooling"));
        assert_eq!(a, ProjectEnv::of(data, Path::new("/papers/Cooling/")), "the same project, written differently");
        assert_eq!(a == ProjectEnv::of(data, Path::new("\\Papers\\cooling")), cfg!(windows));
        assert_eq!(a == ProjectEnv::of(data, Path::new("/papers/cooling")), cfg!(windows), "capitals matter outside Windows");
        let b = ProjectEnv::of(data, Path::new("/other/Cooling"));
        assert_ne!(a, b);
        assert!(a.dir.starts_with("/data/envs") && !a.exists());
        assert!(b.dir.to_string_lossy().contains("cooling-"));
    }

    #[test]
    fn only_plain_package_names_are_installed() {
        let ok = |n: &str| package_names(&[n.to_string()]).is_ok();
        for good in ["numpy", "scikit-learn", "pandas>=2", "pandas >= 2.1, <3", "uvicorn[standard]", "matplotlib==3.9.*"] {
            assert!(ok(good), "{good}");
        }
        for bad in ["--index-url=http://x", "-r req.txt", "git+https://x/y", "https://x/a.whl", "./local", "../x", "a;rm", "a b@c", "", "pkg @ file:///x"] {
            assert!(!ok(bad), "{bad}");
        }
        assert!(package_names(&vec!["a1".to_string(); 21]).is_err());
    }

    #[test]
    fn programs_get_no_secrets() {
        for s in ["OPENAI_API_KEY", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "DB_PASSWORD", "nvidia_api_key", "SSH_AUTH_SOCK"] {
            assert!(secret_name(s), "{s}");
        }
        for s in ["PATH", "SYSTEMROOT", "TEMP", "USERPROFILE", "LANG", "HOME"] {
            assert!(!secret_name(s), "{s}");
        }
        assert!(clean_env().keys().all(|k| !secret_name(&k.to_string_lossy())));
    }

    #[test]
    fn versions_are_read_and_old_ones_refused() {
        assert_eq!(parse_version("3.13.1\r\n").as_deref(), Some("3.13.1"));
        assert_eq!(parse_version("warning\n3.10.0"), Some("3.10.0".into()));
        assert_eq!(parse_version("3.9.7"), None);
        assert_eq!(parse_version("Python was not found"), None);
    }

    #[test]
    fn long_output_keeps_its_start_and_its_end() {
        let mut t = Tail::default();
        for i in 0..20_000 {
            t.push(&format!("line {i}"));
        }
        let s = t.text();
        assert!(s.len() <= MAX_OUTPUT + 100, "{}", s.len());
        assert!(s.starts_with("line 0\n") && s.ends_with("line 19999\n") && s.contains("lines left out"));
    }

    /// Needs a Python on the computer (skipped without one).
    #[test]
    fn an_environment_is_made_used_and_removed() {
        let d = tempfile::tempdir().unwrap();
        let Some(py) = find_python(d.path()) else {
            eprintln!("skipped: no Python here");
            return;
        };
        let root = d.path().join("my paper");
        std::fs::create_dir_all(&root).unwrap();
        let env = ProjectEnv::of(d.path(), &root);
        env.create(&py, &off()).unwrap();
        assert!(env.exists());
        let run = |code: &str, t: Duration, stop: &AtomicBool| {
            run_program(&env.python(), &["-c".into(), code.into()], &root, &env.vars(), None, t, stop, &mut |_| {}).unwrap()
        };
        // It is the project's own Python, working in the folder it was given.
        let out = run("import sys,os;print(sys.prefix!=sys.base_prefix);print(os.path.basename(os.getcwd()));print('é')", RUN_TIMEOUT, &off());
        assert!(out.ok(), "{}", out.output);
        assert_eq!(out.output.lines().collect::<Vec<_>>(), ["True", "my paper", "é"]);
        // A failing program says why.
        let out = run("raise ValueError('bad number')", RUN_TIMEOUT, &off());
        assert_eq!(out.ended, Ended::Exit(1));
        assert!(out.output.contains("bad number"));
        // One that never ends is stopped.
        let out = run("import time;print('start');time.sleep(60)", Duration::from_secs(3), &off());
        assert_eq!(out.ended, Ended::Timeout);
        assert!(out.ms < 20_000 && out.output.contains("start"));
        let stop = AtomicBool::new(true);
        assert_eq!(run("import time;time.sleep(60)", RUN_TIMEOUT, &stop).ended, Ended::Stopped);
        env.remove().unwrap();
        assert!(!env.exists());
        env.remove().unwrap();
    }
}
