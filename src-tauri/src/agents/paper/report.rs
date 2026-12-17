//! The report of a paper run: what was written, which fact stands where,
//! and everything the user still has to look at.

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::check::claims;
use super::desk::Desk;
use super::plan::SectionKind;
use super::render::FigureKind;
use crate::agents::kinds::rebuttal::tbd_items;
use crate::agents::types::{one_line, Report};

pub const REPORT_KIND: &str = "paper";

pub fn build(desk: &Desk) -> Report {
    let (_, used) = desk.assemble();
    desk.read(|s| {
        let o = s.outline.clone().unwrap_or_default();
        let mut places: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (id, place) in used {
            let p = places.entry(id).or_default();
            if !p.contains(&place) {
                p.push(place);
            }
        }
        let mut tbd: Vec<Value> = Vec::new();
        let mut unverified: Vec<String> = Vec::new();
        let mut sections: Vec<Value> = Vec::new();
        for sec in o.sections() {
            let Some(d) = s.drafts.get(&sec.id) else {
                sections.push(json!({"id": sec.id, "title": sec.title, "words": 0, "state": "missing"}));
                continue;
            };
            let items = tbd_items(&d.latex);
            tbd.extend(items.iter().map(|t| json!({"section": sec.title, "text": t.trim_matches(['[', ']'])})));
            for t in &d.taken {
                let what = match t.what.as_str() {
                    "citation" => format!("the citation key {}, which isn't in the references", t.text),
                    "reference" => format!("a reference to {}, which doesn't exist", t.text),
                    "fact" => format!("the fact {}, which isn't on the sheet", t.text),
                    _ => format!("the number {}, which isn't on the facts sheet", t.text),
                };
                unverified.push(format!("{}: the draft had {what}. Texo took it out (\"{}\").", sec.title, one_line(&t.near, 140)));
            }
            unverified.extend(d.problem.iter().map(|p| format!("{}: {p}", sec.title)));
            unverified.extend(claims(&d.latex).into_iter().map(|c| format!("{}: check this claim: \"{}\".", sec.title, one_line(&c, 140))));
            let state = if d.latex.starts_with(super::NOT_WRITTEN) {
                "missing"
            } else if items.is_empty() {
                "done"
            } else {
                "gaps"
            };
            sections.push(json!({"id": sec.id, "title": sec.title, "words": super::latex::words(&d.latex), "state": state}));
        }
        for r in &s.references {
            unverified.extend(r.warnings.iter().map(|w| format!("Reference {}: {w}", r.key)));
        }
        let facts: Vec<Value> = places
            .iter()
            .filter_map(|(id, at)| {
                let f = super::facts::get(&s.facts, id)?;
                Some(json!({"id": f.id, "label": f.label, "value": f.with_unit(), "source": f.source_text(), "entered": f.edited, "places": at}))
            })
            .collect();
        let figures: Vec<Value> = o
            .used_figures()
            .iter()
            .map(|f| {
                let d = s.figures.get(&f.id);
                let source = match f.kind {
                    FigureKind::Diagram => "drawn by the AI from the outline".to_string(),
                    FigureKind::Picture => format!("your picture {}", f.file),
                    _ => format!("drawn by Texo from {}", f.file),
                };
                json!({"id": f.id, "caption": f.caption, "table": f.kind == FigureKind::Table, "source": source, "placed": d.is_some_and(|d| d.problem.is_none())})
            })
            .collect();
        let cited: String = s.drafts.values().map(|d| d.latex.as_str()).collect();
        let references: Vec<Value> = s.references.iter().map(|r| json!({"key": r.key, "title": r.title, "year": r.year, "id": r.id, "why": r.why, "cited": cited.contains(&r.key)})).collect();
        let written = o.sections().filter(|x| s.drafts.get(&x.id).is_some_and(|d| !d.latex.starts_with(super::NOT_WRITTEN))).count();
        let mut summary = format!("Texo wrote {} of {} sections to {}", written, o.sections().count(), s.target);
        let n = |n: usize, one: &str| format!("{n} {one}{}", if n == 1 { "" } else { "s" });
        summary.push_str(&format!(" with {} from your files and {}.", n(facts.len(), "fact"), n(references.len(), "new reference")));
        if !tbd.is_empty() {
            summary.push_str(&format!(" {} {} for you to fill in.", tbd.len(), if tbd.len() == 1 { "place is left" } else { "places are left" }));
        }
        if !o.sections().any(|x| x.kind == SectionKind::Limitations) {
            unverified.push("The paper has no section on limitations.".into());
        }
        let mut d = Map::new();
        d.insert("title".into(), json!(o.title));
        d.insert("target".into(), json!(s.target));
        d.insert("summary".into(), json!(summary));
        d.insert("sections".into(), json!(sections));
        d.insert("facts".into(), json!(facts));
        d.insert("figures".into(), json!(figures));
        d.insert("references".into(), json!(references));
        d.insert("tbd".into(), json!(tbd));
        d.insert("unverified".into(), json!(unverified));
        d.insert("skipped".into(), json!(s.skipped));
        d.insert("warnings".into(), json!(s.warnings.iter().chain(&s.file_notes).collect::<Vec<_>>()));
        d.insert("editorNotes".into(), json!(s.editor_notes));
        d.insert("compile".into(), json!(s.compile));
        Report { kind: REPORT_KIND.into(), data: d }
    })
}
