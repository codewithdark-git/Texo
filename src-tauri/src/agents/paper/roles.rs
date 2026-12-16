//! What each role of a paper run is told: its prompt, its tools and the
//! material it needs, no more.

use std::sync::Arc;

use super::desk::Desk;
use super::facts::{usable, Fact, From};
use super::plan::{Outline, Section, SectionKind};
use super::render::{Figure, FigureKind};
use super::state::State;
use super::tools::*;
use crate::agents::kinds::AgentKind;
use crate::agents::run_loop::LoopSpec;
use crate::agents::tools::collect::{DATASET_DETAILS, SEARCH_DATASETS};
use crate::agents::tools::registry::*;
use crate::agents::types::{cap, one_line};
use crate::ai::llm::{Msg, Part};

const FACTS: &str = include_str!("../kinds/prompts/paper_facts.md");
const OUTLINE: &str = include_str!("../kinds/prompts/paper_outline.md");
const LITERATURE_PROMPT: &str = include_str!("../kinds/prompts/paper_literature.md");
pub const SECTION: &str = include_str!("../kinds/prompts/paper_section.md");
const DIAGRAM: &str = include_str!("../kinds/prompts/paper_diagram.md");
const EDITOR: &str = include_str!("../kinds/prompts/paper_editor.md");

/// Tools that run the project's own Python. They exist only where the user
/// allowed it; a run without them works too.
const PYTHON: &[&str] = CODE;
const DATASETS: &[&str] = &[SEARCH_DATASETS, DATASET_DETAILS];

/// The tools of Texo some role uses. Each role picks its own from these.
pub fn builtins() -> Vec<&'static str> {
    [FS_READ, &[SEARCH_PAPERS, LIBRARY_SEARCH, PAPER_DETAILS], PYTHON, DATASETS].concat()
}

struct Role<'a> {
    prompt: &'a str,
    builtins: Vec<&'static str>,
    own: Vec<Arc<dyn Tool>>,
    text: String,
    lane: &'a str,
    steps: u32,
}

fn spec(desk: &Desk, kind: &dyn AgentKind, r: Role) -> LoopSpec {
    let cx = &desk.cx;
    let mut s = cx.default_spec(kind);
    s.system = format!("{}{}", r.prompt, cx.system_extra);
    s.tools.retain(|t| r.builtins.contains(&t.spec().name.as_str()));
    s.tools.extend(r.own);
    // Files the user added to the request itself.
    let mut content = if cx.request().attachments.is_empty() { Vec::new() } else { cx.user_parts.clone() };
    content.push(Part::Text { text: r.text });
    s.messages = vec![Msg::User { content }];
    s.max_steps = cx.options().max_steps.unwrap_or(r.steps).clamp(3, 120).min(r.steps);
    s.sub = Some(r.lane.to_string());
    s
}

fn numbered(text: &str) -> String {
    text.lines().enumerate().map(|(i, l)| format!("{}| {l}\n", i + 1)).collect()
}

/// Facts as lines: those asked for first, then calculations, then the
/// single values, up to `max`.
fn fact_lines(facts: &[Fact], first: &[String], max: usize) -> String {
    let mut list: Vec<&Fact> = usable(facts).collect();
    list.sort_by_key(|f| if first.contains(&f.id) { 0 } else { match f.source { From::Calc { .. } => 1, From::Text { .. } | From::User => 1, From::Cell { .. } => 2 } });
    let total = list.len();
    if total == 0 {
        return "There are no facts. Every result must be written as [TBD: what is missing].\n".into();
    }
    let mut s: String = list.iter().take(max).map(|f| format!("{}\n", f.line())).collect();
    if total > max {
        s.push_str(&format!("({} more facts; use {FIND_FACTS} to look them up.)\n", total - max));
    }
    s
}

fn wishes(s: &State) -> String {
    let m = &s.material;
    let mut t = format!("The user's description:\n{}\n", if m.idea.trim().is_empty() { "(none given)".into() } else { cap(&m.idea, 20_000) });
    if !m.venue.trim().is_empty() {
        t.push_str(&format!("\nWhere it will be submitted: {}\n", one_line(&m.venue, 300)));
    }
    if !m.length.trim().is_empty() {
        t.push_str(&format!("Length: {}\n", one_line(&m.length, 100)));
    }
    for (what, note) in [("facts", &s.facts_note), ("outline", &s.outline_note)] {
        if !note.trim().is_empty() {
            t.push_str(&format!("\nThe user's note on the {what}: {}\n", cap(note, 4000)));
        }
    }
    t
}

pub fn facts(desk: &Desk, kind: &dyn AgentKind) -> LoopSpec {
    let sources = desk.sources.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let text = desk.read(|s| {
        format!(
            "{} (the file name \"your description\"), with line numbers:\n{}\n{}\nThe facts sheet so far:\n{}",
            "The user's description",
            numbered(&cap(&s.material.idea, 20_000)),
            describe_sources(&sources, 24_000),
            fact_lines(&s.facts, &[], 150)
        )
    });
    let own: Vec<Arc<dyn Tool>> = vec![Arc::new(AddFact(desk.clone())), Arc::new(PickValue(desk.clone())), Arc::new(Calculate(desk.clone())), Arc::new(FindFacts(desk.clone()))];
    spec(desk, kind, Role { prompt: FACTS, builtins: [&[READ_FILE, SEARCH], PYTHON, DATASETS].concat(), own, text, lane: "Facts", steps: 80 })
}

pub fn outline(desk: &Desk, kind: &dyn AgentKind, again: Option<(&str, &Outline)>) -> LoopSpec {
    let sources = desk.sources.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let text = desk.read(|s| {
        let mut t = wishes(s);
        t.push_str(&format!("\nThe material:\n{}", describe_sources(&sources, 6_000)));
        if s.material.pictures.is_empty() {
            t.push_str("The user added no pictures.\n");
        }
        for p in &s.material.pictures {
            t.push_str(&format!("Picture {}: {}\n", p.path, if p.caption.is_empty() { "(no caption)" } else { &p.caption }));
        }
        let heads = headings(&desk.format.base);
        if !heads.is_empty() {
            t.push_str(&format!("\nSections in the project's template: {}\n", heads.join("; ")));
        }
        if desk.format.two_column {
            t.push_str("The format has two columns, so charts are narrow.\n");
        }
        t.push_str(&format!("\nThe confirmed facts:\n{}", fact_lines(&s.facts, &[], 220)));
        if let Some((note, o)) = again {
            t.push_str(&format!("\nYour last outline:\n{}\n\nThe user wants it changed: {note}\nHand in the whole new outline.", serde_json::to_string(o).unwrap_or_default()));
        }
        t
    });
    let own: Vec<Arc<dyn Tool>> = vec![Arc::new(FindFacts(desk.clone())), Arc::new(SubmitOutline::new(desk.clone()))];
    spec(desk, kind, Role { prompt: OUTLINE, builtins: vec![READ_FILE], own, text, lane: "Outline", steps: 20 })
}

fn headings(base: &str) -> Vec<String> {
    base.lines()
        .filter_map(|l| {
            let l = l.trim();
            let r = l.strip_prefix("\\section{").or_else(|| l.strip_prefix("\\chapter{"))?;
            r.split('}').next().map(str::to_string)
        })
        .take(15)
        .collect()
}

pub fn literature(desk: &Desk, kind: &dyn AgentKind) -> LoopSpec {
    let text = desk.read(|s| {
        let o = s.outline.clone().unwrap_or_default();
        let mut t = wishes(s);
        t.push_str(&format!("\nTitle: {}\nPlanned searches: {}\nSections:\n", o.title, o.searches.join("; ")));
        o.sections().for_each(|x| t.push_str(&format!("- {}: {}\n", x.title, one_line(&x.purpose, 200))));
        if !s.references.is_empty() {
            t.push_str(&format!("\nAlready added: {}\n", s.references.iter().map(|r| r.title.as_str()).collect::<Vec<_>>().join("; ")));
        }
        t
    });
    let own: Vec<Arc<dyn Tool>> = vec![Arc::new(AddReference(desk.clone()))];
    spec(desk, kind, Role { prompt: LITERATURE_PROMPT, builtins: vec![SEARCH_PAPERS, LIBRARY_SEARCH, PAPER_DETAILS], own, text, lane: LITERATURE_LANE, steps: 50 })
}

pub const LITERATURE_LANE: &str = "Find related papers";
pub const EDITOR_LANE: &str = "Read the whole paper";

pub fn diagram(desk: &Desk, kind: &dyn AgentKind, fig: &Figure, tool: Arc<SubmitDiagram>, mend: Option<&str>) -> LoopSpec {
    let mut text = desk.read(|s| format!("{}\nThe diagram to draw: {}\nCaption: {}\n", wishes(s), if fig.shows.is_empty() { &fig.caption } else { &fig.shows }, fig.caption));
    if desk.format.two_column {
        text.push_str("It spans both columns: up to 16 cm wide, 6 cm high.\n");
    }
    if let Some(m) = mend {
        text.push_str(&format!("\n{m}"));
    }
    let lane = format!("Figure: {}", one_line(if fig.caption.is_empty() { &fig.shows } else { &fig.caption }, 90));
    spec(desk, kind, Role { prompt: DIAGRAM, builtins: Vec::new(), own: vec![tool], text, lane: &lane, steps: 8 })
}

/// The citation keys and labels a writer may use.
fn lists(desk: &Desk, s: &State) -> String {
    let mut t = String::from("\nCitation keys you may use:\n");
    let cites = desk.cites(s);
    for k in &cites {
        match s.references.iter().find(|r| &r.key == k) {
            Some(r) => t.push_str(&format!("- {k}: {} ({}). {}\n", one_line(&r.title, 140), r.year.map(|y| y.to_string()).unwrap_or_default(), one_line(&r.why, 200))),
            None => {
                let title = desk.bibs.iter().find_map(|(_, b)| crate::agents::tools::bibtex::find_entry(b, k)).and_then(|e| e.get("title").map(crate::agents::tools::bibtex::plain)).unwrap_or_default();
                t.push_str(&format!("- {k}: {} (the user's own reference)\n", one_line(&title, 140)));
            }
        }
    }
    if cites.is_empty() {
        t.push_str("(none: don't cite anything)\n");
    }
    t.push_str("\nLabels you may refer to:\n");
    if let Some(o) = &s.outline {
        for f in o.used_figures().iter().filter(|f| s.figures.get(&f.id).is_none_or(|d| d.problem.is_none())) {
            let data = if f.from_data() && !f.y.is_empty() { format!(" (shows {} from {})", f.y.join(", "), f.file) } else { String::new() };
            t.push_str(&format!("- {}: {}{data}\n", f.label(), one_line(if f.caption.is_empty() { &f.shows } else { &f.caption }, 160)));
        }
        o.sections().filter(|x| x.kind != SectionKind::Abstract).for_each(|x| t.push_str(&format!("- sec:{}: the section \"{}\"\n", x.id, x.title)));
    }
    t
}

pub fn section(desk: &Desk, kind: &dyn AgentKind, sec: &Section, tool: Arc<SubmitSection>, mend: Option<&str>) -> LoopSpec {
    let text = desk.read(|s| {
        let o = s.outline.clone().unwrap_or_default();
        let mut t = wishes(s);
        t.push_str(&format!("\nThe paper: {}\nIts sections:\n", o.title));
        o.sections().for_each(|x| t.push_str(&format!("- {}: {}\n", x.title, one_line(&x.purpose, 200))));
        t.push_str(&format!("\nYour section: {} (id {})\nPurpose: {}\n", sec.title, sec.id, sec.purpose));
        if sec.words > 0 {
            t.push_str(&format!("Length: about {} words\n", sec.words));
        }
        if !sec.claims.is_empty() {
            t.push_str("What it says:\n");
            sec.claims.iter().for_each(|c| t.push_str(&format!("- {}{}\n", c.text, if c.facts.is_empty() { String::new() } else { format!(" (facts {})", c.facts.join(", ")) })));
        }
        let mine: Vec<String> = sec.figures.iter().filter_map(|id| o.figure(id)).filter(|f| f.used).map(|f| f.label()).collect();
        if !mine.is_empty() {
            t.push_str(&format!("Figures and tables in your section, to be discussed: {}\n", mine.join(", ")));
        }
        t.push_str(&lists(desk, s));
        let first: Vec<String> = sec.claims.iter().flat_map(|c| c.facts.iter().cloned()).collect();
        t.push_str(&format!("\nFacts (id | what | value | source):\n{}", fact_lines(&s.facts, &first, 120)));
        // Who writes about the results sees them as they were written.
        if sec.kind.stage() > 0 {
            t.push_str("\nWhat the other sections say so far:\n");
            t.push_str(&cap(&drafts(s, &sec.id), 60_000));
        }
        if sec.kind == SectionKind::Abstract {
            t.push_str("\nAn abstract is one paragraph without citations.\n");
        }
        t
    });
    let text = match mend {
        Some(m) => format!("{text}\n{m}"),
        None => text,
    };
    let own: Vec<Arc<dyn Tool>> = vec![Arc::new(FindFacts(desk.clone())), tool];
    spec(desk, kind, Role { prompt: SECTION, builtins: vec![READ_FILE, SEARCH], own, text, lane: &sec.title, steps: 24 })
}

/// The finished sections, in order, without `but`.
fn drafts(s: &State, but: &str) -> String {
    let Some(o) = &s.outline else { return String::new() };
    o.sections().filter(|x| x.id != but).filter_map(|x| s.drafts.get(&x.id).map(|d| format!("=== {} (id {}) ===\n{}\n\n", x.title, x.id, d.latex.trim()))).collect()
}

pub fn editor(desk: &Desk, kind: &dyn AgentKind) -> LoopSpec {
    let text = desk.read(|s| {
        let o = s.outline.clone().unwrap_or_default();
        let mut t = format!("{}\nThe paper \"{}\":\n\n{}", wishes(s), o.title, cap(&drafts(s, ""), 120_000));
        t.push_str("Figures and tables and where they stand:\n");
        for x in o.sections() {
            x.figures.iter().filter_map(|id| o.figure(id)).filter(|f| f.used).for_each(|f| t.push_str(&format!("- {} in {}: {}{}\n", f.label(), x.title, f.caption, if f.kind == FigureKind::Picture { " (the user's picture)" } else { "" })));
        }
        t.push_str(&lists(desk, s));
        t.push_str(&format!("\nFacts:\n{}", fact_lines(&s.facts, &[], 150)));
        t
    });
    let own: Vec<Arc<dyn Tool>> = vec![Arc::new(FindFacts(desk.clone())), Arc::new(ReviseSection(desk.clone()))];
    spec(desk, kind, Role { prompt: EDITOR, builtins: vec![READ_FILE], own, text, lane: EDITOR_LANE, steps: 24 })
}
