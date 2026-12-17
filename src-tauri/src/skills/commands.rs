//! What the Extensions view calls. Downloaded skills wait here under a token
//! until the user presses Install, so what is installed is exactly what was
//! shown and nothing is written before that.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::State;
use walkdir::WalkDir;

use super::files::{is_link, read_folder, shown, Skill, TextFile, SKILL_FILE};
use super::github::{self, Candidate, GitHub};
use super::store::{Installed, Scope, Source, State as SkillState, Store};
use super::{bundled, store};
use crate::error::{AppError, AppResult};
use crate::project::to_slash;
use crate::AppState;

type Shared<'a> = State<'a, Mutex<AppState>>;

/// How deep below a picked folder skills are looked for, and in how many
/// files and folders.
const FOLDER_DEPTH: usize = 5;
const FOLDER_ENTRIES: usize = 20_000;

/// One line of the Installed list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkill {
    pub name: String,
    pub title: String,
    pub description: String,
    pub scope: Scope,
    pub state: SkillState,
    pub source: Source,
    /// Why it can't be used.
    pub problem: Option<String>,
    /// This version of Texo has newer text for it. Known without asking
    /// anyone; GitHub is only asked when the user presses the button.
    pub newer: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableSkill {
    pub name: String,
    pub title: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsView {
    pub installed: Vec<InstalledSkill>,
    pub available: Vec<AvailableSkill>,
}

/// All there is to see about a skill before it is installed or allowed.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillText {
    pub name: String,
    pub title: String,
    pub description: String,
    pub license: Option<String>,
    pub author: Option<String>,
    pub compatibility: Option<String>,
    pub files: Vec<TextFile>,
    pub programs: Vec<String>,
    pub left_out: Vec<String>,
    /// Sent back with "allow", so it counts for this text only.
    pub hash: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDetail {
    pub installed: InstalledSkill,
    pub text: Option<SkillText>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundSkill {
    /// Its folder in the repository or the picked folder.
    pub path: String,
    pub source: Source,
    pub text: Option<SkillText>,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundSkills {
    pub token: String,
    pub skills: Vec<FoundSkill>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Pick {
    Bundled { name: String },
    Found { token: String, index: usize },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    /// `None`: the file is new.
    pub old_text: Option<String>,
    /// `None`: the file is gone.
    pub new_text: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFound {
    pub token: String,
    pub changes: Vec<FileChange>,
    /// Programs the new version has. They are left out, as always.
    pub programs: Vec<String>,
}

struct Waiting {
    token: String,
    skills: Vec<(Source, Option<Skill>)>,
    /// For an update: the installed text it was compared with.
    seen: Option<String>,
}

/// The last few things looked at; older ones have to be opened again.
static WAITING: Mutex<VecDeque<Waiting>> = Mutex::new(VecDeque::new());
const MAX_WAITING: usize = 4;

fn waiting() -> MutexGuard<'static, VecDeque<Waiting>> {
    WAITING.lock().unwrap_or_else(|e| e.into_inner())
}

fn wait_for_user(skills: Vec<(Source, Option<Skill>)>, seen: Option<String>) -> String {
    let token = uuid::Uuid::new_v4().to_string();
    let mut all = waiting();
    while all.len() >= MAX_WAITING {
        all.pop_front();
    }
    all.push_back(Waiting { token: token.clone(), skills, seen });
    token
}

fn waiting_skill(token: &str, index: usize) -> Result<(Source, Skill, Option<String>), String> {
    let all = waiting();
    let found = all.iter().find(|w| w.token == token).and_then(|w| w.skills.get(index).map(|s| (s, w.seen.clone())));
    match found {
        Some(((source, Some(skill)), seen)) => Ok((source.clone(), skill.clone(), seen)),
        _ => Err("This was open for too long. Look it up again.".into()),
    }
}

fn text_of(s: &Skill, hash: &str) -> SkillText {
    SkillText {
        name: s.name.clone(),
        title: s.title.clone(),
        description: s.description.clone(),
        license: s.license.clone(),
        author: s.author.clone(),
        compatibility: s.compatibility.clone(),
        files: s.files.iter().map(|f| TextFile { path: f.path.clone(), text: shown(&f.text) }).collect(),
        programs: s.programs.clone(),
        left_out: s.left_out.clone(),
        hash: hash.to_string(),
    }
}

fn row_of(i: &Installed) -> InstalledSkill {
    let source = i.source();
    let newer = source == Source::Texo
        && matches!((&i.skill, bundled::find(&i.name)), (Ok(have), Some(ours)) if have.full_hash != ours.hash);
    InstalledSkill {
        name: i.name.clone(),
        title: i.skill.as_ref().map_or_else(|_| i.name.clone(), |s| s.title.clone()),
        description: i.skill.as_ref().map_or_else(|_| String::new(), |s| s.description.clone()),
        scope: i.scope,
        state: i.state,
        source,
        problem: i.skill.as_ref().err().cloned(),
        newer,
    }
}

pub fn view(store: &Store, root: &Path) -> SkillsView {
    SkillsView {
        installed: store.list(root).iter().map(row_of).collect(),
        available: bundled::all()
            .iter()
            .map(|s| AvailableSkill { name: s.name.clone(), title: s.title.clone(), description: s.description.clone() })
            .collect(),
    }
}

pub fn detail(store: &Store, root: &Path, name: &str, scope: Scope) -> Result<SkillDetail, String> {
    let i = store.get(root, name, scope)?;
    let text = i.skill.as_ref().ok().map(|s| {
        let mut text = text_of(s, &s.full_hash);
        // The programs it came with, and any that lie in its folder.
        text.programs.extend(i.record.iter().flat_map(|r| r.programs.clone()));
        text.programs.sort();
        text.programs.dedup();
        text.license = text.license.or_else(|| i.record.as_ref().and_then(|r| r.license.clone()));
        text
    });
    Ok(SkillDetail { installed: row_of(&i), text })
}

fn show(found: Vec<(Candidate, Source)>) -> FoundSkills {
    let skills = found
        .iter()
        .map(|(c, source)| FoundSkill {
            path: c.path.clone(),
            source: source.clone(),
            text: c.skill.as_ref().ok().map(|s| text_of(s, &s.hash)),
            problem: c.skill.as_ref().err().cloned(),
        })
        .collect();
    FoundSkills { token: wait_for_user(found.into_iter().map(|(c, source)| (source, c.skill.ok())).collect(), None), skills }
}

pub async fn from_github(github: &GitHub, link: &str) -> Result<FoundSkills, String> {
    let got = github.fetch(&github::parse_link(link)?).await?;
    let source = |path: &str| Source::Github { repo: got.repo.clone(), path: path.into(), branch: got.branch.clone(), commit: got.commit.clone() };
    Ok(show(got.skills.iter().map(|c| (c.clone(), source(&c.path))).collect()))
}

/// The skills in a folder the user picked: the folder itself, or the ones
/// inside it.
pub fn from_folder(dir: &Path) -> Result<FoundSkills, String> {
    let walk = WalkDir::new(dir).max_depth(FOLDER_DEPTH).sort_by_file_name().into_iter();
    let walk = walk.filter_entry(|e| !e.file_name().eq_ignore_ascii_case(".git") && !e.file_name().eq_ignore_ascii_case("node_modules"));
    let mut dirs: Vec<PathBuf> = walk
        .filter_map(Result::ok)
        .take(FOLDER_ENTRIES)
        .filter(|e| e.file_type().is_file() && e.file_name().eq_ignore_ascii_case(SKILL_FILE))
        .filter_map(|e| e.path().parent().map(Path::to_path_buf))
        .collect();
    dirs.truncate(github::MAX_SKILLS);
    if dirs.is_empty() {
        return Err("There is no SKILL.md in that folder, so there is no skill to install.".into());
    }
    let source = Source::Folder { from: to_slash(dir) };
    let found = dirs.iter().map(|d| {
        let nested: Vec<PathBuf> = dirs.iter().filter(|o| *o != d && o.starts_with(d)).cloned().collect();
        let skill = if is_link(d) { Err("It is a link to another place.".into()) } else { read_folder(d, &nested) };
        (Candidate { path: d.strip_prefix(dir).map(to_slash).unwrap_or_default(), skill }, source.clone())
    });
    Ok(show(found.collect()))
}

pub fn install(store: &Store, root: &Path, scope: Scope, pick: &Pick) -> Result<(), String> {
    match pick {
        Pick::Bundled { name } => store.install(root, scope, &bundled::find(name).ok_or("Texo has no skill with that name.")?, Source::Texo),
        Pick::Found { token, index } => {
            let (source, skill, _) = waiting_skill(token, *index)?;
            store.install(root, scope, &skill, source)
        }
    }
}

pub fn changes(old: &Skill, new: &Skill) -> Vec<FileChange> {
    let mut paths: Vec<&str> = old.files.iter().chain(&new.files).map(|f| f.path.as_str()).collect();
    paths.sort_by_key(|p| (*p != SKILL_FILE, p.to_lowercase()));
    paths.dedup();
    let text = |s: &Skill, p: &str| s.files.iter().find(|f| f.path == p).map(|f| shown(&f.text));
    paths
        .into_iter()
        .map(|p| FileChange { path: p.to_string(), old_text: text(old, p), new_text: text(new, p) })
        .filter(|c| c.old_text != c.new_text)
        .collect()
}

/// `None`: the installed copy is the newest.
pub async fn check_update(store: &Store, github: impl FnOnce() -> Result<GitHub, String>, root: &Path, name: &str, scope: Scope) -> Result<Option<UpdateFound>, String> {
    let now = store.get(root, name, scope)?;
    let have = now.skill.as_ref().map_err(Clone::clone)?;
    let (skill, source) = match now.source() {
        Source::Texo => (bundled::find(name).ok_or("This skill isn't part of Texo any more. Your copy still works.")?, Source::Texo),
        Source::Github { repo, path, branch, commit } => {
            let branch = branch.ok_or("This skill was installed from one exact version, so there is no newer one to look for.")?;
            let github = github()?;
            let newest = github.commit_of(&repo, &branch).await?.ok_or("GitHub doesn't have that repository or branch any more. Your copy still works.")?;
            if newest == commit {
                return Ok(None);
            }
            let skill = github.fetch_at(&repo, &newest, &path).await?;
            (skill, Source::Github { repo, path, branch: Some(branch), commit: newest })
        }
        Source::Folder { .. } | Source::Found => return Err("Only skills from Texo or GitHub can be updated.".into()),
    };
    if skill.name != now.name {
        return Err("The newer version has another name. Remove this one and install it again.".into());
    }
    // A newer commit that didn't touch this skill.
    if skill.hash == have.full_hash {
        return Ok(None);
    }
    let found = (changes(have, &skill), skill.programs.clone());
    let token = wait_for_user(vec![(source, Some(skill))], Some(have.full_hash.clone()));
    Ok(Some(UpdateFound { token, changes: found.0, programs: found.1 }))
}

pub fn update(store: &Store, root: &Path, name: &str, scope: Scope, token: &str) -> Result<(), String> {
    let (source, skill, seen) = waiting_skill(token, 0)?;
    let seen = seen.filter(|_| skill.name == name).ok_or("This update is for another skill.")?;
    store.update(root, scope, &seen, &skill, source)
}

// ---------------------------------------------------------- commands --

fn project_dir(state: &Shared<'_>, path: &str) -> AppResult<PathBuf> {
    let s = state.lock().unwrap_or_else(|e| e.into_inner());
    Ok(crate::commands::known_project(&s, path)?.0)
}

/// Files are read and written off the async runtime.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::msg("Something went wrong inside Texo. Try again."))?
        .map_err(AppError::msg)
}

#[tauri::command]
pub async fn skills_list(state: Shared<'_>, path: String) -> AppResult<SkillsView> {
    let root = project_dir(&state, &path)?;
    blocking(move || Ok(view(store(), &root))).await
}

#[tauri::command]
pub async fn skills_get(state: Shared<'_>, path: String, name: String, scope: Scope) -> AppResult<SkillDetail> {
    let root = project_dir(&state, &path)?;
    blocking(move || detail(store(), &root, &name, scope)).await
}

/// The full text of a skill that comes with Texo.
#[tauri::command]
pub async fn skills_get_available(name: String) -> AppResult<SkillText> {
    let s = bundled::find(&name).ok_or_else(|| AppError::msg("Texo has no skill with that name."))?;
    Ok(text_of(&s, &s.hash))
}

#[tauri::command]
pub async fn skills_from_github(link: String) -> AppResult<FoundSkills> {
    from_github(&GitHub::new().map_err(AppError::msg)?, &link).await.map_err(AppError::msg)
}

#[tauri::command]
pub async fn skills_from_folder(dir: PathBuf) -> AppResult<FoundSkills> {
    blocking(move || from_folder(&dir)).await
}

#[tauri::command]
pub async fn skills_install(state: Shared<'_>, path: String, scope: Scope, pick: Pick) -> AppResult<()> {
    let root = project_dir(&state, &path)?;
    blocking(move || install(store(), &root, scope, &pick)).await
}

#[tauri::command]
pub async fn skills_allow(state: Shared<'_>, path: String, name: String, scope: Scope, hash: String) -> AppResult<()> {
    let root = project_dir(&state, &path)?;
    blocking(move || store().allow(&root, scope, &name, &hash)).await
}

#[tauri::command]
pub async fn skills_set_enabled(state: Shared<'_>, path: String, name: String, scope: Scope, on: bool) -> AppResult<()> {
    let root = project_dir(&state, &path)?;
    blocking(move || store().set_enabled(&root, scope, &name, on)).await
}

/// Returns whether the skill went to the Recycle Bin.
#[tauri::command]
pub async fn skills_remove(state: Shared<'_>, path: String, name: String, scope: Scope) -> AppResult<bool> {
    let root = project_dir(&state, &path)?;
    blocking(move || store().remove(&root, scope, &name)).await
}

#[tauri::command]
pub async fn skills_check_update(state: Shared<'_>, path: String, name: String, scope: Scope) -> AppResult<Option<UpdateFound>> {
    let root = project_dir(&state, &path)?;
    check_update(store(), GitHub::new, &root, &name, scope).await.map_err(AppError::msg)
}

#[tauri::command]
pub async fn skills_update(state: Shared<'_>, path: String, name: String, scope: Scope, token: String) -> AppResult<()> {
    let root = project_dir(&state, &path)?;
    blocking(move || update(store(), &root, &name, scope, &token)).await
}
