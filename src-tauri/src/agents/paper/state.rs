//! Everything a paper run has finished so far. It is saved with the run
//! after every finished part, so a stopped run can go on from there.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::facts::Fact;
use super::plan::{Outline, Picture};
use crate::agents::run_loop::RunCx;

const VERSION: u32 = 1;

/// What the user gave (`options.extra.paper`); every part may be missing.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Material {
    pub idea: String,
    /// Project paths of result files, logs and notes.
    pub files: Vec<String>,
    pub pictures: Vec<Picture>,
    pub venue: String,
    pub length: String,
}

/// Something the check took out of a draft.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Taken {
    /// `number`, `fact`, `citation` or `reference`.
    pub what: String,
    pub text: String,
    pub near: String,
}

/// A finished section, diagram or caption: still with its fact references.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Draft {
    pub latex: String,
    pub taken: Vec<Taken>,
    /// Why it isn't there or isn't right, in plain words.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Reference {
    pub key: String,
    pub title: String,
    pub year: Option<i32>,
    /// DOI or arXiv id.
    pub id: String,
    pub bibtex: String,
    /// What the paper is for, in the agent's words.
    pub why: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompileNote {
    /// `None`: it couldn't be checked.
    pub ok: Option<bool>,
    pub rounds: u32,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    pub version: u32,
    pub material: Material,
    /// The main document as it was when the run began.
    pub base: Option<String>,
    /// Files the run made itself (Python output) that facts come from.
    pub made_files: Vec<String>,
    pub facts: Vec<Fact>,
    /// The facts were collected / confirmed by the user.
    pub facts_found: bool,
    pub facts_confirmed: bool,
    pub facts_note: String,
    /// What to know about how the files were read.
    pub file_notes: Vec<String>,
    pub outline: Option<Outline>,
    pub outline_approved: bool,
    pub outline_note: String,
    /// Write to this file.
    pub target: String,
    pub references: Vec<Reference>,
    pub literature_done: bool,
    /// Section drafts by section id.
    pub drafts: BTreeMap<String, Draft>,
    /// Figure bodies by figure id.
    pub figures: BTreeMap<String, Draft>,
    pub edited: bool,
    pub editor_notes: String,
    pub compile: Option<CompileNote>,
    /// What wasn't done, and why.
    pub skipped: Vec<String>,
    pub warnings: Vec<String>,
}

impl State {
    pub fn new(material: Material) -> State {
        State { version: VERSION, material, ..Default::default() }
    }
    pub fn warn(&mut self, text: String) {
        if !self.warnings.contains(&text) {
            self.warnings.push(text);
        }
    }
    pub fn skip(&mut self, text: String) {
        if !self.skipped.contains(&text) {
            self.skipped.push(text);
        }
    }
}

// ------------------------------------------------------- the checkpoint --
// The only two places that know where a run keeps its state.

pub fn save_checkpoint(cx: &RunCx, state: &State) {
    let v = serde_json::to_value(state).unwrap_or(Value::Null);
    cx.shared.update(|run| run.checkpoint = Some(v));
}

/// What the earlier run had finished, when this one continues it.
pub fn load_checkpoint(cx: &RunCx) -> Option<State> {
    let v = cx.shared.previous.as_ref()?.checkpoint.clone()?;
    serde_json::from_value::<State>(v).ok().filter(|s| s.version == VERSION)
}
