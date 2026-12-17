//! "Polish the writing": the paper's prose, section by section.
//!
//! 1. One call reads the sections and answers with a style guide and the
//!    stiff places it found.
//! 2. The run waits for the user, who edits the guide and picks sections.
//! 3. Each section is rewritten in its own call. What must not change
//!    (numbers, citations, labels, maths, floats …) is compared
//!    ([`differences`]); a section that fails twice stays as it was.
//! 4. One compile check, then the report.
//!
//! Every finished section is saved as a checkpoint, so a stopped run goes
//! on with the next one. The changes are never applied automatically.

use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::polish_text::{differences, offset_of, parts_of, prose_words, rewritten, Part};
use super::{json_in_text, AgentKind, Limits, Outcome};
use crate::agents::run_loop::{LoopEnd, RunCx};
use crate::agents::tools::build;
use crate::agents::tools::registry::*;
use crate::agents::types::{cap, one_line, Phase, PhaseStatus, PlanItem, PlanStatus, Report, Step, StepKind};
use crate::ai::error::{AiError, AiResult, Kind};
use crate::ai::llm::Msg;

pub struct Polish;

const GUIDE_PROMPT: &str = include_str!("prompts/polish_guide.md");
const SECTION_PROMPT: &str = include_str!("prompts/polish_section.md");
pub const REPORT_KIND: &str = "polish";
pub const PLAN_KIND: &str = "polishPlan";
/// Shorter parts hold no prose worth a call.
const MIN_WORDS: usize = 25;
const MAX_PARTS: usize = 80;
/// How much of the paper the first call reads.
const READ_CHARS: usize = 90_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub quote: String,
    #[serde(default)]
    pub why: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PartStatus {
    #[default]
    Open,
    Polished,
    /// The rewrite changed nothing.
    Unchanged,
    /// The rewrite changed what must stay, so the text was left alone.
    Kept,
}

/// A part in the plan the user sees, in the checkpoint and in the report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedPart {
    pub n: usize,
    pub file: String,
    pub index: usize,
    pub heading: String,
    pub words: usize,
    pub polish: bool,
    #[serde(default)]
    pub places: Vec<Place>,
    #[serde(default)]
    pub status: PartStatus,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    guide: String,
    parts: Vec<PlannedPart>,
    /// The user agreed to the guide.
    agreed: bool,
}

impl AgentKind for Polish {
    fn id(&self) -> &'static str {
        "polish"
    }

    fn label(&self) -> &'static str {
        "Polish the writing"
    }

    fn system_prompt(&self) -> String {
        SECTION_PROMPT.to_string()
    }

    fn tool_names(&self) -> Vec<&'static str> {
        Vec::new()
    }

    fn limits(&self) -> Limits {
        Limits { max_steps: 200, timeout: Duration::from_secs(90 * 60), ..Limits::default() }
    }

    fn may_auto_apply(&self) -> bool {
        false
    }

    fn drive<'a>(&'a self, cx: &'a RunCx) -> BoxFut<'a, AiResult<Outcome>> {
        Box::pin(drive(self, cx))
    }
}

fn phases() -> Vec<Phase> {
    vec![Phase::new("guide", "Read the paper"), Phase::new("agree", "Agree on the style"), Phase::new("work", "Rewrite"), Phase::new("check", "Compile check")]
}

/// The `.tex` files of the document (`extra.file`, else the main document),
/// each where it is first included.
pub fn document_files(root: &Path, file: Option<&str>) -> Vec<String> {
    let main = file.map(str::to_string).or_else(|| crate::project::read_meta(root).and_then(|m| m.main_document));
    let inside = |p: &str| crate::fsops::resolve(root, p).is_ok_and(|f| f.is_file());
    let Some(main) = main.filter(|m| inside(m)) else {
        let mut all: Vec<String> = crate::project::list_files(root).into_iter().map(|f| f.path).filter(|p| p.to_lowercase().ends_with(".tex")).collect();
        all.sort();
        return all;
    };
    static INCLUDE: OnceLock<regex::Regex> = OnceLock::new();
    let re = INCLUDE.get_or_init(|| regex::Regex::new(r"(?m)^[^%\n]*?\\(?:input|include|subfile)\s*\{([^}]+)\}").expect("regex"));
    let mut out: Vec<String> = Vec::new();
    let mut stack = vec![main];
    while let Some(f) = stack.pop() {
        if out.contains(&f) || out.len() > 200 {
            continue;
        }
        let Ok(bytes) = std::fs::read(root.join(&f)) else { continue };
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let found: Vec<String> = re
            .captures_iter(&text)
            .map(|c| c[1].trim().replace('\\', "/").trim_start_matches("./").to_string())
            .map(|p| if p.to_lowercase().ends_with(".tex") { p } else { format!("{p}.tex") })
            .filter(|p| inside(p))
            .collect();
        out.push(f);
        stack.extend(found.into_iter().rev());
    }
    out
}

/// The document's parts that hold prose, in reading order.
fn paper_parts(cx: &RunCx) -> AiResult<Vec<Part>> {
    let file = cx.options().extra.as_ref().and_then(|e| e.get("file")).and_then(Value::as_str);
    let files = document_files(&cx.shared.root, file);
    let overlay = cx.shared.overlay.lock().unwrap_or_else(|e| e.into_inner());
    let mut out = Vec::new();
    for f in files {
        if let Ok(Some(text)) = overlay.peek(&f) {
            out.extend(parts_of(&f, &text).into_iter().filter(|p| prose_words(&p.text) >= MIN_WORDS));
        }
    }
    out.truncate(MAX_PARTS);
    if out.is_empty() {
        return Err(AiError::new(Kind::InvalidInput, "There is no text to polish in this document."));
    }
    Ok(out)
}

/// One call without tools; its text. `None` when the run's time is up.
async fn ask(cx: &RunCx, system: &str, user: String, sub: &str, note: &str) -> AiResult<Option<String>> {
    let mut spec = cx.default_spec(&Polish);
    spec.system = format!("{system}{}", cx.system_extra);
    spec.messages = vec![Msg::user(user)];
    spec.tools = Vec::new();
    // One more for a model that answers with nothing first.
    spec.max_steps = 2;
    spec.stream = false;
    spec.sub = Some(sub.to_string());
    spec.answer_note = Some(note.to_string());
    let out = cx.run_loop(spec).await?;
    Ok((out.end != LoopEnd::TimeLimit).then_some(out.text))
}

fn squash(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The guide and the stiff places, from the model's answer.
fn read_plan(v: &Value, parts: &[Part]) -> (String, Vec<PlannedPart>) {
    let guide = match v.get("guide") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(|r| format!("- {}", r.trim().trim_start_matches("- "))).collect::<Vec<_>>().join("\n"),
        Some(Value::String(s)) => s.trim().to_string(),
        _ => String::new(),
    };
    let said = v.get("sections").and_then(Value::as_array);
    let planned = parts.iter().enumerate().map(|(i, p)| {
        let s = said.and_then(|a| a.iter().find(|s| s.get("n").and_then(Value::as_u64) == Some(i as u64 + 1)));
        let text = squash(&p.text);
        let quoted = s.and_then(|s| s.get("places")).and_then(Value::as_array).into_iter().flatten();
        PlannedPart {
            n: i + 1,
            file: p.file.clone(),
            index: p.index,
            heading: p.heading.clone(),
            words: prose_words(&p.text),
            polish: s.and_then(|s| s.get("polish")).and_then(Value::as_bool).unwrap_or(true),
            places: quoted
                .filter_map(|q| serde_json::from_value::<Place>(q.clone()).ok())
                // Only words that are really there.
                .filter(|q| !q.quote.trim().is_empty() && text.contains(&squash(&q.quote)))
                .take(4)
                .collect(),
            status: PartStatus::Open,
            note: String::new(),
        }
    });
    (guide, planned.collect())
}

fn save(cx: &RunCx, state: &State) {
    let v = serde_json::to_value(state).unwrap_or_default();
    cx.shared.update(|run| run.checkpoint = Some(v));
}

fn sections(n: usize) -> String {
    if n == 1 { "1 section".into() } else { format!("{n} sections") }
}

async fn drive(kind: &Polish, cx: &RunCx) -> AiResult<Outcome> {
    let sh = &cx.shared;
    sh.set_phases(phases());
    sh.set_phase("guide", PhaseStatus::Active, None, None, None);
    let earlier: Option<State> = sh.previous.as_ref().and_then(|p| serde_json::from_value(p.checkpoint.clone()?).ok());
    let budget = cx.options().max_steps.unwrap_or(kind.limits().max_steps);
    let mut calls = 0u32;

    // 1. The guide.
    let mut state = match earlier {
        Some(s) => s,
        None => {
            let parts = paper_parts(cx)?;
            let each = (READ_CHARS / parts.len()).max(800);
            let listing: String =
                parts.iter().enumerate().map(|(i, p)| format!("=== Section {}: {} ({})\n{}\n\n", i + 1, p.heading, p.file, cap(p.text.trim(), each))).collect();
            let request = Some(cx.request().prompt.trim()).filter(|r| !r.is_empty()).unwrap_or("Polish the whole paper.");
            calls += 1;
            let user = format!("The user's request: {request}\n\nThe paper's sections:\n\n{listing}");
            let answer = ask(cx, GUIDE_PROMPT, user, "Style guide", "Written from your text").await?.unwrap_or_default();
            let v = json_in_text(&answer)
                .ok_or_else(|| AiError::new(Kind::Other, "The model's style guide couldn't be read. Try again, or choose another model."))?;
            let (guide, parts) = read_plan(&v, &parts);
            State { guide, parts, agreed: false }
        }
    };
    save(cx, &state);
    let found: usize = state.parts.iter().map(|p| p.places.len()).sum();
    sh.set_phase("guide", PhaseStatus::Done, Some(if found == 1 { "1 stiff place".into() } else { format!("{found} stiff places") }), None, None);

    // 2. The user's say.
    if !state.agreed {
        sh.set_phase("agree", PhaseStatus::Active, None, None, None);
        let answer = cx.await_input(json!({"type": PLAN_KIND, "guide": state.guide, "sections": state.parts})).await?;
        if answer.get("approved").and_then(Value::as_bool) != Some(true) {
            sh.update(|run| run.progress.skip_unfinished());
            return Ok(Outcome { message: Some("You closed the plan, so nothing was rewritten.".into()), ..Default::default() });
        }
        if let Some(g) = answer.get("guide").and_then(Value::as_str) {
            state.guide = cap(g.trim(), 6000);
        }
        if let Some(chosen) = answer.get("sections").and_then(Value::as_array) {
            for p in &mut state.parts {
                p.polish = chosen.iter().any(|n| n.as_u64() == Some(p.n as u64));
            }
        }
        state.agreed = true;
        save(cx, &state);
    }
    sh.set_phase("agree", PhaseStatus::Done, None, None, None);

    // 3. Section by section.
    let todo: Vec<usize> = (0..state.parts.len()).filter(|&i| state.parts[i].polish).collect();
    sh.set_plan(
        todo.iter()
            .map(|&i| {
                let p = &state.parts[i];
                PlanItem { n: p.n as u32, task: p.heading.clone(), status: plan_status(p.status), note: Some(p.note.clone()).filter(|n| !n.is_empty()) }
            })
            .collect(),
    );
    sh.set_phase("work", PhaseStatus::Active, None, None, None);
    let mut stopped: Option<String> = None;
    for i in todo.into_iter().filter(|&i| state.parts[i].status == PartStatus::Open).collect::<Vec<_>>() {
        if calls >= budget {
            stopped = Some(format!("It used all {budget} of its steps before it finished."));
            break;
        }
        let part = state.parts[i].clone();
        sh.update(|run| run.progress.update_plan(part.n as u32, PlanStatus::Active, None, None));
        let (status, note) = match polish_one(cx, &state.guide, &part, &mut calls).await {
            Ok(Some(done)) => done,
            Ok(None) => {
                stopped = Some("It ran out of time, so Texo stopped it.".into());
                break;
            }
            Err(e) if e.kind == Kind::Cancelled => return Err(e),
            Err(e) => {
                stopped = Some(e.message);
                break;
            }
        };
        state.parts[i].status = status;
        state.parts[i].note = note.clone();
        sh.update(|run| run.progress.update_plan(part.n as u32, plan_status(status), Some(note).filter(|n| !n.is_empty()), None));
        save(cx, &state);
    }
    sh.set_phase("work", if stopped.is_some() { PhaseStatus::Failed } else { PhaseStatus::Done }, None, None, None);

    // 4. It still has to compile.
    let count = |s: PartStatus| state.parts.iter().filter(|p| p.polish && p.status == s).count();
    let (polished, kept, open) = (count(PartStatus::Polished), count(PartStatus::Kept), count(PartStatus::Open));
    let compiled = if polished > 0 && stopped.is_none() && cx.env.build.is_some() { compile(cx).await? } else { None };
    match compiled {
        Some(true) => sh.set_phase("check", PhaseStatus::Done, Some("The document compiles".into()), None, None),
        Some(false) => sh.set_phase("check", PhaseStatus::Failed, Some("The document doesn't compile".into()), None, None),
        None => sh.set_phase("check", PhaseStatus::Skipped, None, None, None),
    }

    let mut summary = format!("Rewrote {}.", sections(polished));
    if kept > 0 {
        summary.push_str(&format!(" Left {} as it was, because the rewrite changed something that has to stay.", sections(kept)));
    }
    if open > 0 {
        summary.push_str(&format!(" Didn't get to {}.", sections(open)));
    }
    match compiled {
        Some(true) => summary.push_str(" The document compiles with the changes."),
        Some(false) => summary.push_str(" The document doesn't compile with the changes, so look at them closely."),
        None => {}
    }
    let data = json!({"summary": summary, "guide": state.guide, "sections": state.parts, "compiled": compiled});
    let report = Report { kind: REPORT_KIND.into(), data: data.as_object().cloned().unwrap_or_default() };
    Ok(Outcome { message: Some(summary), report: Some(report), stopped })
}

fn plan_status(s: PartStatus) -> PlanStatus {
    match s {
        PartStatus::Open => PlanStatus::Pending,
        PartStatus::Polished | PartStatus::Unchanged => PlanStatus::Done,
        PartStatus::Kept => PlanStatus::NotDone,
    }
}

/// Compiles the run's copy; `None` when Texo can't compile here.
async fn compile(cx: &RunCx) -> AiResult<Option<bool>> {
    let sh = &cx.shared;
    sh.set_phase("check", PhaseStatus::Active, None, None, None);
    let t = &cx.tool_cx;
    let started = Instant::now();
    let result = build::compile_check(t.build.clone(), t.root.clone(), t.overlay.clone(), cx.cancel()).await;
    cx.cancel().check()?;
    let Ok(text) = result else { return Ok(None) };
    let step = Step {
        n: 0,
        kind: StepKind::ToolCall,
        tool: Some(COMPILE_CHECK.into()),
        args: Some(json!({})),
        result_summary: one_line(&text, 160),
        result: Some(cap(&text, 2000)),
        text: None,
        ok: true,
        ms: started.elapsed().as_millis() as u64,
        at: 0,
        sub: None,
        notice: false,
        data: None,
    };
    sh.record(step, false);
    Ok(t.build.last().map(|r| r.status == crate::compile::Status::Success))
}

/// Rewrites one part; `None` when the time is up.
async fn polish_one(cx: &RunCx, guide: &str, part: &PlannedPart, calls: &mut u32) -> AiResult<Option<(PartStatus, String)>> {
    let sh = &cx.shared;
    let whole = sh.overlay.lock().unwrap_or_else(|e| e.into_inner()).peek(&part.file).ok().flatten();
    let now = whole.as_ref().and_then(|w| parts_of(&part.file, w).into_iter().find(|p| p.index == part.index && p.heading == part.heading));
    let (Some(whole), Some(now)) = (whole, now) else {
        return Ok(Some((PartStatus::Kept, "The section isn't where it was any more.".into())));
    };
    let mut base = format!("Style guide:\n{guide}\n\n");
    if !part.places.is_empty() {
        base.push_str("Stiff places found in the section:\n");
        base.extend(part.places.iter().map(|p| format!("- \"{}\": {}\n", p.quote, p.why)));
        base.push('\n');
    }
    base.push_str(&format!("The section ({}, in {}):\n```latex\n{}\n```", part.heading, part.file, now.text.trim()));
    let mut wrong: Vec<String> = Vec::new();
    for _ in 0..2 {
        let mut user = base.clone();
        if !wrong.is_empty() {
            user.push_str("\n\nAn earlier rewrite changed what has to stay:\n");
            user.extend(wrong.iter().take(12).map(|w| format!("- {w}\n")));
            user.push_str("Rewrite the section again and keep all of it exactly.");
        }
        *calls += 1;
        let Some(answer) = ask(cx, SECTION_PROMPT, user, &part.heading, "Rewritten").await? else { return Ok(None) };
        let Some(new) = rewritten(&answer, &now.text) else {
            wrong = vec!["The answer held no section.".into()];
            continue;
        };
        wrong = differences(&now.text, &new);
        if !wrong.is_empty() {
            continue;
        }
        if new == now.text {
            return Ok(Some((PartStatus::Unchanged, "It reads well as it is.".into())));
        }
        let at = offset_of(&part.file, &whole, part.index);
        let text = format!("{}{new}{}", &whole[..at], &whole[at + now.text.len()..]);
        sh.overlay
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .write(&part.file, &text, "Polished the writing")
            .map_err(|e| AiError::new(Kind::InvalidInput, e.to_string()))?;
        sh.update(|run| sh.sync_changes(run));
        return Ok(Some((PartStatus::Polished, String::new())));
    }
    Ok(Some((PartStatus::Kept, format!("Left as it was. {}", one_line(&wrong.join(" "), 200)))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plan_quotes_only_what_is_there() {
        let part = |h: &str, t: &str| Part { file: "a.tex".into(), index: 0, heading: h.into(), text: t.into() };
        let parts = [part("Intro", "We leverage\nthe cups."), part("End", "Fine.")];
        let v = json!({"guide": ["Say use.", "- Be plain."], "sections": [
            {"n": 1, "polish": true, "places": [{"quote": "We leverage the cups", "why": "inflated"}, {"quote": "We delve", "why": "made up"}, {"bad": 1}]},
            {"n": 2, "polish": false}]});
        let (guide, p) = read_plan(&v, &parts);
        assert_eq!(guide, "- Say use.\n- Be plain.");
        assert_eq!(p[0].places.len(), 1);
        assert!(p[0].polish && !p[1].polish);
        assert!(read_plan(&json!({}), &parts).1.iter().all(|p| p.polish));
    }

    #[test]
    fn the_files_of_the_document_come_in_reading_order() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir(d.path().join("s")).unwrap();
        for (f, t) in [("main.tex", "\\input{s/one}\n% \\input{old}\n\\include{s/two.tex}\\input{../x}"), ("s/one.tex", "\\input{s/deep}"), ("s/two.tex", ""), ("s/deep.tex", "\\input{main}"), ("old.tex", "")] {
            std::fs::write(d.path().join(f), t).unwrap();
        }
        assert_eq!(document_files(d.path(), Some("main.tex")), ["main.tex", "s/one.tex", "s/deep.tex", "s/two.tex"]);
        assert_eq!(document_files(d.path(), None).len(), 5, "no main document: every .tex file");
    }
}
