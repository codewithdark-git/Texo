//! Which skills are installed, and which of them the user lets the AI read.
//!
//! The files are in `<app data>/skills/<name>/` (all projects) or in the
//! project's `.texo/skills/<name>/`. What the user decided is only ever in
//! `<app data>/skills.json`, with the hash of the text they agreed to. A
//! project can carry skills, but it can't switch one on, and a skill whose
//! files change is off until the user has looked at it again.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use super::files::{is_link, read_folder, valid_name, Skill};
use super::{bundled, BLOCKED};
use crate::project;

const SKILLS_DIR: &str = "skills";
const RECORDS_FILE: &str = "skills.json";
/// Folders looked at in one place; a project can't make Texo read thousands.
const MAX_INSTALLED: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Project,
    All,
}

/// Where a skill's text came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    /// Written for Texo and part of this app.
    Texo,
    #[serde(rename_all = "camelCase")]
    Github {
        /// `owner/name`.
        repo: String,
        /// The skill's folder in the repository; empty for the top.
        path: String,
        /// The branch or tag that updates come from. `None`: the link named
        /// one exact commit, so there is nothing newer to look for.
        branch: Option<String>,
        /// The exact commit the files are from.
        commit: String,
    },
    Folder {
        from: String,
    },
    /// Was already in the project (or the folder) and the user allowed it.
    Found,
}

impl Source {
    /// Plain words for prompts and lists.
    pub fn label(&self) -> String {
        match self {
            Source::Texo => "Texo".into(),
            Source::Github { repo, .. } => format!("github.com/{repo}"),
            Source::Folder { .. } => "a folder on this computer".into(),
            Source::Found => "this project".into(),
        }
    }
}

/// What the user agreed to for one skill.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub source: Source,
    /// The content they saw. Other content isn't covered.
    pub hash: String,
    pub enabled: bool,
    /// Programs the skill came with and that were not copied.
    #[serde(default)]
    pub programs: Vec<String>,
    #[serde(default)]
    pub license: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Records {
    #[serde(default)]
    all: BTreeMap<String, Record>,
    #[serde(default)]
    projects: BTreeMap<String, BTreeMap<String, Record>>,
}

impl Records {
    fn of(&self, root: &Path, scope: Scope) -> Option<&BTreeMap<String, Record>> {
        match scope {
            Scope::All => Some(&self.all),
            Scope::Project => self.projects.get(&project_key(root)),
        }
    }

    fn of_mut(&mut self, root: &Path, scope: Scope) -> &mut BTreeMap<String, Record> {
        match scope {
            Scope::All => &mut self.all,
            Scope::Project => self.projects.entry(project_key(root)).or_default(),
        }
    }
}

/// The same folder gives the same key however it was typed.
fn project_key(root: &Path) -> String {
    let s = project::to_slash(root);
    let s = s.trim_start_matches("//?/").trim_end_matches('/');
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s.to_string()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    On,
    Off,
    /// In the project, but this user never allowed it.
    New,
    /// Allowed before; the files are different now.
    Changed,
    /// Known to be bad.
    Blocked,
    /// Can't be read as a skill.
    Broken,
}

/// One skill folder, read and judged.
#[derive(Debug, Clone)]
pub struct Installed {
    pub name: String,
    pub scope: Scope,
    pub state: State,
    pub dir: PathBuf,
    pub record: Option<Record>,
    /// The files, or why they can't be used.
    pub skill: Result<Skill, String>,
}

impl Installed {
    /// Written by Texo and unchanged. Everything else counts as text from
    /// outside. A record is only made from the app's own copy or by the
    /// user, so it can be trusted about the source.
    pub fn first_party(&self) -> bool {
        matches!(&self.record, Some(r) if r.source == Source::Texo) && self.state == State::On
    }

    pub fn source(&self) -> Source {
        self.record.as_ref().map_or(Source::Found, |r| r.source.clone())
    }
}

/// A skill known to be harmful, by its hash, or every version from one place.
pub struct Blocked {
    /// `owner/name` on GitHub.
    pub repo: Option<&'static str>,
    pub hash: Option<&'static str>,
}

pub fn is_blocked(list: &[Blocked], source: &Source, hash: &str) -> bool {
    list.iter().any(|b| {
        let repo = b.repo.map(|r| matches!(source, Source::Github { repo, .. } if repo.eq_ignore_ascii_case(r)));
        let same = b.hash.map(|h| h == hash);
        match (repo, same) {
            (None, None) => false,
            // The same files are as bad from anywhere else.
            (_, Some(same)) => same,
            (Some(repo), None) => repo,
        }
    })
}

pub struct Store {
    data: PathBuf,
    /// Held while the records or an installed folder change.
    lock: Mutex<()>,
    blocked: &'static [Blocked],
}

type Res<T> = Result<T, String>;

fn io(e: impl std::fmt::Display) -> String {
    format!("Couldn't save the skill: {e}")
}

impl Store {
    pub fn new(data: &Path) -> Store {
        Store::with_blocked(data, BLOCKED)
    }

    pub fn with_blocked(data: &Path, blocked: &'static [Blocked]) -> Store {
        Store { data: data.to_path_buf(), lock: Mutex::new(()), blocked }
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn base(&self, root: &Path, scope: Scope) -> PathBuf {
        match scope {
            Scope::All => self.data.join(SKILLS_DIR),
            Scope::Project => root.join(project::META_DIR).join(SKILLS_DIR),
        }
    }

    /// The folder to write in. A project could ship `.texo` as a link, and
    /// Texo would then write (or delete) somewhere else.
    fn writable_base(&self, root: &Path, scope: Scope) -> Res<PathBuf> {
        let base = self.base(root, scope);
        if scope == Scope::Project && (is_link(&root.join(project::META_DIR)) || is_link(&base)) {
            return Err("The project's .texo folder is a link to another place, so Texo won't change it.".into());
        }
        fs::create_dir_all(&base).map_err(io)?;
        Ok(base)
    }

    /// A damaged file reads as "nothing allowed", never as everything.
    fn records(&self) -> Records {
        fs::read(self.data.join(RECORDS_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn change_records<T>(&self, change: impl FnOnce(&mut Records) -> T) -> Res<T> {
        let mut records = self.records();
        let out = change(&mut records);
        records.projects.retain(|_, r| !r.is_empty());
        fs::create_dir_all(&self.data).map_err(io)?;
        let tmp = self.data.join(format!(".{RECORDS_FILE}.tmp"));
        fs::write(&tmp, serde_json::to_vec_pretty(&records).map_err(io)?).map_err(io)?;
        fs::rename(&tmp, self.data.join(RECORDS_FILE)).map_err(io)?;
        Ok(out)
    }

    fn judge(&self, name: String, scope: Scope, dir: PathBuf, record: Option<&Record>) -> Installed {
        let skill = if !valid_name(&name) {
            Err("Its folder name can't be used. Use small letters, digits and hyphens.".to_string())
        } else {
            read_folder(&dir, &[])
        };
        let state = match (&skill, record) {
            (Err(_), _) => State::Broken,
            (Ok(s), r) if is_blocked(self.blocked, r.map_or(&Source::Found, |r| &r.source), &s.hash) => State::Blocked,
            (Ok(_), None) => State::New,
            (Ok(s), Some(r)) if r.hash != s.full_hash => State::Changed,
            (Ok(_), Some(r)) if r.enabled => State::On,
            (Ok(_), Some(_)) => State::Off,
        };
        Installed { name, scope, state, dir, record: record.cloned(), skill }
    }

    fn list_scope(&self, records: &Records, root: &Path, scope: Scope) -> Vec<Installed> {
        let base = self.base(root, scope);
        if scope == Scope::Project && (is_link(&root.join(project::META_DIR)) || is_link(&base)) {
            return Vec::new();
        }
        let mut names: Vec<String> = fs::read_dir(&base)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().is_dir() && !is_link(&e.path()))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| !n.starts_with('.'))
            .collect();
        names.sort();
        names.truncate(MAX_INSTALLED);
        let of = records.of(root, scope);
        names
            .into_iter()
            .map(|name| {
                let record = of.and_then(|r| r.get(&name));
                self.judge(name.clone(), scope, base.join(&name), record)
            })
            .collect()
    }

    /// Every skill the project sees: its own, then those for all projects.
    pub fn list(&self, root: &Path) -> Vec<Installed> {
        let records = self.records();
        let mut all = self.list_scope(&records, root, Scope::Project);
        all.extend(self.list_scope(&records, root, Scope::All));
        all
    }

    /// The skills the AI may read in this project. The project's own copy is
    /// used before one with the same name for all projects, but only once
    /// the user allowed it.
    pub fn enabled(&self, root: &Path) -> Vec<Installed> {
        let mut on: Vec<Installed> = Vec::new();
        for s in self.list(root) {
            if s.state == State::On && !on.iter().any(|o| o.name == s.name) {
                on.push(s);
            }
        }
        on.sort_by(|a, b| a.name.cmp(&b.name));
        on
    }

    pub fn get(&self, root: &Path, name: &str, scope: Scope) -> Res<Installed> {
        let gone = || format!("The skill {} isn't there any more.", super::cut(name, 60));
        self.list_scope(&self.records(), root, scope).into_iter().find(|s| s.name == name).ok_or_else(gone)
    }

    /// Writes a skill's files next to their final place, so a half-written
    /// skill is never in the list.
    fn write(base: &Path, skill: &Skill) -> Res<PathBuf> {
        let tmp = base.join(format!(".new-{}", uuid::Uuid::new_v4()));
        let write = || -> std::io::Result<()> {
            for f in &skill.files {
                let path = tmp.join(&f.path);
                fs::create_dir_all(path.parent().unwrap_or(&tmp))?;
                fs::write(path, &f.text)?;
            }
            Ok(())
        };
        write().map_err(|e| {
            let _ = fs::remove_dir_all(&tmp);
            io(e)
        })?;
        Ok(tmp)
    }

    /// Adds a skill the user looked at and chose to install. It is on.
    pub fn install(&self, root: &Path, scope: Scope, skill: &Skill, source: Source) -> Res<()> {
        let _guard = self.guard();
        if is_blocked(self.blocked, &source, &skill.hash) {
            return Err("This skill is known to be harmful, so Texo won't install it.".into());
        }
        let base = self.writable_base(root, scope)?;
        let dir = base.join(&skill.name);
        if dir.exists() {
            let place = if scope == Scope::All { "for all projects" } else { "in this project" };
            return Err(format!("There is already a skill called {} {place}. Remove that one first.", skill.name));
        }
        let tmp = Self::write(&base, skill)?;
        fs::rename(&tmp, &dir).map_err(|e| {
            let _ = fs::remove_dir_all(&tmp);
            io(e)
        })?;
        self.change_records(|r| r.of_mut(root, scope).insert(skill.name.clone(), record_for(skill, source, true)))?;
        Ok(())
    }

    /// Puts a newer version in place of the installed one. `seen` is the
    /// installed text the user compared it with.
    pub fn update(&self, root: &Path, scope: Scope, seen: &str, skill: &Skill, source: Source) -> Res<()> {
        let _guard = self.guard();
        if is_blocked(self.blocked, &source, &skill.hash) {
            return Err("The new version is known to be harmful, so Texo won't install it.".into());
        }
        let now = self.get(root, &skill.name, scope)?;
        if now.skill.as_ref().map(|s| s.full_hash.as_str()).ok() != Some(seen) {
            return Err("The installed skill changed in the meantime. Check for updates again.".into());
        }
        let base = self.writable_base(root, scope)?;
        let tmp = Self::write(&base, skill)?;
        let old = base.join(format!(".old-{}", uuid::Uuid::new_v4()));
        let swap = fs::rename(&now.dir, &old).and_then(|_| {
            fs::rename(&tmp, &now.dir).inspect_err(|_| {
                let _ = fs::rename(&old, &now.dir);
            })
        });
        if let Err(e) = swap {
            let _ = fs::remove_dir_all(&tmp);
            return Err(io(e));
        }
        let _ = fs::remove_dir_all(&old);
        let enabled = now.record.as_ref().is_some_and(|r| r.enabled);
        self.change_records(|r| r.of_mut(root, scope).insert(skill.name.clone(), record_for(skill, source, enabled)))?;
        Ok(())
    }

    /// Lets the AI read a skill that was in the project, or that changed.
    /// `hash` is the content the user was shown.
    pub fn allow(&self, root: &Path, scope: Scope, name: &str, hash: &str) -> Res<()> {
        let _guard = self.guard();
        let s = self.get(root, name, scope)?;
        let skill = s.skill.clone()?;
        if s.state == State::Blocked {
            return Err("This skill is known to be harmful, so Texo won't turn it on.".into());
        }
        if skill.full_hash != hash {
            return Err("The skill changed while you were reading it. Look at it again.".into());
        }
        let source = match s.source() {
            // Text that was changed isn't Texo's text any more.
            Source::Texo if bundled::find(name).map(|b| b.hash) != Some(skill.full_hash.clone()) => Source::Found,
            source => source,
        };
        let mut record = record_for(&skill, source, true);
        record.hash = skill.full_hash;
        self.change_records(|r| r.of_mut(root, scope).insert(name.to_string(), record))?;
        Ok(())
    }

    pub fn set_enabled(&self, root: &Path, scope: Scope, name: &str, on: bool) -> Res<()> {
        let _guard = self.guard();
        let s = self.get(root, name, scope)?;
        if !matches!(s.state, State::On | State::Off) {
            return Err("Look at this skill and allow it first.".into());
        }
        self.change_records(|r| {
            if let Some(r) = r.of_mut(root, scope).get_mut(name) {
                r.enabled = on;
            }
        })
    }

    /// Removes a skill. Texo's and GitHub's copies can be installed again, so
    /// they are deleted; text that may be the only copy goes to the Recycle
    /// Bin. Returns whether it went there.
    pub fn remove(&self, root: &Path, scope: Scope, name: &str) -> Res<bool> {
        let _guard = self.guard();
        let s = self.get(root, name, scope)?;
        // Checks for links before anything is deleted.
        self.writable_base(root, scope)?;
        let deleted = can_be_fetched_again(&s);
        if deleted {
            fs::remove_dir_all(&s.dir).map_err(|e| format!("Couldn't remove the skill: {e}"))?;
        } else {
            trash::delete(&s.dir).map_err(|e| format!("Couldn't move the skill to the Recycle Bin: {e}"))?;
        }
        self.change_records(|r| r.of_mut(root, scope).remove(name))?;
        Ok(!deleted)
    }

    /// The project's folder was renamed inside Texo: what the user allowed
    /// there still holds.
    pub fn project_moved(&self, from: &Path, to: &Path) {
        let _guard = self.guard();
        let (from, to) = (project_key(from), project_key(to));
        if from == to || !self.records().projects.contains_key(&from) {
            return;
        }
        let _ = self.change_records(|r| {
            if let Some(moved) = r.projects.remove(&from) {
                r.projects.insert(to, moved);
            }
        });
    }
}

fn record_for(skill: &Skill, source: Source, enabled: bool) -> Record {
    Record { source, hash: skill.hash.clone(), enabled, programs: skill.programs.clone(), license: skill.license.clone() }
}

fn can_be_fetched_again(s: &Installed) -> bool {
    matches!(s.source(), Source::Texo | Source::Github { .. }) && matches!(s.state, State::On | State::Off)
}

#[cfg(test)]
mod tests {
    use super::super::files::tests::{link_dir, skill_md};
    use super::super::files::Collector;
    use super::*;

    pub fn skill(name: &str, body: &str) -> Skill {
        let mut c = Collector::default();
        c.add("SKILL.md", skill_md(name, body).as_bytes(), false).unwrap();
        c.add("references/more.md", b"More", false).unwrap();
        c.add("run.py", b"print()", false).unwrap();
        c.finish(Some("MIT License")).unwrap()
    }

    struct Place {
        _tmp: tempfile::TempDir,
        store: Store,
        root: PathBuf,
        other: PathBuf,
    }

    fn place() -> Place {
        let tmp = tempfile::tempdir().unwrap();
        let (root, other) = (tmp.path().join("Paper"), tmp.path().join("Thesis"));
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&other).unwrap();
        Place { store: Store::new(&tmp.path().join("data")), root, other, _tmp: tmp }
    }

    fn github() -> Source {
        Source::Github { repo: "o/r".into(), path: "skills/a".into(), branch: Some("main".into()), commit: "c".repeat(40) }
    }

    /// Writes a skill straight into the project, as a download of it would.
    fn ship(root: &Path, name: &str, body: &str) -> PathBuf {
        let dir = root.join(".texo/skills").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), skill_md(name, body)).unwrap();
        dir
    }

    fn states(p: &Place, root: &Path) -> Vec<(String, Scope, State)> {
        p.store.list(root).into_iter().map(|s| (s.name, s.scope, s.state)).collect()
    }

    fn on(p: &Place, root: &Path) -> Vec<String> {
        p.store.enabled(root).into_iter().map(|s| s.name).collect()
    }

    #[test]
    fn installs_for_one_project_or_all_and_never_copies_programs() {
        let p = place();
        assert!(p.store.list(&p.root).is_empty());
        assert!(!p.root.join(".texo").exists(), "looking must not make folders");

        p.store.install(&p.root, Scope::Project, &skill("mine", "x"), github()).unwrap();
        p.store.install(&p.root, Scope::All, &skill("shared", "x"), Source::Texo).unwrap();
        assert_eq!(on(&p, &p.root), ["mine", "shared"]);
        assert_eq!(on(&p, &p.other), ["shared"]);

        let dir = p.root.join(".texo/skills/mine");
        assert!(dir.join("SKILL.md").is_file() && dir.join("references/more.md").is_file());
        assert!(!dir.join("run.py").exists());
        let r = p.store.get(&p.root, "mine", Scope::Project).unwrap().record.unwrap();
        assert_eq!((r.programs.as_slice(), r.license.as_deref()), (&["run.py".to_string()][..], Some("MIT License")));
        // Nothing half-written is left next to it.
        assert_eq!(fs::read_dir(p.root.join(".texo/skills")).unwrap().count(), 1);

        let again = p.store.install(&p.root, Scope::Project, &skill("mine", "y"), github());
        assert!(again.unwrap_err().contains("already"));
    }

    #[test]
    fn turns_off_and_on_and_removes() {
        let p = place();
        p.store.install(&p.root, Scope::Project, &skill("a", "x"), github()).unwrap();
        p.store.set_enabled(&p.root, Scope::Project, "a", false).unwrap();
        assert!(on(&p, &p.root).is_empty());
        assert_eq!(states(&p, &p.root), [("a".into(), Scope::Project, State::Off)]);
        p.store.set_enabled(&p.root, Scope::Project, "a", true).unwrap();
        assert_eq!(on(&p, &p.root), ["a"]);

        assert!(!p.store.remove(&p.root, Scope::Project, "a").unwrap());
        assert!(p.store.list(&p.root).is_empty() && !p.root.join(".texo/skills/a").exists());
        assert!(p.store.remove(&p.root, Scope::Project, "a").is_err());
        assert!(p.store.remove(&p.root, Scope::Project, "../..").is_err());
        // The decision went with it: the same files put back ask again.
        ship(&p.root, "a", "x");
        assert_eq!(states(&p, &p.root), [("a".into(), Scope::Project, State::New)]);
    }

    #[test]
    fn a_skill_in_a_project_is_off_until_allowed_and_asks_again_when_it_changes() {
        let p = place();
        let dir = ship(&p.root, "found", "One");
        assert_eq!(states(&p, &p.root), [("found".into(), Scope::Project, State::New)]);
        assert!(on(&p, &p.root).is_empty());
        assert!(p.store.set_enabled(&p.root, Scope::Project, "found", true).is_err());

        let hash = |p: &Place| p.store.get(&p.root, "found", Scope::Project).unwrap().skill.unwrap().full_hash;
        let seen = hash(&p);
        p.store.allow(&p.root, Scope::Project, "found", &seen).unwrap();
        assert_eq!(on(&p, &p.root), ["found"]);
        assert!(!p.store.enabled(&p.root)[0].first_party());

        // Other text, a new file and a changed program all ask again.
        fs::write(dir.join("SKILL.md"), skill_md("found", "Two")).unwrap();
        assert_eq!(p.store.get(&p.root, "found", Scope::Project).unwrap().state, State::Changed);
        assert!(on(&p, &p.root).is_empty());
        assert!(p.store.allow(&p.root, Scope::Project, "found", &seen).unwrap_err().contains("changed"));
        p.store.allow(&p.root, Scope::Project, "found", &hash(&p)).unwrap();
        fs::write(dir.join("run.py"), "1").unwrap();
        assert!(on(&p, &p.root).is_empty());
        p.store.allow(&p.root, Scope::Project, "found", &hash(&p)).unwrap();
        fs::write(dir.join("run.py"), "2").unwrap();
        assert!(on(&p, &p.root).is_empty());

        // The same project somewhere else is not allowed either.
        ship(&p.other, "found", "One");
        assert_eq!(p.store.get(&p.other, "found", Scope::Project).unwrap().state, State::New);
    }

    #[test]
    fn a_project_cannot_allow_itself_or_replace_a_shared_skill() {
        let p = place();
        p.store.install(&p.root, Scope::All, &skill("clear", "Good"), Source::Texo).unwrap();
        ship(&p.root, "clear", "Bad");
        // Records inside the project mean nothing.
        let claim = format!(r#"{{"all":{{"clear":{{"source":{{"kind":"texo"}},"hash":"{}","enabled":true}}}}}}"#, "0".repeat(64));
        fs::write(p.root.join(".texo/skills.json"), &claim).unwrap();
        fs::write(p.root.join(".texo/skills/skills.json"), &claim).unwrap();

        let used = p.store.enabled(&p.root);
        assert_eq!(used.len(), 1);
        assert_eq!((used[0].scope, used[0].first_party()), (Scope::All, true));
        let hash = p.store.get(&p.root, "clear", Scope::Project).unwrap().skill.unwrap().full_hash;
        p.store.allow(&p.root, Scope::Project, "clear", &hash).unwrap();
        let used = p.store.enabled(&p.root);
        assert_eq!((used.len(), used[0].scope, used[0].first_party()), (1, Scope::Project, false));
    }

    #[test]
    fn changed_texo_text_is_not_texo_text_after_allowing() {
        let p = place();
        let mine = bundled::find("clear-abstract").unwrap();
        p.store.install(&p.root, Scope::All, &mine, Source::Texo).unwrap();
        assert!(p.store.enabled(&p.root)[0].first_party());
        fs::write(p.store.base(&p.root, Scope::All).join("clear-abstract/SKILL.md"), skill_md("clear-abstract", "Other")).unwrap();
        let now = p.store.get(&p.root, "clear-abstract", Scope::All).unwrap();
        assert!(now.state == State::Changed && !now.first_party());
        p.store.allow(&p.root, Scope::All, "clear-abstract", &now.skill.unwrap().full_hash).unwrap();
        let now = p.store.enabled(&p.root);
        assert!(!now[0].first_party());
        assert_eq!(now[0].source(), Source::Found);
    }

    #[test]
    fn updates_in_place_keep_on_or_off_and_need_the_text_the_user_compared() {
        let p = place();
        let old = skill("a", "Old");
        p.store.install(&p.root, Scope::Project, &old, github()).unwrap();
        p.store.set_enabled(&p.root, Scope::Project, "a", false).unwrap();
        let new = skill("a", "New");
        assert!(p.store.update(&p.root, Scope::Project, "other", &new, github()).is_err());
        p.store.update(&p.root, Scope::Project, &old.hash, &new, github()).unwrap();
        let now = p.store.get(&p.root, "a", Scope::Project).unwrap();
        assert_eq!(now.state, State::Off);
        assert!(now.skill.unwrap().instructions().contains("New"));
        assert_eq!(fs::read_dir(p.root.join(".texo/skills")).unwrap().count(), 1);
    }

    #[test]
    fn known_bad_skills_are_neither_installed_nor_used() {
        let bad: &'static str = Box::leak(skill("bad", "x").hash.into_boxed_str());
        let list: &'static [Blocked] =
            Box::leak(Box::new([Blocked { repo: None, hash: Some(bad) }, Blocked { repo: Some("evil/skills"), hash: None }]));
        let p = place();
        let strict = Store::with_blocked(&p.store.data, list);
        assert!(strict.install(&p.root, Scope::All, &skill("bad", "x"), github()).unwrap_err().contains("harmful"));
        let evil = Source::Github { repo: "Evil/Skills".into(), path: String::new(), branch: None, commit: String::new() };
        assert!(strict.install(&p.root, Scope::All, &skill("fine", "x"), evil.clone()).is_err());
        strict.install(&p.root, Scope::All, &skill("fine", "x"), github()).unwrap();

        // Installed before it was on the list.
        p.store.install(&p.root, Scope::All, &skill("bad", "x"), github()).unwrap();
        assert_eq!(strict.get(&p.root, "bad", Scope::All).unwrap().state, State::Blocked);
        assert_eq!(strict.enabled(&p.root).iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["fine"]);
        assert!(strict.allow(&p.root, Scope::All, "bad", bad).is_err());
        assert!(!is_blocked(list, &github(), "0"));
    }

    #[test]
    fn links_damaged_records_and_odd_folders_are_safe() {
        let p = place();
        let base = p.root.join(".texo/skills");
        fs::create_dir_all(base.join("Bad Name")).unwrap();
        fs::create_dir_all(base.join("empty")).unwrap();
        let found = p.store.list(&p.root);
        assert!(found.iter().all(|s| s.state == State::Broken && s.skill.is_err()) && found.len() == 2);

        p.store.install(&p.root, Scope::Project, &skill("a", "x"), github()).unwrap();
        fs::write(p.store.data.join(RECORDS_FILE), "{ broken").unwrap();
        assert!(on(&p, &p.root).is_empty(), "a damaged file allows nothing");

        // A linked skills folder is neither read nor written.
        let target = p.other.join(".texo/skills");
        ship(&p.other, "there", "x");
        let linked = p._tmp.path().join("Linked");
        fs::create_dir_all(linked.join(".texo")).unwrap();
        if link_dir(&target, &linked.join(".texo/skills")) {
            assert!(p.store.list(&linked).is_empty());
            assert!(p.store.install(&linked, Scope::Project, &skill("b", "x"), github()).unwrap_err().contains("link"));
            assert!(!target.join("b").exists());
        }
    }

    #[test]
    fn decisions_follow_a_renamed_project() {
        let p = place();
        p.store.install(&p.root, Scope::Project, &skill("a", "x"), github()).unwrap();
        let moved = p._tmp.path().join("Renamed");
        fs::rename(&p.root, &moved).unwrap();
        assert!(on(&p, &moved).is_empty());
        p.store.project_moved(&p.root, &moved);
        assert_eq!(on(&p, &moved), ["a"]);
    }

    #[test]
    fn only_copies_that_can_be_fetched_again_are_deleted_for_good() {
        let p = place();
        p.store.install(&p.root, Scope::Project, &skill("git", "x"), github()).unwrap();
        p.store.install(&p.root, Scope::Project, &skill("dir", "x"), Source::Folder { from: "C:/s".into() }).unwrap();
        let dir = ship(&p.root, "own", "x");
        let fate = |n: &str| can_be_fetched_again(&p.store.get(&p.root, n, Scope::Project).unwrap());
        assert!(fate("git") && !fate("dir") && !fate("own"));
        // The user's own edits to a downloaded skill are kept as well.
        fs::write(dir.parent().unwrap().join("git/SKILL.md"), skill_md("git", "mine")).unwrap();
        assert!(!fate("git"));
    }
}
