//! What the roles of a paper run work on together: the state, the data and
//! the checks every draft goes through, whoever wrote it.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex};

use super::assemble::{assemble, format_of, heading, real_keys, Assembled, Document, Format, Part};
use super::check::{expand, own_numbers, problems, replace, Known, Problem, What};
use super::data::{read_file, Source, Table};
use super::facts::IDEA;
use super::latex::{balance, labels, words};
use super::plan::{Section, SectionKind};
use super::render::{float, render, with_edits, FigureKind};
use super::state::{save_checkpoint, Draft, State, Taken};
use crate::agents::run_loop::RunCx;
use crate::agents::types::{one_line, PlanStatus};

/// Shared by every role of a run. Cheap to clone.
#[derive(Clone)]
pub struct Desk {
    pub cx: RunCx,
    pub state: Arc<Mutex<State>>,
    pub sources: Arc<Mutex<Vec<Source>>>,
    pub format: Arc<Format>,
    /// The project's `.bib` files before this run.
    pub bibs: Arc<Vec<(String, String)>>,
}

impl Desk {
    pub fn read<R>(&self, f: impl FnOnce(&State) -> R) -> R {
        f(&self.state.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Changes the state and saves it with the run.
    pub fn change<R>(&self, f: impl FnOnce(&mut State) -> R) -> R {
        let (r, copy) = {
            let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
            (f(&mut s), s.clone())
        };
        save_checkpoint(&self.cx, &copy);
        r
    }

    pub fn tables(&self) -> Vec<Table> {
        let s = self.sources.lock().unwrap_or_else(|e| e.into_inner());
        s.iter().filter_map(|s| if let Source::Table(t) = s { Some(t.clone()) } else { None }).collect()
    }

    /// The free texts a fact may be quoted from: the user's description,
    /// notes and logs.
    pub fn texts(&self) -> HashMap<String, String> {
        let s = self.sources.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: HashMap<String, String> =
            s.iter().filter_map(|s| if let Source::Text { file, text } = s { Some((file.clone(), text.clone())) } else { None }).collect();
        let idea = self.read(|s| s.material.idea.clone());
        if !idea.trim().is_empty() {
            out.insert(IDEA.into(), idea);
        }
        out
    }

    /// Takes in a file the run itself made (what a Python step printed or
    /// saved). Files that were in the project already are never taken this
    /// way: a template's sample numbers must not become facts.
    pub fn take_made_file(&self, file: &str) -> bool {
        let o = self.cx.tool_cx.overlay();
        let Ok(rel) = crate::agents::overlay::clean_path(&self.cx.tool_cx.root, file) else { return false };
        let document = [".tex", ".bib", ".sty", ".cls"].iter().any(|e| rel.to_lowercase().ends_with(e));
        let made = o.changes().iter().any(|c| c.file == rel && c.base_text.is_none() && c.new_text.is_some());
        if document || !made {
            return false;
        }
        let Ok(src) = read_file(&self.cx.tool_cx.root, &o, &rel) else { return false };
        drop(o);
        self.sources.lock().unwrap_or_else(|e| e.into_inner()).push(src);
        self.change(|s| s.made_files.push(rel));
        true
    }

    /// Marks a unit on the run's checklist ([`unit_plan`]).
    pub fn mark(&self, unit: &str, status: PlanStatus, note: Option<String>) {
        let n = self.read(|s| units(s).iter().position(|(u, _)| u == unit));
        if let Some(n) = n {
            self.cx.shared.update(|run| run.progress.update_plan(n as u32 + 1, status, note, None));
        }
    }

    // ------------------------------------------------------ the checks --

    pub fn cites(&self, s: &State) -> BTreeSet<String> {
        let mut c = real_keys(&self.bibs);
        c.extend(s.references.iter().map(|r| r.key.clone()));
        c
    }

    /// The labels a section may refer to: every section and figure that is
    /// planned, and its own.
    pub fn labels(&self, s: &State, own: &str) -> BTreeSet<String> {
        let mut l: BTreeSet<String> = labels(own).into_iter().collect();
        if let Some(o) = &s.outline {
            l.extend(o.sections().filter(|x| x.kind != SectionKind::Abstract).map(|x| format!("sec:{}", x.id)));
            l.extend(o.used_figures().iter().filter(|f| s.figures.get(&f.id).is_none_or(|d| d.problem.is_none())).map(|f| f.label()));
        }
        l
    }

    pub fn check(&self, latex: &str) -> Vec<Problem> {
        self.read(|s| {
            let (cites, labels) = (self.cites(s), self.labels(s, latex));
            let mut own: Vec<&str> = vec![&s.material.idea, &s.facts_note, &s.outline_note];
            own.extend(s.facts.iter().filter(|f| f.used).map(|f| f.note.as_str()));
            own.extend(s.material.pictures.iter().map(|p| p.caption.as_str()));
            problems(latex, &Known { facts: &s.facts, own: own_numbers(&own), cites: &cites, labels: &labels })
        })
    }

    /// Takes out what still doesn't hold up.
    pub fn settle(&self, latex: &str) -> Draft {
        let wrong = self.check(latex);
        let taken = wrong
            .iter()
            .map(|p| Taken {
                what: match p.what {
                    What::Number => "number",
                    What::Fact => "fact",
                    What::Cite => "citation",
                    What::Ref => "reference",
                }
                .into(),
                text: p.text.clone(),
                near: p.near.clone(),
            })
            .collect();
        Draft { latex: replace(latex, &wrong), taken, problem: None }
    }

    // ------------------------------------------------------ the figures --

    /// Draws every planned chart and table from the data.
    pub fn draw(&self) {
        let (outline, facts, done) = self.read(|s| (s.outline.clone().unwrap_or_default(), s.facts.clone(), s.figures.keys().cloned().collect::<BTreeSet<_>>()));
        let tables = with_edits(self.tables(), &facts);
        for f in outline.used_figures().into_iter().filter(|f| !done.contains(&f.id)) {
            let unit = format!("figure:{}", f.id);
            let draft = match f.kind {
                FigureKind::Diagram => continue,
                FigureKind::Picture => self.picture(&f.file),
                _ => match render(f, &tables) {
                    Ok(r) => {
                        if !r.notes.is_empty() {
                            self.change(|s| r.notes.iter().for_each(|n| s.warn(n.clone())));
                        }
                        Draft { latex: r.body, ..Default::default() }
                    }
                    Err(e) => Draft { problem: Some(e), ..Default::default() },
                },
            };
            let bad = draft.problem.clone();
            self.change(|s| {
                if let Some(b) = &bad {
                    s.skip(format!("The figure \"{}\" was left out. {b}", one_line(&f.caption, 80)));
                }
                s.figures.insert(f.id.clone(), draft);
            });
            self.mark(&unit, if bad.is_some() { PlanStatus::Skipped } else { PlanStatus::Done }, bad);
        }
    }

    fn picture(&self, file: &str) -> Draft {
        let fail = |why: String| Draft { problem: Some(why), ..Default::default() };
        let ext = file.rsplit('.').next().unwrap_or_default().to_lowercase();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "pdf") {
            return fail(format!("LaTeX can't place {file}. Save it as PNG, JPG or PDF."));
        }
        if file.contains(['%', '#', '{', '}', '$', '~', '^', '\\', '&']) {
            return fail(format!("The name of {file} has a character LaTeX can't use. Rename it."));
        }
        if !self.cx.tool_cx.root.join(file).is_file() {
            return fail(format!("{file} isn't in the project any more."));
        }
        Draft { latex: format!("\\includegraphics[width=\\linewidth, height=0.4\\textheight, keepaspectratio]{{{file}}}"), ..Default::default() }
    }

    // ---------------------------------------------------- the document --

    /// The whole paper as it is now, every fact reference replaced by its
    /// value, and where each fact was used.
    pub fn assemble(&self) -> (Assembled, Vec<(String, String)>) {
        self.read(|s| {
            let o = s.outline.clone().unwrap_or_default();
            let mut used: Vec<(String, String)> = Vec::new();
            let mut doc = Document { title: expand(&o.title, &s.facts).0, ..Default::default() };
            doc.packages.insert("amsmath".into());
            let mut fill = |tex: &str, place: &str| {
                let (t, ids) = expand(tex, &s.facts);
                used.extend(ids.into_iter().map(|id| (id, place.to_string())));
                t
            };
            for sec in o.sections() {
                let Some(d) = s.drafts.get(&sec.id) else { continue };
                let body = fill(&d.latex, &sec.title);
                if sec.kind == SectionKind::Abstract {
                    doc.abstract_ = Some(body);
                    continue;
                }
                doc.parts.push(Part { unit: sec.id.clone(), latex: format!("{}{body}", heading(&self.format, &sec.title, &sec.id)) });
                for f in sec.figures.iter().filter_map(|id| o.figure(id)).filter(|f| f.used) {
                    let Some(d) = s.figures.get(&f.id).filter(|d| d.problem.is_none()) else { continue };
                    let place = format!("{}: {}", if f.kind == FigureKind::Table { "Table" } else { "Figure" }, one_line(&f.caption, 60));
                    let caption = fill(&self.caption(s, &f.caption), &place);
                    let body = fill(&d.latex, &place);
                    for (has, p) in [("{axis}", "pgfplots"), ("{tikzpicture}", "tikz"), ("\\toprule", "booktabs"), ("\\includegraphics", "graphicx")] {
                        if body.contains(has) {
                            doc.packages.insert(p.into());
                        }
                    }
                    doc.parts.push(Part { unit: format!("figure:{}", f.id), latex: float(f, &body, &caption, self.format.two_column) });
                }
            }
            let cites = doc.parts.iter().map(|p| p.latex.as_str()).chain(doc.abstract_.as_deref()).any(|t| t.contains("cite"));
            if cites {
                doc.bib = Some(self.bib_file());
            }
            (assemble(&self.format, &doc), used)
        })
    }

    /// A caption goes through the same check as the text. The user's plain
    /// words are escaped, LaTeX stays.
    fn caption(&self, s: &State, caption: &str) -> String {
        let plain = !caption.contains('\\') && !caption.contains('$');
        let tex = if plain { super::latex::escape(caption) } else { caption.to_string() };
        let mut own: Vec<&str> = vec![&s.material.idea, &s.outline_note];
        own.extend(s.material.pictures.iter().map(|p| p.caption.as_str()));
        let (cites, labels) = (self.cites(s), self.labels(s, ""));
        replace(&tex, &problems(&tex, &Known { facts: &s.facts, own: own_numbers(&own), cites: &cites, labels: &labels }))
    }

    pub fn bib_file(&self) -> String {
        super::assemble::bib_of(&self.format).or_else(|| self.bibs.first().map(|b| b.0.clone())).unwrap_or_else(|| "references.bib".into())
    }

    /// The files of the paper: the document, and the references with the
    /// new entries added.
    pub fn files(&self) -> (Assembled, Vec<(String, String)>) {
        let (a, _) = self.assemble();
        let (target, refs) = self.read(|s| (s.target.clone(), s.references.clone()));
        let mut files = vec![(target, a.text.clone())];
        if !refs.is_empty() {
            let bib = self.bib_file();
            let mut text = self.bibs.iter().find(|(f, _)| *f == bib).map(|b| b.1.clone()).unwrap_or_default();
            let have = real_keys(&[(bib.clone(), text.clone())]);
            for r in refs.iter().filter(|r| !have.contains(&r.key)) {
                text = crate::library::pipeline::append_entry(&text, &r.bibtex);
            }
            files.push((bib, text));
        }
        (a, files)
    }
}

/// Reads the main document and bibliography a run starts from.
pub fn format_for(cx: &RunCx, saved: Option<&str>) -> (Format, Option<String>) {
    let main = crate::project::read_meta(&cx.tool_cx.root).and_then(|m| m.main_document);
    let text = saved.map(str::to_string).or_else(|| main.as_ref().and_then(|m| cx.tool_cx.overlay().peek(m).ok().flatten()));
    (format_of(text.as_deref()), main)
}

/// The parts of the work, in the order they are listed: `(unit, name)`.
pub fn units(s: &State) -> Vec<(String, String)> {
    let mut out = vec![("literature".to_string(), "Find related papers".to_string())];
    if let Some(o) = &s.outline {
        for f in o.used_figures() {
            let what = if f.kind == FigureKind::Table { "Table" } else { "Figure" };
            out.push((format!("figure:{}", f.id), format!("{what}: {}", one_line(if f.caption.is_empty() { &f.shows } else { &f.caption }, 90))));
        }
        out.extend(o.sections().map(|x| (x.id.clone(), x.title.clone())));
    }
    out.push(("edit".into(), "Read the whole paper".into()));
    out.push(("compile".into(), "Compile".into()));
    out
}

/// A section body as a writer meant it: no code fence, no heading of its
/// own, no document around it.
pub fn clean_body(raw: &str) -> String {
    let mut t = raw.trim().replace("\r\n", "\n");
    if let Some(i) = t.find("```") {
        let after = &t[i + 3..];
        let after = after.split_once('\n').map(|x| x.1).unwrap_or("");
        t = after.split("```").next().unwrap_or_default().to_string();
    }
    if let Some((_, b)) = t.split_once("\\begin{document}") {
        t = b.split("\\end{document}").next().unwrap_or_default().to_string();
    }
    if let Some(a) = super::latex::environment(&t, "abstract") {
        t = a.trim_start_matches("\\begin{abstract}").trim_end_matches("\\end{abstract}").to_string();
    }
    let mut t = t.trim();
    for cmd in ["\\section*", "\\section", "\\chapter"] {
        if let Some(rest) = t.strip_prefix(cmd).filter(|r| r.starts_with('{')) {
            t = super::latex::group_end(rest.as_bytes(), 0).map(|e| rest[e..].trim_start()).unwrap_or(t);
            if let Some(r) = t.strip_prefix("\\label") {
                t = super::latex::group_end(r.as_bytes(), 0).map(|e| r[e..].trim_start()).unwrap_or(t);
            }
            break;
        }
    }
    // A second heading inside is one level too high.
    t.replace("\\section{", "\\subsection{").replace("\\section*{", "\\subsection*{").trim().to_string()
}

/// What a section may not contain, and whether it is whole.
pub fn structure(body: &str, sec: &Section) -> Vec<String> {
    let mut out = Vec::new();
    if words(body) < 12 && !body.contains("[TBD") {
        out.push("The text is empty or much too short.".into());
    }
    for (cmd, why) in [
        ("\\begin{thebibliography}", "Texo adds the references; only use \\cite with the keys you were given."),
        ("\\bibitem", "Texo adds the references; only use \\cite with the keys you were given."),
        ("\\bibliography", "Texo adds the bibliography."),
        ("\\usepackage", "Packages can't be loaded inside a section."),
        ("\\documentclass", "Write only the section, not a document."),
        ("\\newcommand", "Don't define commands."),
        ("\\def\\", "Don't define commands."),
        ("\\input", "Write the text itself, don't include files."),
        ("\\include{", "Write the text itself, don't include files."),
        ("\\includegraphics", "Texo places the figures; refer to them with \\ref."),
        ("\\begin{figure", "Texo places the figures; refer to them with \\ref."),
        ("\\begin{table", "Texo places the tables; refer to them with \\ref."),
        ("\\begin{tikzpicture", "Texo places the figures; refer to them with \\ref."),
    ] {
        if body.contains(cmd) && !out.iter().any(|o: &String| o.ends_with(why)) {
            out.push(format!("Remove {cmd}. {why}"));
        }
    }
    if sec.kind == SectionKind::Abstract && body.contains("\\cite") {
        out.push("An abstract has no citations.".into());
    }
    if let Some(b) = balance(body) {
        out.push(format!("The LaTeX isn't whole: {b}."));
    }
    out
}

/// Takes out what [`structure`] forbids, as far as code can.
pub fn strip_forbidden(body: &str) -> String {
    let mut t = body.to_string();
    for env in ["thebibliography", "figure*", "figure", "table*", "table", "tikzpicture"] {
        while let Some(e) = super::latex::environment(&t, env).map(str::to_string) {
            t = t.replacen(&e, "", 1);
        }
    }
    let bad = ["\\usepackage", "\\documentclass", "\\newcommand", "\\def\\", "\\input", "\\include", "\\bibliography", "\\bibitem"];
    t.lines().filter(|l| !bad.iter().any(|b| l.contains(b))).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bodies_are_unwrapped() {
        assert_eq!(clean_body("Here it is:\n```latex\n\\section{Method}\n\\label{sec:m}\nWe pour.\n```\nDone."), "We pour.");
        assert_eq!(clean_body("\\begin{abstract}\nShort.\n\\end{abstract}"), "Short.");
        assert_eq!(clean_body("\\documentclass{a}\\begin{document}Hi\\end{document}"), "Hi");
        assert_eq!(clean_body("Text\n\\section{More}\nx"), "Text\n\\subsection{More}\nx");
    }

    #[test]
    fn what_a_section_may_not_have() {
        let sec = Section { kind: SectionKind::Method, ..Default::default() };
        let text = "We pour hot water into cups and wait until it has cooled down to room temperature again.";
        assert!(structure(text, &sec).is_empty());
        let bad = format!("{text}\n\\usepackage{{x}}\n\\begin{{thebibliography}}{{9}}\\bibitem{{a}} A\\end{{thebibliography}}");
        assert_eq!(structure(&bad, &sec).len(), 2);
        assert_eq!(strip_forbidden(&bad).trim(), text);
        assert!(structure("Too short.", &sec)[0].contains("too short"));
        assert!(structure(&format!("{text} {{"), &sec)[0].contains("never closed"));
        let abs = Section { kind: SectionKind::Abstract, ..Default::default() };
        assert!(structure(&format!("{text} \\cite{{a}}"), &abs)[0].contains("no citations"));
    }
}
