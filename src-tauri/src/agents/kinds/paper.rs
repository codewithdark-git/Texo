//! The "Write a paper" kind.
//!
//! 1. Material and facts: code reads the data files into the facts sheet;
//!    an agent adds what stands in notes and logs, checked line by line.
//! 2. Pause: the user checks the sheet ([`FACTS_KIND`]).
//! 3. Outline with claims, figures and tables; pause until it is approved
//!    ([`OUTLINE_KIND`]).
//! 4. Writing: papers, diagrams and sections in parallel, then the parts
//!    that build on them, then an editor who reads the whole.
//! 5. Put together, compiled, mended (at most [`MAX_ROUNDS`] rounds) and
//!    reported. The changes always wait for the user's review.
//!
//! The state is saved after every finished part (`paper::state`), so a
//! stopped run goes on where it was.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use super::{json_in_text, AgentKind, Limits, Outcome};
use crate::agents::paper::assemble::Assembled;
use crate::agents::paper::data::{read_file, Source};
use crate::agents::paper::desk::{format_for, units, Desk};
use crate::agents::paper::facts::{apply_edits, extract, stale, Edit};
use crate::agents::paper::plan::{parse, tidy, Section};
use crate::agents::paper::render::{Figure, FigureKind};
use crate::agents::paper::state::{load_checkpoint, save_checkpoint, CompileNote, Draft, Material, State};
use crate::agents::paper::tools::{accept_diagram, accept_outline, accept_section, drop_diagram, SubmitDiagram, SubmitSection};
use crate::agents::paper::{report, roles, NOT_WRITTEN};
use crate::agents::run_loop::{LoopEnd, LoopOutcome, LoopSpec, RunCx};
use crate::agents::tools::build::compile_text;
use crate::agents::tools::registry::{BoxFut, COMPILE_CHECK};
use crate::agents::types::{cap, one_line, ChangeEntry, Phase, PhaseStatus, PlanItem, PlanStatus, Report, Step, StepKind};
use crate::ai::error::{AiError, AiResult, Kind};
use crate::ai::llm::Msg;
use crate::compile::{CompileResult, Status};
use crate::texlog::Severity;

pub struct Paper;

pub const FACTS_KIND: &str = "paperFacts";
pub const OUTLINE_KIND: &str = "paperOutline";
/// Compile rounds in all.
pub const MAX_ROUNDS: u32 = 3;
/// Roles working at the same time.
const TOGETHER: usize = 6;

impl AgentKind for Paper {
    fn id(&self) -> &'static str {
        "paper"
    }
    fn label(&self) -> &'static str {
        "Write a paper"
    }
    fn keeps_checkpoint(&self) -> bool {
        true
    }
    fn system_prompt(&self) -> String {
        roles::SECTION.to_string()
    }
    fn tool_names(&self) -> Vec<&'static str> {
        roles::builtins()
    }
    fn limits(&self) -> Limits {
        Limits { max_steps: 80, timeout: Duration::from_secs(4 * 3600), loop_guard: 4 }
    }
    /// Never saved without the user: the flag also stops automatic applying.
    fn check_changes(&self, changes: &mut [ChangeEntry]) {
        for c in changes {
            let why = if c.file.ends_with(".bib") {
                "New references. Check that each paper says what it is cited for."
            } else {
                "Written by AI agents. Check the numbers, the citations, the claims and every [TBD] before you use it."
            };
            c.attention.push(why.into());
        }
    }
    fn drive<'a>(&'a self, cx: &'a RunCx) -> BoxFut<'a, AiResult<Outcome>> {
        Box::pin(drive(self, cx))
    }
}

pub fn phases() -> Vec<Phase> {
    vec![
        Phase::new("read", "Read the material"),
        Phase::new("facts", "Facts (you check them)"),
        Phase::new("outline", "Outline (you approve it)"),
        Phase::new("draft", "Writing"),
        Phase::new("check", "Put together and compile"),
    ]
}

/// `options.extra.paper`; without it the prompt is the idea.
fn material(cx: &RunCx) -> Material {
    let mut m: Material = cx.options().extra.as_ref().and_then(|e| e.get("paper")).cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    if m.idea.trim().is_empty() {
        m.idea = cx.request().prompt.clone();
    }
    let clean = |p: &str| p.trim().replace('\\', "/").trim_start_matches("./").to_string();
    m.files = m.files.iter().map(|f| clean(f)).filter(|f| !f.is_empty()).collect();
    m.files.dedup();
    m.pictures.iter_mut().for_each(|p| p.path = clean(&p.path));
    m
}

fn other(message: impl Into<String>) -> AiError {
    AiError::new(Kind::Other, message)
}

async fn drive(kind: &Paper, cx: &RunCx) -> AiResult<Outcome> {
    let sh = &cx.shared;
    sh.set_phases(phases());
    sh.set_phase("read", PhaseStatus::Active, None, None, None);
    let (mut state, continued) = match load_checkpoint(cx) {
        Some(s) => (s, true),
        None => (State::new(material(cx)), false),
    };
    let (format, main) = format_for(cx, state.base.as_deref());
    state.base.get_or_insert(format.base.clone());
    // What was only marked as missing is written now.
    state.drafts.retain(|_, d| !d.latex.starts_with(NOT_WRITTEN));
    save_checkpoint(cx, &state);

    let mut sources: Vec<Source> = Vec::new();
    let mut unread: Vec<String> = Vec::new();
    for f in state.material.files.iter().chain(&state.made_files) {
        match read_file(&cx.tool_cx.root, &cx.tool_cx.overlay(), f) {
            Ok(s) => sources.push(s),
            Err(e) => unread.push(e),
        }
    }
    let bibs = {
        let o = cx.tool_cx.overlay();
        let files = o.list(Some("*.bib")).map(|x| x.0).unwrap_or_default();
        files.into_iter().filter_map(|(f, _)| o.peek(&f).ok().flatten().map(|t| (f, t))).collect::<Vec<_>>()
    };
    let desk = Desk { cx: cx.clone(), state: Arc::new(Mutex::new(state)), sources: Arc::new(Mutex::new(sources)), format: Arc::new(format), bibs: Arc::new(bibs) };
    if continued {
        sh.notice("Continuing where the paper was left. Finished parts are kept.");
        let old = { let s = desk.sources.lock().unwrap_or_else(|e| e.into_inner()); desk.read(|st| if st.facts_confirmed { stale(&st.facts, &s) } else { Vec::new() }) };
        if !old.is_empty() {
            desk.change(|s| old.into_iter().for_each(|w| s.warn(w)));
        }
    }
    if !unread.is_empty() {
        unread.iter().for_each(|u| sh.notice(u));
        desk.change(|s| unread.into_iter().for_each(|u| s.skip(u)));
    }
    let (files, pictures) = desk.read(|s| (s.material.files.len(), s.material.pictures.len()));
    sh.set_phase("read", PhaseStatus::Done, Some(format!("{files} {}, {pictures} {}", if files == 1 { "file" } else { "files" }, if pictures == 1 { "picture" } else { "pictures" })), None, None);

    if !confirm_facts(kind, &desk).await? {
        return Ok(stopped(&desk, "You stopped before the facts were confirmed."));
    }
    if !approve_outline(kind, &desk, main.as_deref()).await? {
        return Ok(stopped(&desk, "You stopped before the writing started."));
    }
    write(kind, &desk).await?;
    let (text, stop) = finish(kind, &desk, main.as_deref()).await?;
    Ok(Outcome { message: Some(text), report: Some(report::build(&desk)), stopped: stop })
}

/// The user ended the run at a pause: nothing is written, the state stays.
fn stopped(desk: &Desk, why: &str) -> Outcome {
    desk.cx.shared.update(|run| run.progress.skip_unfinished());
    let data = desk.read(|s| {
        let mut d = Map::new();
        d.insert("title".into(), json!(s.outline.as_ref().map(|o| o.title.clone()).unwrap_or_default()));
        d.insert("summary".into(), json!(format!("{why} No files were changed.")));
        d.insert("skipped".into(), json!(s.skipped));
        d
    });
    Outcome { message: Some(format!("{why} What is done so far is kept, and you can continue.")), report: Some(Report { kind: report::REPORT_KIND.into(), data }), stopped: Some(why.to_string()) }
}

/// A loop that ran out of time ends the run; the state is saved, so it can
/// be continued.
fn in_time(out: LoopOutcome) -> AiResult<LoopOutcome> {
    if out.end == LoopEnd::TimeLimit {
        return Err(other("The time for this run is used up. Everything finished so far is kept: continue the run to go on."));
    }
    Ok(out)
}

// --------------------------------------------------------------- facts --

async fn confirm_facts(kind: &Paper, desk: &Desk) -> AiResult<bool> {
    let (cx, sh) = (&desk.cx, &desk.cx.shared);
    if desk.read(|s| s.facts_confirmed) {
        sh.set_phase("facts", PhaseStatus::Done, Some("Confirmed".into()), None, None);
        return Ok(true);
    }
    sh.set_phase("facts", PhaseStatus::Active, Some("Reading the numbers".into()), None, None);
    if !desk.read(|s| s.facts_found) {
        let sources = desk.sources.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let (facts, notes) = extract(&sources);
        let number = |t: &str| t.chars().any(|c| c.is_ascii_digit());
        let ask = !sources.is_empty() || desk.read(|s| number(&s.material.idea));
        desk.change(|s| {
            s.facts = facts;
            s.file_notes = notes;
        });
        if ask {
            let out = in_time(cx.run_loop(roles::facts(desk, kind)).await?)?;
            if !matches!(out.end, LoopEnd::Finished | LoopEnd::Report) {
                desk.change(|s| s.warn(format!("The agent that looks for numbers stopped early. {}", out.end_message())));
            }
        }
        desk.change(|s| s.facts_found = true);
    }
    let count = desk.read(|s| s.facts.len());
    sh.set_phase("facts", PhaseStatus::Active, Some(format!("{count} to check")), None, None);
    let message = if count == 0 {
        "Texo found no numbers. Add facts yourself, or go on: results will be marked as to be filled in."
    } else {
        "Check the facts. Only ticked ones may be used as results in the paper."
    };
    let answer = cx.await_input(json!({"type": FACTS_KIND, "count": count, "message": message})).await?;
    if answer.get("approved").and_then(Value::as_bool).unwrap_or(answer == Value::Bool(true)) {
        let list = |k: &str| -> Vec<Edit> { answer.get(k).cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default() };
        let note = answer.get("note").and_then(Value::as_str).unwrap_or_default().trim().to_string();
        let tables = desk.tables();
        let used = desk.change(|s| {
            apply_edits(&mut s.facts, &list("facts"), &list("added"), &tables);
            s.facts_note = note;
            s.facts_confirmed = true;
            s.facts.iter().filter(|f| f.used).count()
        });
        sh.set_phase("facts", PhaseStatus::Done, Some(format!("{used} confirmed")), None, None);
        return Ok(true);
    }
    Ok(false)
}

// ------------------------------------------------------------- outline --

async fn make_outline(kind: &Paper, desk: &Desk, again: Option<&str>) -> AiResult<()> {
    let cx = &desk.cx;
    let before = desk.read(|s| s.outline.clone());
    if again.is_some() {
        // Off the desk, so it shows whether a new one came.
        desk.change(|s| s.outline = None);
    }
    let first = roles::outline(desk, kind, again.zip(before.as_ref()));
    let mut out = in_time(cx.run_loop(first.clone()).await?)?;
    for _ in 0..2 {
        if desk.read(|s| s.outline.is_some()) {
            return Ok(());
        }
        // Handed in as text instead of through the tool.
        let ask = match json_in_text(&out.text) {
            Some(v) => match accept_outline(desk, &v, true) {
                Ok(_) => return Ok(()),
                Err(e) => e,
            },
            None => "The outline hasn't been handed in. Call submit_outline now with the whole outline.".into(),
        };
        if !matches!(out.end, LoopEnd::Finished | LoopEnd::Report) {
            break;
        }
        let mut next = first.clone();
        next.messages = out.messages.clone();
        next.messages.push(Msg::user(ask));
        next.max_steps = 6;
        out = in_time(cx.run_loop(next).await?)?;
    }
    if desk.read(|s| s.outline.is_some()) {
        return Ok(());
    }
    if before.is_some() {
        desk.change(|s| s.outline = before);
        desk.cx.shared.notice("The outline couldn't be changed that way, so it is as it was.");
        return Ok(());
    }
    let why = out.end_message();
    Err(other(format!("The AI didn't hand in an outline. {} Continue the run to try again, or pick another model.", if why.is_empty() { "Its answer couldn't be read." } else { &why })))
}

async fn approve_outline(kind: &Paper, desk: &Desk, main: Option<&str>) -> AiResult<bool> {
    let (cx, sh) = (&desk.cx, &desk.cx.shared);
    if desk.read(|s| s.outline_approved) {
        sh.set_phase("outline", PhaseStatus::Done, Some("Approved".into()), None, None);
        return Ok(true);
    }
    sh.set_phase("outline", PhaseStatus::Active, Some("Planning".into()), None, None);
    let has_text = desk.format.has_own_text;
    let new_file = free_name(desk);
    if desk.read(|s| s.outline.is_none()) {
        make_outline(kind, desk, None).await?;
    }
    loop {
        sh.set_phase("outline", PhaseStatus::Active, Some("Waiting for you".into()), None, None);
        let payload = json!({
            "type": OUTLINE_KIND,
            "message": "Check the outline: edit, reorder or switch off what you don't want, then start the writing.",
            // Where it can go; the first is what Texo suggests.
            "targets": match main {
                Some(m) if has_text => json!([new_file, m]),
                Some(m) => json!([m, new_file]),
                None => json!([new_file]),
            },
            "mainHasText": has_text,
        });
        let answer = cx.await_input(payload).await?;
        let note = answer.get("note").and_then(Value::as_str).unwrap_or_default().trim().to_string();
        let approved = answer.get("approved").and_then(Value::as_bool).unwrap_or(answer == Value::Bool(true));
        if !approved {
            if answer.get("again").and_then(Value::as_bool) == Some(true) && !note.is_empty() {
                sh.set_phase("outline", PhaseStatus::Active, Some("Changing the outline".into()), None, None);
                make_outline(kind, desk, Some(&note)).await?;
                continue;
            }
            return Ok(false);
        }
        let (facts, pictures, old) = desk.read(|s| (s.facts.clone(), s.material.pictures.clone(), s.outline.clone().unwrap_or_default()));
        let edited = answer.get("outline").filter(|v| v.is_object()).map(parse).filter(|o| o.sections().count() > 0).unwrap_or(old);
        let (outline, wrong) = tidy(edited, &facts, &desk.tables(), &pictures);
        let wish = answer.get("target").and_then(Value::as_str).unwrap_or_default();
        let target = match main {
            Some(m) if wish == m || wish.is_empty() && !has_text => m.to_string(),
            _ => new_file.clone(),
        };
        let count = desk.change(|s| {
            wrong.into_iter().for_each(|w| s.skip(w));
            s.outline = Some(outline);
            s.outline_note = note;
            s.outline_approved = true;
            s.target = target;
            s.outline.as_ref().map(|o| o.sections().count()).unwrap_or(0)
        });
        sh.set_phase("outline", PhaseStatus::Done, Some(format!("{count} sections")), None, None);
        return Ok(true);
    }
}

/// `paper.tex`, or the first free name after it.
fn free_name(desk: &Desk) -> String {
    let o = desk.cx.tool_cx.overlay();
    std::iter::once("paper.tex".to_string())
        .chain((2..100).map(|n| format!("paper-{n}.tex")))
        .find(|f| !matches!(o.peek(f), Ok(Some(_)) | Err(_)))
        .unwrap_or_else(|| "paper-new.tex".into())
}

// ------------------------------------------------------------- writing --

enum Job {
    Literature,
    Diagram(Figure, Arc<SubmitDiagram>),
    Section(Section, Arc<SubmitSection>),
}

fn plan(desk: &Desk) -> Vec<PlanItem> {
    desk.read(|s| {
        units(s)
            .into_iter()
            .enumerate()
            .map(|(i, (u, name))| {
                let done = match u.as_str() {
                    "literature" => s.literature_done,
                    "edit" => s.edited,
                    "compile" => false,
                    _ => match u.strip_prefix("figure:") {
                        Some(f) => s.figures.contains_key(f),
                        None => s.drafts.contains_key(&u),
                    },
                };
                PlanItem { n: i as u32 + 1, task: name, status: if done { PlanStatus::Done } else { PlanStatus::Pending }, note: None }
            })
            .collect()
    })
}

async fn write(kind: &Paper, desk: &Desk) -> AiResult<()> {
    let (cx, sh) = (&desk.cx, &desk.cx.shared);
    sh.update(|run| {
        run.progress.set_phase("draft", PhaseStatus::Active, None, None, None);
        run.progress.set_plan(plan(desk));
    });
    desk.draw();
    for stage in 0..3u8 {
        let (outline, drafts, figures, literature) = desk.read(|s| (s.outline.clone().unwrap_or_default(), s.drafts.clone(), s.figures.clone(), s.literature_done));
        let mut jobs: Vec<Job> = Vec::new();
        if stage == 0 {
            if !literature && cx.env.net.is_none() {
                desk.change(|s| {
                    s.literature_done = true;
                    s.skip("No papers were searched: web access isn't available in this run.".into());
                });
                desk.mark("literature", PlanStatus::Skipped, Some("No web access".into()));
            } else if !literature {
                jobs.push(Job::Literature);
            }
            jobs.extend(outline.used_figures().into_iter().filter(|f| f.kind == FigureKind::Diagram && !figures.contains_key(&f.id)).map(|f| Job::Diagram(f.clone(), SubmitDiagram::new(desk.clone(), f.clone()))));
        }
        jobs.extend(outline.sections().filter(|x| x.kind.stage() == stage && !drafts.contains_key(&x.id)).map(|x| Job::Section(x.clone(), SubmitSection::new(desk.clone(), x.clone()))));
        let mut jobs = jobs.into_iter().peekable();
        while jobs.peek().is_some() {
            let batch: Vec<Job> = jobs.by_ref().take(TOGETHER).collect();
            let specs: Vec<LoopSpec> = batch
                .iter()
                .map(|j| match j {
                    Job::Literature => roles::literature(desk, kind),
                    Job::Diagram(f, t) => roles::diagram(desk, kind, f, t.clone(), None),
                    Job::Section(x, t) => roles::section(desk, kind, x, t.clone(), None),
                })
                .collect();
            for j in &batch {
                let unit = match j {
                    Job::Literature => "literature".to_string(),
                    Job::Diagram(f, _) => format!("figure:{}", f.id),
                    Job::Section(x, _) => x.id.clone(),
                };
                desk.mark(&unit, PlanStatus::Active, None);
            }
            let outs = cx.sub_runs_with(specs.clone(), |_, _| {}).await;
            cx.cancel().check()?;
            let mut failed: Option<AiError> = None;
            for ((job, spec), out) in batch.iter().zip(specs).zip(outs) {
                let done = match out.and_then(in_time) {
                    Ok(out) => settle_job(desk, job, spec, out).await,
                    Err(e) => Err(e),
                };
                if let Err(e) = done {
                    if e.kind == Kind::Cancelled {
                        return Err(e);
                    }
                    failed.get_or_insert(e);
                }
            }
            // The other roles' work is saved; the run can go on later.
            if let Some(mut e) = failed {
                e.message = format!("{} The finished parts are kept: continue the run to go on.", e.message.trim_end());
                return Err(e);
            }
        }
    }
    edit(kind, desk).await?;
    sh.set_phase("draft", PhaseStatus::Done, None, None, None);
    Ok(())
}

/// What a role left: usually its work is on the desk already (its tool put
/// it there). Text instead of a tool call is taken too, after one more try.
async fn settle_job(desk: &Desk, job: &Job, spec: LoopSpec, out: LoopOutcome) -> AiResult<()> {
    let cx = &desk.cx;
    let again = |ask: String| {
        let mut next = spec.clone();
        next.messages = out.messages.clone();
        next.messages.push(Msg::user(ask));
        next.max_steps = 6;
        next
    };
    let ended = matches!(out.end, LoopEnd::Finished | LoopEnd::Report);
    match job {
        Job::Literature => {
            let n = desk.change(|s| {
                s.literature_done = true;
                if s.references.is_empty() {
                    s.skip("No related papers were added. Add the ones you know yourself.".into());
                }
                if !ended {
                    s.warn(format!("The search for papers stopped early. {}", out.end_message()));
                }
                s.references.len()
            });
            desk.mark("literature", if n > 0 { PlanStatus::Done } else { PlanStatus::NotDone }, Some(format!("{n} added")));
        }
        Job::Diagram(f, _) => {
            let have = || desk.read(|s| s.figures.contains_key(&f.id));
            if have() {
                return Ok(());
            }
            if accept_diagram(desk, f, &out.text, false).is_err() {
                if ended {
                    let o = in_time(cx.run_loop(again("The diagram hasn't been handed in. Call submit_diagram now.".into())).await?)?;
                    if !have() {
                        let _ = accept_diagram(desk, f, &o.text, true);
                    }
                }
                if !have() {
                    drop_diagram(desk, f, "It couldn't be drawn.");
                }
            }
        }
        Job::Section(x, tool) => {
            let have = || desk.read(|s| s.drafts.contains_key(&x.id));
            if have() {
                return Ok(());
            }
            let mut text = out.text.clone();
            let looks_written = text.split_whitespace().count() > 40;
            match accept_section(desk, x, &text, tool.tried() && looks_written) {
                Ok(_) => return Ok(()),
                Err(wrong) if ended => {
                    let ask = if looks_written { wrong } else { "The section hasn't been handed in. Call submit_section now with the whole section.".into() };
                    let o = in_time(cx.run_loop(again(ask)).await?)?;
                    if o.text.split_whitespace().count() > 40 {
                        text = o.text;
                    }
                }
                Err(_) => {}
            }
            if !have() && (text.split_whitespace().count() <= 40 || accept_section(desk, x, &text, true).is_err()) {
                let why = out.end_message();
                let why = if why.is_empty() { "The AI didn't hand it in.".to_string() } else { why };
                desk.change(|s| {
                    s.skip(format!("The section \"{}\" wasn't written. {why}", x.title));
                    s.drafts.insert(x.id.clone(), Draft { latex: format!("{NOT_WRITTEN}]"), problem: Some(why.clone()), ..Default::default() });
                });
                desk.mark(&x.id, PlanStatus::NotDone, Some(why));
            }
        }
    }
    Ok(())
}

async fn edit(kind: &Paper, desk: &Desk) -> AiResult<()> {
    if desk.read(|s| s.edited) {
        return Ok(());
    }
    desk.mark("edit", PlanStatus::Active, None);
    let out = in_time(desk.cx.run_loop(roles::editor(desk, kind)).await?)?;
    let ended = matches!(out.end, LoopEnd::Finished | LoopEnd::Report);
    desk.change(|s| {
        s.edited = true;
        s.editor_notes = cap(out.text.trim(), 3000);
        if !ended {
            s.warn(format!("The last reading of the whole paper stopped early. {}", out.end_message()));
        }
    });
    desk.mark("edit", if ended { PlanStatus::Done } else { PlanStatus::Partly }, None);
    Ok(())
}

// -------------------------------------------------- compile and finish --

/// Every draft once more against what is really there now (a figure that
/// was left out, a section switched off).
fn last_check(desk: &Desk) {
    let drafts = desk.read(|s| s.drafts.clone());
    for (id, d) in drafts {
        let again = desk.settle(&d.latex);
        if !again.taken.is_empty() {
            desk.change(|s| {
                if let Some(x) = s.drafts.get_mut(&id) {
                    x.latex = again.latex;
                    x.taken.extend(again.taken);
                }
            });
        }
    }
}

/// Puts the paper into the run's changes.
fn put(desk: &Desk) -> AiResult<(Assembled, Vec<(String, String)>)> {
    let (a, files) = desk.files();
    {
        let mut o = desk.cx.tool_cx.overlay();
        for (i, (f, text)) in files.iter().enumerate() {
            let why = if i == 0 { "The paper, written from your material" } else { "References found for the paper" };
            o.write(f, text, why).map_err(|e| other(e.to_string()))?;
        }
    }
    let sh = &desk.cx.shared;
    sh.update(|run| sh.sync_changes(run));
    Ok((a, files))
}

async fn compile(desk: &Desk, main: &str, text: &str) -> AiResult<Result<CompileResult, String>> {
    let t = &desk.cx.tool_cx;
    let mut files = t.overlay().shadow_files();
    // The private copy compiles the main document: the paper takes its
    // place there, also when it goes to a file of its own.
    files.retain(|(f, _)| f != main);
    files.push((main.to_string(), Some(text.to_string())));
    let (build, root, main) = (t.build.clone(), t.root.clone(), main.to_string());
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let mut work = tokio::task::spawn_blocking(move || build.compile(&root, &files, Some(&main), flag));
    let got = desk.cx.cancel().run(async { (&mut work).await.map_err(|_| other("The compile crashed.")) }).await;
    match got {
        Ok(r) => Ok(r.map_err(|e| e.to_string())),
        Err(e) => {
            stop.store(true, Ordering::SeqCst);
            if !work.is_finished() {
                let _ = work.await;
            }
            Err(e)
        }
    }
}

fn compile_step(text: &str, ok: bool, ms: u64) -> Step {
    Step { n: 0, kind: StepKind::ToolCall, tool: Some(COMPILE_CHECK.into()), args: Some(json!({})), result_summary: one_line(text, 160), result: Some(cap(text, 2000)), text: None, ok, ms, at: 0, sub: None, notice: false, data: None }
}

/// The errors by the part of the paper they are in.
pub fn errors_by_unit(a: &Assembled, r: &CompileResult, main: &str) -> Vec<(String, Vec<String>)> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    let lines: Vec<&str> = a.text.lines().collect();
    let name = main.rsplit('/').next().unwrap_or(main);
    for i in r.issues.iter().filter(|i| i.severity == Severity::Error) {
        if i.file.as_deref().is_some_and(|f| f.rsplit(['/', '\\']).next() != Some(name)) {
            continue;
        }
        let Some((line, unit)) = i.line.and_then(|l| a.unit_at(l).map(|u| (l, u))) else { continue };
        let source = lines.get(line as usize - 1).map(|l| one_line(l, 200)).unwrap_or_default();
        let text = format!("{} (at: {source})", one_line(&i.message, 200));
        match out.iter_mut().find(|(u, _)| u == unit) {
            Some((_, e)) => e.push(text),
            None => out.push((unit.to_string(), vec![text])),
        }
    }
    out
}

/// Assembles, compiles and mends. Returns the closing words, and why the
/// run counts as stopped early, if it does.
async fn finish(kind: &Paper, desk: &Desk, main: Option<&str>) -> AiResult<(String, Option<String>)> {
    let sh = &desk.cx.shared;
    sh.set_phase("check", PhaseStatus::Active, None, None, None);
    desk.mark("compile", PlanStatus::Active, None);
    last_check(desk);
    let mut drawn_again: Vec<String> = Vec::new();
    let mut round = 0;
    let note = loop {
        let (a, files) = put(desk)?;
        let Some(main) = main else {
            break CompileNote { ok: None, rounds: 0, text: "The project has no main document, so the paper wasn't compiled.".into() };
        };
        round += 1;
        sh.set_phase("check", PhaseStatus::Active, Some(format!("Compile round {round}")), None, None);
        let began = Instant::now();
        let r = match compile(desk, main, &files[0].1).await? {
            Ok(r) => r,
            Err(e) => break CompileNote { ok: None, rounds: round - 1, text: e },
        };
        let ok = r.status == Status::Success;
        let text = compile_text(&r, round);
        sh.record(compile_step(&text, ok, began.elapsed().as_millis() as u64), false);
        if matches!(r.status, Status::NoEngine | Status::NoMainDocument) {
            break CompileNote { ok: None, rounds: round, text };
        }
        let wrong = errors_by_unit(&a, &r, main);
        if ok || round >= MAX_ROUNDS || wrong.is_empty() {
            break CompileNote { ok: Some(ok), rounds: round, text: if ok { "It compiles.".into() } else { text } };
        }
        mend(kind, desk, wrong, &mut drawn_again).await?;
    };
    let ok = note.ok;
    let words = match ok {
        Some(true) => "It compiles.",
        Some(false) => "It doesn't compile yet; the report lists the errors.",
        None => "It wasn't compiled here.",
    };
    desk.change(|s| s.compile = Some(note.clone()));
    desk.mark("compile", match ok { Some(true) => PlanStatus::Done, Some(false) => PlanStatus::NotDone, None => PlanStatus::Skipped }, Some(words.into()));
    sh.set_phase("check", if ok == Some(false) { PhaseStatus::Failed } else { PhaseStatus::Done }, Some(words.into()), None, None);
    let target = desk.read(|s| s.target.clone());
    Ok((format!("The paper is in {target}. {words} Read the report first: it lists what you still have to check and fill in. Nothing is saved until you accept the changes."), None))
}

/// One round of repairs: each broken part goes back to its writer.
async fn mend(kind: &Paper, desk: &Desk, wrong: Vec<(String, Vec<String>)>, drawn_again: &mut Vec<String>) -> AiResult<()> {
    let outline = desk.read(|s| s.outline.clone().unwrap_or_default());
    let (mut jobs, mut specs) = (Vec::new(), Vec::new());
    for (unit, errors) in wrong.into_iter().take(TOGETHER) {
        let list = errors.iter().take(8).map(|e| format!("- {e}")).collect::<Vec<_>>().join("\n");
        if let Some(id) = unit.strip_prefix("figure:") {
            let Some(f) = outline.figure(id).cloned() else { continue };
            if f.kind != FigureKind::Diagram {
                // Texo drew it: nothing a model could mend.
                let why = format!("It didn't compile: {}", one_line(&errors[0], 200));
                desk.change(|s| {
                    s.skip(format!("The figure \"{}\" was left out. {why}", one_line(&f.caption, 80)));
                    s.figures.insert(f.id.clone(), Draft { problem: Some(why.clone()), ..Default::default() });
                });
                desk.mark(&unit, PlanStatus::Skipped, Some(why));
                continue;
            }
            if drawn_again.contains(&f.id) {
                drop_diagram(desk, &f, "It didn't compile.");
                continue;
            }
            drawn_again.push(f.id.clone());
            let old = desk.read(|s| s.figures.get(&f.id).map(|d| d.latex.clone()).unwrap_or_default());
            let ask = format!("Your last version doesn't compile:\n{list}\n\nThe last version:\n{old}\n\nMend it and hand in the whole picture.");
            let tool = SubmitDiagram::new(desk.clone(), f.clone());
            specs.push(roles::diagram(desk, kind, &f, tool.clone(), Some(&ask)));
            jobs.push(Job::Diagram(f, tool));
        } else if let Some(x) = outline.sections().find(|x| x.id == unit).cloned() {
            let old = desk.read(|s| s.drafts.get(&x.id).map(|d| d.latex.clone()).unwrap_or_default());
            let ask = format!("The section is written but doesn't compile:\n{list}\n\nThe section as it is:\n{old}\n\nMend only what breaks the LaTeX, change nothing else, and hand in the whole section. Keep every [TBD] item.");
            let tool = SubmitSection::new(desk.clone(), x.clone());
            specs.push(roles::section(desk, kind, &x, tool.clone(), Some(&ask)));
            jobs.push(Job::Section(x, tool));
        }
    }
    let outs = desk.cx.sub_runs_with(specs, |_, _| {}).await;
    desk.cx.cancel().check()?;
    for out in outs {
        // A repair that fails leaves the part as it was.
        if let Err(e) = out {
            if e.kind == Kind::Cancelled {
                return Err(e);
            }
            desk.change(|s| s.warn(format!("A repair didn't work: {}", e.message)));
        }
    }
    last_check(desk);
    Ok(())
}

#[cfg(test)]
#[path = "paper_tests.rs"]
mod tests;
