//! Commands behind Settings > Agents and a project's environment:
//!
//! - `agent_engine_status`: does Pi run the agents, and what is missing.
//! - `toolkit_install` / `toolkit_cancel`: download Node.js or Python.
//! - `project_env_status`, `project_env_create`, `project_env_install`,
//!   `project_env_remove`, `project_env_allow`.
//! - `agent_say`: a message from the user to a running agent.

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::ai::http::Cancel;
use crate::error::{AppError, AppResult};
use crate::AppState;

use super::pi::{self, PiStatus};
use super::project_env::{find_python, CodeEnv, EnvStatus, ProjectEnv};
use super::runtime::AgentRuntime;
use super::toolkit::Kit;

pub const TOOLKIT_EVENT: &str = "toolkit-progress";

type Shared<'a> = State<'a, Mutex<AppState>>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    #[serde(flatten)]
    pub pi: PiStatus,
    /// Texo can download Node.js for this computer.
    pub can_install_node: bool,
    pub python_version: Option<String>,
    pub can_install_python: bool,
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| AppError::msg("Something went wrong inside Texo. Try again."))?
}

fn tools_dir(state: &Shared<'_>) -> PathBuf {
    state.lock().unwrap_or_else(|e| e.into_inner()).tools_dir.clone()
}

/// The project's folder, its environment, Texo's tools, and the permission.
fn place(app: &AppHandle, state: &Shared<'_>, project: &str) -> AppResult<(PathBuf, CodeEnv, bool)> {
    let data = app.path().app_data_dir().map_err(|e| AppError::msg(e.to_string()))?;
    let s = state.lock().unwrap_or_else(|e| e.into_inner());
    let dir = crate::commands::known_project(&s, project)?.0;
    let code = CodeEnv { env: ProjectEnv::of(&data, &dir), tools_dir: s.tools_dir.clone() };
    let allowed = s.settings.allows_code(&dir);
    Ok((dir, code, allowed))
}

fn env_status(code: &CodeEnv, allowed: bool) -> EnvStatus {
    let ready = code.env.exists();
    let python = find_python(&code.tools_dir);
    EnvStatus {
        ready,
        can_create: python.is_some(),
        python: python.map(|p| p.version),
        path: ready.then(|| code.env.dir.to_string_lossy().into_owned()),
        allowed,
        packages: if ready { code.env.packages() } else { Vec::new() },
    }
}

#[tauri::command]
pub async fn agent_engine_status(app: AppHandle, state: Shared<'_>) -> AppResult<EngineStatus> {
    let tools = tools_dir(&state);
    let resources = app.path().resource_dir().map_err(|e| AppError::msg(e.to_string()))?;
    blocking(move || {
        Ok(EngineStatus {
            pi: pi::status(&resources, &tools),
            can_install_node: Kit::Node.available(),
            python_version: find_python(&tools).map(|p| p.version),
            can_install_python: Kit::Python.available(),
        })
    })
    .await
}

/// The download going on, if any (one at a time).
static DOWNLOAD: Mutex<Option<Cancel>> = Mutex::new(None);

#[tauri::command]
pub async fn toolkit_install(app: AppHandle, state: Shared<'_>, kit: Kit) -> AppResult<()> {
    let tools = tools_dir(&state);
    let cancel = Cancel::default();
    {
        let mut d = DOWNLOAD.lock().unwrap_or_else(|e| e.into_inner());
        if d.is_some() {
            return Err(AppError::msg("Another download is running. Wait until it is done."));
        }
        *d = Some(cancel.clone());
    }
    let done = kit
        .install(&tools, &cancel, &|p| {
            let _ = app.emit(TOOLKIT_EVENT, p);
        })
        .await;
    DOWNLOAD.lock().unwrap_or_else(|e| e.into_inner()).take();
    done
}

#[tauri::command]
pub async fn toolkit_cancel() {
    if let Some(c) = DOWNLOAD.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        c.cancel();
    }
}

#[tauri::command]
pub async fn project_env_status(app: AppHandle, state: Shared<'_>, project: String) -> AppResult<EnvStatus> {
    let (_, code, allowed) = place(&app, &state, &project)?;
    blocking(move || Ok(env_status(&code, allowed))).await
}

#[tauri::command]
pub async fn project_env_create(app: AppHandle, state: Shared<'_>, project: String) -> AppResult<EnvStatus> {
    let (_, code, allowed) = place(&app, &state, &project)?;
    blocking(move || {
        code.ready(&AtomicBool::new(false))?;
        Ok(env_status(&code, allowed))
    })
    .await
}

/// Installs packages the user typed.
#[tauri::command]
pub async fn project_env_install(app: AppHandle, state: Shared<'_>, project: String, packages: Vec<String>) -> AppResult<EnvStatus> {
    let (_, code, allowed) = place(&app, &state, &project)?;
    blocking(move || {
        let stop = AtomicBool::new(false);
        code.ready(&stop)?;
        let out = super::tools::code::install(&code.env, &packages, &stop, &mut |_| {})?;
        if !out.ok() {
            let last = out.output.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").to_string();
            return Err(AppError::msg(format!("{} couldn't be installed. {last}", packages.join(", "))));
        }
        Ok(env_status(&code, allowed))
    })
    .await
}

#[tauri::command]
pub async fn project_env_remove(app: AppHandle, state: Shared<'_>, rt: State<'_, AgentRuntime>, project: String) -> AppResult<EnvStatus> {
    let (dir, code, allowed) = place(&app, &state, &project)?;
    if rt.active().iter().any(|r| crate::project::same_path(std::path::Path::new(&r.project), &dir)) {
        return Err(AppError::msg("A task is running in this project. Stop it first, then remove the environment."));
    }
    blocking(move || {
        code.env.remove()?;
        Ok(env_status(&code, allowed))
    })
    .await
}

/// Lets this project's agents run programs on the computer, or stops that.
/// Runs already going keep what they started with.
#[tauri::command]
pub async fn project_env_allow(app: AppHandle, state: Shared<'_>, project: String, allowed: bool) -> AppResult<()> {
    let (dir, ..) = place(&app, &state, &project)?;
    let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
    crate::commands::update_settings(&mut s, |st| st.set_code(&dir, allowed))
}

#[tauri::command]
pub async fn agent_say(rt: State<'_, AgentRuntime>, run_id: String, text: String) -> AppResult<()> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(());
    }
    if rt.say(&run_id, &super::types::cap(text, 8000)) {
        Ok(())
    } else {
        Err(AppError::msg("This task can't take a message right now. It may be planning, waiting for you, or finishing."))
    }
}
