//! Extensions: skills the chat and the agents can read. A skill is a folder
//! with a `SKILL.md` (the open Agent Skills format) and maybe more text.
//! Here it is written instructions only: programs in it are never copied or
//! run.
//!
//! - `frontmatter`, `files`: reading a skill, its limits and its hash.
//! - `bundled`: the skills that come with Texo.
//! - `store`: what is installed and what the user allowed.
//! - `github`: skills from a link.
//! - `in_use`: how the AI sees them.
//! - `commands`: what the Extensions view calls.

mod bundled;
pub mod commands;
mod files;
mod frontmatter;
mod github;
mod in_use;
mod store;

#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use serde_json::Value;

use crate::agents::tools::registry::Tool;
pub use in_use::{is_outside, spec, Used, USE_SKILL};
use store::{Blocked, Store};

/// Skills known to be harmful. An entry turns the skill off for everyone who
/// has it with the next version of Texo.
const BLOCKED: &[Blocked] = &[];

static STORE: OnceLock<Store> = OnceLock::new();

/// Called once, when Texo starts.
pub fn init(app_data: &Path) {
    let _ = STORE.set(Store::new(app_data));
}

fn store() -> &'static Store {
    // Tests never see the user's own skills.
    #[cfg(test)]
    return STORE.get_or_init(|| Store::new(&tempfile::tempdir().expect("a temporary folder").keep()));
    #[cfg(not(test))]
    STORE.get().expect("skills::init runs at startup")
}

/// The folders of the skills that are on for a project, for an engine that
/// reads `SKILL.md` folders itself.
#[allow(dead_code)] // for the Pi engine
pub fn enabled_dirs(root: &Path) -> Vec<PathBuf> {
    store().enabled(root).into_iter().map(|s| s.dir).collect()
}

/// The list of skills for the AI's instructions; empty when none is on.
pub fn prompt(root: &Path) -> String {
    in_use::prompt(store(), root)
}

/// `use_skill` for an agent, when a skill is on.
pub fn tool(root: &Path) -> Option<Arc<dyn Tool>> {
    in_use::tool(store(), root)
}

pub fn any_enabled(root: &Path) -> bool {
    !store().enabled(root).is_empty()
}

/// `use_skill` for the chat.
pub fn run(root: &Path, args: &Value) -> Result<Used, String> {
    in_use::run(store(), root, args)
}

/// The skill a chat message was sent with.
pub fn chosen(root: &Path, name: &str) -> Result<Used, String> {
    in_use::chosen(store(), root, name)
}

/// A project's folder was renamed in Texo.
pub fn project_moved(from: &Path, to: &Path) {
    store().project_moved(from, to);
}

/// At most `max` characters, with "…" where something was cut.
fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        text.to_string()
    } else {
        format!("{}…", text.chars().take(max).collect::<String>().trim_end())
    }
}

/// Installs somebody else's skill in a test's own project.
#[cfg(test)]
pub fn add_for_test(root: &Path, name: &str, body: &str) {
    let mut files = files::Collector::default();
    files.add(files::SKILL_FILE, files::tests::skill_md(name, body).as_bytes(), false).expect("a good file");
    files.add("references/more.md", b"More about it", false).expect("a good file");
    let skill = files.finish(None).expect("a good skill");
    store().install(root, store::Scope::Project, &skill, store::Source::Folder { from: "test".into() }).expect("installed");
}

/// Installs one of Texo's skills in a test's own project.
#[cfg(test)]
pub fn add_bundled_for_test(root: &Path, name: &str) {
    store().install(root, store::Scope::Project, &bundled::find(name).expect("a bundled skill"), store::Source::Texo).expect("installed");
}
