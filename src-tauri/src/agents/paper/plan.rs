//! The outline: sections with the claims they make, and the planned
//! figures and tables. Read leniently from a model or the user's edits,
//! then checked against the facts and the data.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::data::Table;
use super::facts::{get, Fact};
use super::render::{render, Figure, FigureKind};
use crate::agents::types::one_line;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SectionKind {
    Abstract,
    Introduction,
    Related,
    Method,
    Results,
    Discussion,
    Limitations,
    Conclusion,
    #[default]
    Other,
}

impl SectionKind {
    fn guess(s: &str) -> SectionKind {
        let s = s.to_lowercase();
        let any = |w: &[&str]| w.iter().any(|w| s.contains(w));
        if any(&["abstract", "summary"]) {
            SectionKind::Abstract
        } else if any(&["introduction", "motivation"]) {
            SectionKind::Introduction
        } else if any(&["related", "background", "literature", "previous work", "prior work"]) {
            SectionKind::Related
        } else if any(&["limitation", "threats to validity"]) {
            SectionKind::Limitations
        } else if any(&["conclusion", "outlook", "future work"]) {
            SectionKind::Conclusion
        } else if any(&["discussion"]) {
            SectionKind::Discussion
        } else if any(&["result", "evaluation", "findings", "experiments"]) {
            SectionKind::Results
        } else if any(&["method", "approach", "setup", "material", "design", "procedure"]) {
            SectionKind::Method
        } else {
            SectionKind::Other
        }
    }

    /// When it is written: what was done and found first, then what is said
    /// about it, the summary last.
    pub fn stage(self) -> u8 {
        match self {
            SectionKind::Method | SectionKind::Results | SectionKind::Other => 0,
            SectionKind::Related | SectionKind::Discussion | SectionKind::Limitations | SectionKind::Introduction => 1,
            SectionKind::Conclusion | SectionKind::Abstract => 2,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Claim {
    pub text: String,
    pub facts: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Section {
    pub id: String,
    pub title: String,
    pub kind: SectionKind,
    pub purpose: String,
    pub claims: Vec<Claim>,
    /// Ids of the figures and tables placed in it.
    pub figures: Vec<String>,
    /// About how long; 0: no target.
    pub words: u32,
    #[serde(rename = "use")]
    pub used: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Outline {
    pub title: String,
    pub sections: Vec<Section>,
    pub figures: Vec<Figure>,
    /// What to search papers for.
    pub searches: Vec<String>,
}

impl Outline {
    pub fn figure(&self, id: &str) -> Option<&Figure> {
        self.figures.iter().find(|f| f.id == id)
    }
    pub fn sections(&self) -> impl Iterator<Item = &Section> {
        self.sections.iter().filter(|s| s.used)
    }
    /// The figures that will be in the paper: ticked, in a ticked section.
    pub fn used_figures(&self) -> Vec<&Figure> {
        self.figures.iter().filter(|f| f.used && self.sections().any(|s| s.figures.contains(&f.id))).collect()
    }
}

const MAX_SECTIONS: usize = 24;
const MAX_FIGURES: usize = 16;

fn text(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// A list of words, also from one comma-separated text.
fn list(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(a)) => a.iter().map(|x| text(Some(x))).filter(|s| !s.is_empty()).collect(),
        Some(Value::String(s)) => s.split(',').map(|x| x.trim().to_string()).filter(|s| !s.is_empty()).collect(),
        _ => Vec::new(),
    }
}

/// `The setup (cups)` → `the-setup-cups`.
pub fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_end_matches('-').chars().take(32).collect::<String>().trim_end_matches('-').to_string()
}

fn unique(want: String, taken: &mut HashSet<String>, fallback: &str) -> String {
    let base = if want.is_empty() { fallback.to_string() } else { want };
    let mut id = base.clone();
    let mut n = 2;
    while !taken.insert(id.clone()) {
        id = format!("{base}-{n}");
        n += 1;
    }
    id
}

fn figure_kind(s: &str) -> Option<FigureKind> {
    let s: String = s.to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
    Some(match s.as_str() {
        s if s.contains("group") && s.contains("bar") => FigureKind::GroupedBar,
        s if s.contains("bar") || s == "histogram" => FigureKind::Bar,
        s if s.contains("scatter") => FigureKind::Scatter,
        s if s.contains("heat") => FigureKind::Heatmap,
        s if s.contains("table") => FigureKind::Table,
        s if s.contains("diagram") || s.contains("tikz") || s.contains("schematic") || s.contains("flow") => FigureKind::Diagram,
        s if s.contains("picture") || s.contains("image") || s.contains("photo") => FigureKind::Picture,
        s if s.contains("line") || s.contains("plot") || s.contains("curve") => FigureKind::Line,
        _ => return None,
    })
}

fn on(v: &Value) -> bool {
    v.get("use").and_then(Value::as_bool).unwrap_or(true)
}

/// Reads an outline from JSON (the model's or the user's edited one).
pub fn parse(v: &Value) -> Outline {
    let v = v.get("outline").unwrap_or(v);
    let empty = Vec::new();
    let items = |k: &str| v.get(k).and_then(Value::as_array).unwrap_or(&empty);
    let figures = items("figures")
        .iter()
        .chain(items("tables"))
        .take(MAX_FIGURES)
        .filter_map(|f| {
            let first = |ks: &[&str]| ks.iter().map(|k| text(f.get(*k))).find(|s| !s.is_empty()).unwrap_or_default();
            let caption = first(&["caption", "title"]);
            let flag = |k: &str| f.get(k).and_then(Value::as_bool).unwrap_or(false);
            Some(Figure {
                id: slug(first(&["id", "label"]).trim_start_matches("fig:").trim_start_matches("tab:")),
                kind: figure_kind(&first(&["kind", "type"])).or_else(|| v.get("tables").is_some().then_some(FigureKind::Table))?,
                file: first(&["file", "data", "path"]).trim_start_matches("./").replace('\\', "/"),
                x: text(f.get("x")),
                y: list(f.get("y").or(f.get("columns"))),
                group: text(f.get("group")),
                log_x: flag("logX"),
                log_y: flag("logY"),
                shows: first(&["shows", "description"]),
                used: on(f),
                caption,
            })
        })
        .collect();
    let sections = items("sections")
        .iter()
        .take(MAX_SECTIONS)
        .filter_map(|s| {
            let title = match s {
                Value::String(t) => t.trim().to_string(),
                _ => text(s.get("title").or(s.get("name"))),
            };
            if title.is_empty() {
                return None;
            }
            let kind = s.get("kind").cloned().and_then(|k| serde_json::from_value::<SectionKind>(k).ok()).filter(|k| *k != SectionKind::Other).unwrap_or_else(|| SectionKind::guess(&title));
            let claims = s.get("claims").and_then(Value::as_array).unwrap_or(&empty);
            Some(Section {
                id: slug(&text(s.get("id"))),
                kind,
                purpose: text(s.get("purpose").or(s.get("summary"))),
                claims: claims
                    .iter()
                    .filter_map(|c| match c {
                        Value::String(t) if !t.trim().is_empty() => Some(Claim { text: t.trim().into(), facts: Vec::new() }),
                        Value::Object(_) => Some(Claim { text: text(c.get("text").or(c.get("claim"))), facts: list(c.get("facts")) }).filter(|c| !c.text.is_empty()),
                        _ => None,
                    })
                    .collect(),
                figures: list(s.get("figures")).iter().map(|f| slug(f.trim_start_matches("fig:").trim_start_matches("tab:"))).collect(),
                words: s.get("words").and_then(Value::as_u64).unwrap_or(0).min(20_000) as u32,
                used: on(s),
                title,
            })
        })
        .collect();
    Outline { title: one_line(&text(v.get("title")), 300), sections, figures, searches: list(v.get("searches")).into_iter().take(12).collect() }
}

/// A picture of the user's.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Picture {
    pub path: String,
    pub caption: String,
}

/// Makes an outline usable: ids, an abstract first, limitations, the user's
/// pictures, figures that can really be drawn. Returns what was wrong.
pub fn tidy(mut o: Outline, facts: &[Fact], tables: &[Table], pictures: &[Picture]) -> (Outline, Vec<String>) {
    let mut wrong = Vec::new();

    // Figures: each picture once, charts that work, no unknown files.
    let mut taken = HashSet::new();
    for p in pictures {
        if !o.figures.iter().any(|f| f.kind == FigureKind::Picture && f.file == p.path) {
            let stem = p.path.rsplit('/').next().unwrap_or_default();
            let stem = stem.rsplit_once('.').map(|x| x.0).unwrap_or(stem);
            o.figures.push(Figure { id: slug(stem), kind: FigureKind::Picture, file: p.path.clone(), caption: p.caption.clone(), used: true, ..Default::default() });
        }
    }
    let mut keep = Vec::new();
    for mut f in std::mem::take(&mut o.figures) {
        let name = if f.id.is_empty() { one_line(&f.caption, 60) } else { f.id.clone() };
        match f.kind {
            FigureKind::Picture => {
                let Some(p) = pictures.iter().find(|p| p.path == f.file) else {
                    wrong.push(format!("Figure {name}: there is no picture \"{}\". Use only the user's pictures.", f.file));
                    continue;
                };
                // The user's words for their own picture win.
                if !p.caption.trim().is_empty() {
                    f.caption = p.caption.trim().to_string();
                }
            }
            FigureKind::Diagram => {
                if f.shows.is_empty() && f.caption.is_empty() {
                    wrong.push(format!("Figure {name}: say what the diagram shows."));
                    continue;
                }
            }
            _ if !f.used => {}
            _ => {
                if let Err(e) = render(&f, tables) {
                    wrong.push(format!("Figure {name}: {e}"));
                    continue;
                }
            }
        }
        f.id = unique(if f.id.is_empty() { slug(&f.caption) } else { f.id }, &mut taken, "figure");
        keep.push(f);
    }
    o.figures = keep;

    // Sections.
    let find = |o: &Outline, k: SectionKind| o.sections.iter().position(|s| s.kind == k);
    match find(&o, SectionKind::Abstract) {
        Some(0) => {}
        Some(i) => {
            let s = o.sections.remove(i);
            o.sections.insert(0, s);
        }
        None => o.sections.insert(0, Section { title: "Abstract".into(), kind: SectionKind::Abstract, words: 180, used: true, ..Default::default() }),
    }
    let covered = |s: &Section| s.kind == SectionKind::Limitations || s.purpose.to_lowercase().contains("limitation") || s.claims.iter().any(|c| c.text.to_lowercase().contains("limitation"));
    if !o.sections.iter().any(covered) {
        let at = find(&o, SectionKind::Conclusion).unwrap_or(o.sections.len());
        let purpose = "What the results don't show, what wasn't measured, and what could be wrong.";
        o.sections.insert(at, Section { title: "Limitations".into(), kind: SectionKind::Limitations, purpose: purpose.into(), words: 200, used: true, ..Default::default() });
    }
    let mut ids = HashSet::new();
    let mut placed: HashSet<String> = HashSet::new();
    for s in &mut o.sections {
        s.id = unique(if s.kind == SectionKind::Abstract { "abstract".into() } else if s.id.is_empty() { slug(&s.title) } else { s.id.clone() }, &mut ids, "section");
        for c in &mut s.claims {
            c.facts.retain(|id| {
                let ok = get(facts, id).is_some_and(|f| f.used);
                if !ok {
                    wrong.push(format!("Section {}: there is no confirmed fact {id}.", s.title));
                }
                ok
            });
        }
        if s.kind == SectionKind::Abstract {
            s.figures.clear();
        }
        s.figures.retain(|f| {
            let known = o.figures.iter().any(|x| &x.id == f);
            if !known {
                wrong.push(format!("Section {}: there is no figure {f} in the plan.", s.title));
            }
            known && placed.insert(f.clone())
        });
    }
    // A figure no section mentions goes to the results.
    let home = find(&o, SectionKind::Results).or_else(|| o.sections.iter().position(|s| s.kind.stage() == 0)).or_else(|| (o.sections.len() > 1).then_some(1));
    if let Some(h) = home {
        for f in &o.figures {
            if placed.insert(f.id.clone()) {
                o.sections[h].figures.push(f.id.clone());
            }
        }
    }
    (o, wrong)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::data::{read_text, Source};
    use super::super::facts::extract;
    use super::*;

    fn world() -> (Vec<Fact>, Vec<Table>) {
        let s = read_text("cups.csv", "minute,temp\n0,80\n5,70\n").unwrap();
        let facts = extract(std::slice::from_ref(&s)).0;
        let Source::Table(t) = s else { panic!() };
        (facts, vec![t])
    }

    fn model() -> Value {
        json!({"title": "Cooling cups", "sections": [
            {"title": "Introduction", "purpose": "Why cups"},
            {"title": "Experiments", "claims": [{"text": "It cools", "facts": ["F1", "F99"]}, "It ends"], "figures": ["fig:cooling", "ghost"], "words": 400},
            {"title": "Conclusion"}],
          "figures": [
            {"id": "fig:cooling", "kind": "line chart", "caption": "Cooling", "file": "cups.csv", "x": "minute", "y": ["temp"]},
            {"id": "bad", "kind": "bar", "file": "cups.csv", "x": "hour", "y": "temp"},
            {"kind": "diagram", "caption": "The setup", "shows": "cup on a table"}],
          "searches": ["cooling of liquids"]})
    }

    #[test]
    fn a_model_outline_is_tidied() {
        let (facts, tables) = world();
        let pics = [Picture { path: "img/My Cup.jpg".into(), caption: "Our cup".into() }];
        let (o, wrong) = tidy(parse(&model()), &facts, &tables, &pics);
        let ids: Vec<&str> = o.sections.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, ["abstract", "introduction", "experiments", "limitations", "conclusion"]);
        assert_eq!(o.sections[2].kind, SectionKind::Results);
        assert_eq!(o.sections[2].claims[0].facts, ["F1"]);
        assert_eq!(o.sections[2].claims[1].text, "It ends");
        assert_eq!(o.figures.iter().map(|f| f.id.as_str()).collect::<Vec<_>>(), ["cooling", "the-setup", "my-cup"]);
        assert_eq!(o.sections[2].figures, ["cooling", "the-setup", "my-cup"], "nothing is lost");
        assert_eq!(wrong.len(), 3, "{wrong:?}");
        assert!(wrong.iter().any(|w| w.contains("no column \"hour\"")));
        // Tidying again changes nothing.
        let (again, wrong) = tidy(parse(&serde_json::to_value(&o).unwrap()), &facts, &tables, &pics);
        assert_eq!(again, o);
        assert!(wrong.is_empty(), "{wrong:?}");
    }

    #[test]
    fn switched_off_parts_stay_off() {
        let (facts, tables) = world();
        let mut v = serde_json::to_value(tidy(parse(&model()), &facts, &tables, &[]).0).unwrap();
        v["sections"][2]["use"] = json!(false);
        v["figures"][1]["use"] = json!(false);
        let (o, _) = tidy(parse(&v), &facts, &tables, &[]);
        assert!(!o.sections[2].used);
        assert!(o.used_figures().is_empty(), "their section is off");
        assert_eq!(o.sections().count(), 4);
    }

    #[test]
    fn loose_shapes_and_made_up_pictures() {
        let o = parse(&json!({"outline": {"title": "T", "sections": ["Method", {"name": "Results"}, {"x": 1}], "tables": [{"id": "t", "file": "./a.csv"}]}}));
        assert_eq!(o.sections.len(), 2);
        assert_eq!((o.figures[0].kind, o.figures[0].file.as_str()), (FigureKind::Table, "a.csv"));
        let (o, wrong) = tidy(parse(&json!({"title": "T", "sections": ["Method"], "figures": [{"kind": "picture", "file": "no.png"}]})), &[], &[], &[]);
        assert!(o.figures.is_empty() && wrong[0].contains("no.png"));
        assert_eq!(slug("Größe & Form (2)"), "gr-e-form-2");
    }
}
