//! The tools only a paper run has. They put facts, references and drafts
//! on the desk, and each does its checking before it accepts anything.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use serde_json::{json, Map, Value};

use super::calc::{over_facts, Op};
use super::data::Source;
use super::desk::{clean_body, strip_forbidden, structure, Desk};
use super::facts::{cell_fact, from_text, next_id, Fact, MAX_FACTS};
use super::latex::{balance, environment};
use super::plan::{parse, tidy, Section, SectionKind};
use super::render::Figure;
use super::state::{Draft, Reference};
use crate::agents::kinds::json_in_text;
use crate::agents::kinds::rebuttal::tbd_items;
use crate::agents::tools::registry::{BoxFut, Control, Tool, ToolCx, ToolOutput};
use crate::agents::types::{one_line, PlanStatus, Report};
use crate::ai::llm::ToolSpec;
use crate::library::pipeline;

pub const FIND_FACTS: &str = "find_facts";
pub const ADD_FACT: &str = "add_fact";
pub const PICK_VALUE: &str = "pick_value";
pub const CALCULATE: &str = "calculate";
pub const SUBMIT_OUTLINE: &str = "submit_outline";
pub const SUBMIT_SECTION: &str = "submit_section";
pub const SUBMIT_DIAGRAM: &str = "submit_diagram";
pub const ADD_REFERENCE: &str = "add_reference";
pub const REVISE_SECTION: &str = "revise_section";

fn s(args: &Value, k: &str) -> String {
    match args.get(k) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn n(args: &Value, k: &str) -> u32 {
    args.get(k).and_then(|v| v.as_u64().or_else(|| v.as_str()?.trim().parse().ok())).unwrap_or(0) as u32
}

fn spec(name: &str, description: &str, props: Value, required: &[&str]) -> ToolSpec {
    ToolSpec { name: name.into(), description: description.into(), parameters: json!({"type": "object", "properties": props, "required": required}) }
}

/// Ends the role's loop: its work is on the desk.
fn finish(content: &str, summary: String) -> ToolOutput {
    ToolOutput { content: content.into(), ok: true, summary, control: Some(Control::Finish(Report { kind: "paperPart".into(), data: Map::new() })), data: None }
}

fn bullets(list: &[String]) -> String {
    list.iter().map(|l| format!("- {l}")).collect::<Vec<_>>().join("\n")
}

// --------------------------------------------------------------- facts --

/// Looks through the confirmed facts.
pub struct FindFacts(pub Desk);

impl Tool for FindFacts {
    fn spec(&self) -> ToolSpec {
        spec(FIND_FACTS, "Search the facts sheet by words (a measure, a method, a file). Returns ids, values and sources.", json!({"query": {"type": "string"}}), &["query"])
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let q = s(args, "query").to_lowercase();
            let words: Vec<&str> = q.split_whitespace().collect();
            let mut hits: Vec<(usize, String)> = self.0.read(|st| {
                st.facts
                    .iter()
                    .filter(|f| f.used)
                    .map(|f| {
                        let l = f.line();
                        let low = l.to_lowercase();
                        (words.iter().filter(|w| low.contains(*w)).count(), l)
                    })
                    .filter(|(k, _)| *k > 0 || words.is_empty())
                    .collect()
            });
            hits.sort_by_key(|h| std::cmp::Reverse(h.0));
            let total = hits.len();
            if total == 0 {
                return ToolOutput::ok("No fact matches. Write [TBD: what is missing] instead of a number.", "Found no matching facts");
            }
            let text = hits.into_iter().take(60).map(|h| h.1).collect::<Vec<_>>().join("\n");
            let more = if total > 60 { format!("\n({} more; search with more words.)", total - 60) } else { String::new() };
            ToolOutput::ok(format!("{text}{more}"), format!("Looked up facts: {}", one_line(&q, 60)))
        })
    }
}

fn add(desk: &Desk, fact: Fact) -> ToolOutput {
    let line = fact.line();
    let known = desk.read(|st| (st.facts.len() >= MAX_FACTS + 100, st.facts.iter().find(|f| f.label == fact.label && f.value == fact.value && f.source == fact.source).map(Fact::line)));
    match known {
        (_, Some(l)) => return ToolOutput::ok(format!("This is already on the sheet: {l}"), "Already on the facts sheet"),
        (true, _) => return ToolOutput::err("The facts sheet is full."),
        _ => {}
    }
    let summary = format!("Added {}: {} = {}", fact.id, one_line(&fact.label, 70), fact.with_unit());
    desk.change(|st| st.facts.push(fact));
    ToolOutput::ok(format!("Added to the facts sheet: {line}"), summary)
}

/// A number from a note or log, checked against the line it names.
pub struct AddFact(pub Desk);

impl Tool for AddFact {
    fn spec(&self) -> ToolSpec {
        spec(
            ADD_FACT,
            "Add a number from a text file or the user's description to the facts sheet. Texo checks that the value stands in that line; copy it exactly.",
            json!({"label": {"type": "string", "description": "What was measured, with its conditions"}, "value": {"type": "string"}, "unit": {"type": "string"}, "file": {"type": "string"}, "line": {"type": "integer"}}),
            &["label", "value", "file", "line"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let file = s(args, "file");
            let mut texts = self.0.texts();
            if !texts.contains_key(file.trim_start_matches("./")) && self.0.take_made_file(&file) {
                texts = self.0.texts();
            }
            let id = self.0.read(|st| next_id(&st.facts));
            match from_text(&texts, id, &s(args, "label"), &s(args, "value"), &s(args, "unit"), &file, n(args, "line")) {
                Ok(f) => add(&self.0, f),
                Err(e) => ToolOutput::err(e),
            }
        })
    }
}

/// One cell of a table that is too big to be listed whole.
pub struct PickValue(pub Desk);

impl Tool for PickValue {
    fn spec(&self) -> ToolSpec {
        spec(
            PICK_VALUE,
            "Add one value of a data table to the facts sheet: name the file, the column and the line in the file.",
            json!({"file": {"type": "string"}, "column": {"type": "string"}, "line": {"type": "integer"}, "label": {"type": "string"}}),
            &["file", "column", "line"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let file = s(args, "file");
            let name = file.trim_start_matches("./");
            if !self.0.tables().iter().any(|t| t.file == name) {
                self.0.take_made_file(name);
            }
            let tables = self.0.tables();
            let Some(t) = tables.iter().find(|t| t.file == name) else {
                return ToolOutput::err(format!("There is no data table {name}."));
            };
            let Some(c) = t.column(&s(args, "column")) else {
                return ToolOutput::err(format!("{name} has no such column. {}", t.describe()));
            };
            let Some(r) = t.rows.iter().position(|r| r.line == n(args, "line")) else {
                return ToolOutput::err(format!("{name} has no row on line {}. Its rows are on lines {} to {}.", n(args, "line"), t.rows[0].line, t.rows[t.rows.len() - 1].line));
            };
            let id = self.0.read(|st| next_id(&st.facts));
            match cell_fact(t, r, c, id) {
                Some(mut f) => {
                    let label = s(args, "label");
                    if !label.is_empty() {
                        f.label = one_line(&label, 160);
                    }
                    add(&self.0, f)
                }
                None => ToolOutput::err("That cell has no number."),
            }
        })
    }
}

/// Exact arithmetic over facts.
pub struct Calculate(pub Desk);

impl Tool for Calculate {
    fn spec(&self) -> ToolSpec {
        spec(
            CALCULATE,
            "Texo calculates exactly from facts and adds the result to the sheet. difference, percent_change and ratio take two facts: [new, old].",
            json!({"operation": {"type": "string", "enum": ["difference", "percent_change", "ratio", "mean", "sd", "min", "max", "sum", "count"]}, "facts": {"type": "array", "items": {"type": "string"}}, "label": {"type": "string", "description": "What the result says"}}),
            &["operation", "facts", "label"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let Some(op) = Op::parse(&s(args, "operation")) else {
                return ToolOutput::err("Texo can't do this calculation. Use difference, percent_change, ratio, mean, sd, min, max, sum or count.");
            };
            let ids: Vec<String> = match args.get("facts") {
                Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
                Some(Value::String(x)) => x.split([',', ' ']).filter(|x| !x.is_empty()).map(str::to_string).collect(),
                _ => Vec::new(),
            };
            match self.0.read(|st| over_facts(&st.facts, op, &ids, &s(args, "label"))) {
                Ok(f) => add(&self.0, f),
                Err(e) => ToolOutput::err(e),
            }
        })
    }
}

// ------------------------------------------------------------- outline --

/// The outline, checked against the facts and the data.
pub struct SubmitOutline {
    pub desk: Desk,
    tries: AtomicU32,
}

impl SubmitOutline {
    pub fn new(desk: Desk) -> Self {
        SubmitOutline { desk, tries: AtomicU32::new(0) }
    }
}

/// Puts an outline on the desk. `Err`: what to mend first.
pub fn accept_outline(desk: &Desk, v: &Value, last: bool) -> Result<usize, String> {
    let o = parse(v);
    if o.title.is_empty() || o.sections.len() < 2 {
        return Err("The outline needs a title and its sections: {\"title\": \"...\", \"sections\": [{\"title\", \"purpose\", \"claims\", \"figures\"}], \"figures\": [...]}.".into());
    }
    let (facts, pictures) = desk.read(|s| (s.facts.clone(), s.material.pictures.clone()));
    let (o, wrong) = tidy(o, &facts, &desk.tables(), &pictures);
    if !wrong.is_empty() && !last {
        return Err(format!("Mend these points, then call submit_outline again with the whole outline:\n{}", bullets(&wrong)));
    }
    let count = o.sections.len();
    desk.change(|s| {
        wrong.into_iter().for_each(|w| s.skip(w));
        s.outline = Some(o);
    });
    Ok(count)
}

impl Tool for SubmitOutline {
    fn spec(&self) -> ToolSpec {
        spec(
            SUBMIT_OUTLINE,
            "Hand in the outline: title, sections with their claims, planned figures and tables, and what to search papers for.",
            json!({"title": {"type": "string"}, "sections": {"type": "array", "items": {"type": "object"}}, "figures": {"type": "array", "items": {"type": "object"}}, "searches": {"type": "array", "items": {"type": "string"}}}),
            &["title", "sections"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let v = match args.get("outline") {
                Some(Value::String(t)) => json_in_text(t).unwrap_or(Value::Null),
                _ => args.clone(),
            };
            match accept_outline(&self.desk, &v, self.tries.fetch_add(1, Ordering::SeqCst) > 0) {
                Ok(n) => finish("Outline received. The user will check it.", format!("Handed in an outline with {n} sections")),
                Err(e) => ToolOutput::err(e),
            }
        })
    }
}

// ------------------------------------------------------------ sections --

/// Puts a section on the desk when it holds up. `Err`: the list for the
/// writer. The `last` time, what is still wrong is taken out instead.
pub fn accept_section(desk: &Desk, sec: &Section, raw: &str, last: bool) -> Result<usize, String> {
    let mut body = clean_body(raw);
    let mut wrong = structure(&body, sec);
    if !last {
        for p in desk.check(&body) {
            let m = p.message();
            if !wrong.contains(&m) {
                wrong.push(m);
            }
        }
        if !wrong.is_empty() {
            return Err(format!(
                "Texo didn't accept the section yet:\n{}\nUse \\fact{{F..}} for every result and setting on the facts sheet, and [TBD: what is missing] where there is no fact. Then call submit_section again with the whole section.",
                bullets(&wrong)
            ));
        }
    } else {
        if body.trim().is_empty() {
            return Err("The section is empty.".into());
        }
        body = strip_forbidden(&body);
        if sec.kind == SectionKind::Abstract {
            static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
            let r = R.get_or_init(|| regex::Regex::new(r"\s*\\[a-zA-Z]*cite[a-zA-Z]*(?:\[[^\]]*\])*\{[^}]*\}").expect("valid regex"));
            body = r.replace_all(&body, "").into_owned();
        }
    }
    let mut draft = desk.settle(&body);
    // What was taken out of an earlier version stays listed.
    if let Some(old) = desk.read(|s| s.drafts.get(&sec.id).cloned()) {
        draft.taken.splice(0..0, old.taken);
    }
    draft.problem = balance(&draft.latex).map(|b| format!("The LaTeX isn't whole: {b}."));
    let words = super::latex::words(&draft.latex);
    let taken = draft.taken.len();
    desk.change(|s| s.drafts.insert(sec.id.clone(), draft));
    let note = if taken > 0 { Some(format!("{words} words, {taken} to fill in")) } else { Some(format!("{words} words")) };
    desk.mark(&sec.id, if taken > 0 { PlanStatus::Partly } else { PlanStatus::Done }, note);
    Ok(words)
}

pub struct SubmitSection {
    pub desk: Desk,
    pub section: Section,
    tries: AtomicU32,
}

impl SubmitSection {
    pub fn new(desk: Desk, section: Section) -> Arc<Self> {
        Arc::new(SubmitSection { desk, section, tries: AtomicU32::new(0) })
    }
    /// Whether the writer was sent back once already.
    pub fn tried(&self) -> bool {
        self.tries.load(Ordering::SeqCst) > 0
    }
}

impl Tool for SubmitSection {
    fn spec(&self) -> ToolSpec {
        spec(
            SUBMIT_SECTION,
            "Hand in the finished section: its LaTeX body, without the heading. Texo checks every number, citation and reference in it.",
            json!({"latex": {"type": "string"}}),
            &["latex"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            match accept_section(&self.desk, &self.section, &s(args, "latex"), self.tries.fetch_add(1, Ordering::SeqCst) > 0) {
                Ok(w) => finish("Section received.", format!("Handed in \"{}\" ({w} words)", one_line(&self.section.title, 60))),
                Err(e) => ToolOutput::err(e),
            }
        })
    }
}

/// The editor's change to one section. Never worse than before: a version
/// with an unknown number, citation or reference isn't taken at all.
pub struct ReviseSection(pub Desk);

impl Tool for ReviseSection {
    fn spec(&self) -> ToolSpec {
        spec(
            REVISE_SECTION,
            "Replace one section with a better version: the whole LaTeX body, with its \\fact references, [TBD] items and limitations kept.",
            json!({"section": {"type": "string", "description": "The section's id"}, "latex": {"type": "string"}, "why": {"type": "string"}}),
            &["section", "latex", "why"],
        )
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let id = s(args, "section");
            let (sec, old) = self.0.read(|st| (st.outline.as_ref().and_then(|o| o.sections().find(|x| x.id == id || x.title == id).cloned()), st.drafts.clone()));
            let Some(sec) = sec else {
                return ToolOutput::err(format!("There is no section {id}. The ids are: {}.", old.keys().cloned().collect::<Vec<_>>().join(", ")));
            };
            let body = clean_body(&s(args, "latex"));
            let before = old.get(&sec.id).cloned().unwrap_or_default();
            let mut wrong = structure(&body, &sec);
            wrong.extend(self.0.check(&body).iter().map(|p| p.message()));
            if tbd_items(&body).len() < tbd_items(&before.latex).len() {
                wrong.push("Keep every [TBD: ...] item: only the user can fill those in.".into());
            }
            if sec.kind == SectionKind::Limitations && super::latex::words(&body) * 10 < super::latex::words(&before.latex) * 7 {
                wrong.push("Keep the limitations: don't shorten them.".into());
            }
            if !wrong.is_empty() {
                return ToolOutput::err(format!("The section stays as it was. Mend these points first:\n{}", bullets(&wrong)));
            }
            self.0.change(|st| {
                st.drafts.insert(sec.id.clone(), Draft { latex: body, ..before });
            });
            ToolOutput::ok(format!("Replaced {}.", sec.id), format!("Revised \"{}\": {}", one_line(&sec.title, 50), one_line(&s(args, "why"), 90)))
        })
    }
}

// ------------------------------------------------------------ diagrams --

/// Keeps a diagram to one self-contained picture. `Err`: what to mend.
pub fn accept_diagram(desk: &Desk, fig: &Figure, raw: &str, last: bool) -> Result<(), String> {
    let t = raw.replace("\r\n", "\n");
    let mut wrong = Vec::new();
    let code = environment(&t, "tikzpicture").map(str::to_string);
    let libraries: Vec<&str> = t.lines().map(str::trim).filter(|l| l.starts_with("\\usetikzlibrary{") && l.ends_with('}')).collect();
    match &code {
        None => wrong.push("Send one whole tikzpicture environment.".to_string()),
        Some(c) => {
            wrong.extend(balance(c).map(|b| format!("The LaTeX isn't whole: {b}.")));
            for cmd in ["\\includegraphics", "\\input", "\\write", "\\cite", "\\ref{", "\\fact"] {
                if c.contains(cmd) {
                    wrong.push(format!("Remove {cmd}: a diagram has only shapes, arrows and words."));
                }
            }
            // Numbers in a node's text would be results nobody checked.
            for n in node_texts(c).iter().flat_map(|n| desk.check(n)) {
                wrong.push(format!("{} A diagram shows how something works, not results.", n.message()));
            }
        }
    }
    if let (true, Some(c)) = (wrong.is_empty(), code) {
        let latex = if libraries.is_empty() { c } else { format!("{}\n{c}", libraries.join("\n")) };
        desk.change(|s| s.figures.insert(fig.id.clone(), Draft { latex, ..Default::default() }));
        desk.mark(&format!("figure:{}", fig.id), PlanStatus::Done, None);
        return Ok(());
    }
    if last {
        drop_diagram(desk, fig, "It couldn't be drawn.");
        return Ok(());
    }
    Err(format!("Texo didn't accept the diagram yet:\n{}\nThen call submit_diagram again with the whole picture.", bullets(&wrong)))
}

/// A visible gap instead of a diagram that doesn't work.
pub fn drop_diagram(desk: &Desk, fig: &Figure, why: &str) {
    let latex = format!("\\fbox{{\\parbox{{0.8\\linewidth}}{{\\centering\\vspace{{1.5em}}[TBD: diagram: {}]\\vspace{{1.5em}}}}}}", super::latex::escape(&one_line(if fig.shows.is_empty() { &fig.caption } else { &fig.shows }, 200)).replace(['[', ']'], ""));
    desk.change(|s| {
        s.skip(format!("The diagram \"{}\" is only a placeholder. {why}", one_line(&fig.caption, 80)));
        s.figures.insert(fig.id.clone(), Draft { latex, ..Default::default() });
    });
    desk.mark(&format!("figure:{}", fig.id), PlanStatus::Partly, Some(why.into()));
}

/// The `{…}` texts of TikZ nodes.
fn node_texts(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(i) = code[from..].find("node").map(|i| i + from) {
        from = i + 4;
        let Some(end) = code[i..].find(';').map(|e| i + e) else { break };
        // Past the options and the place: the first brace outside [ ] and ( ).
        let (mut k, s) = (from, code.as_bytes());
        while k < end {
            match s[k] {
                b'[' => k = super::latex::group_end(s, k).unwrap_or(end),
                b'(' => k = code[k..].find(')').map(|x| k + x + 1).unwrap_or(end),
                b'{' => {
                    if let Some(e) = super::latex::group_end(s, k) {
                        out.push(code[k + 1..e - 1].to_string());
                        from = e;
                    }
                    break;
                }
                _ => k += 1,
            }
        }
    }
    out
}

pub struct SubmitDiagram {
    pub desk: Desk,
    pub figure: Figure,
    tries: AtomicU32,
}

impl SubmitDiagram {
    pub fn new(desk: Desk, figure: Figure) -> Arc<Self> {
        Arc::new(SubmitDiagram { desk, figure, tries: AtomicU32::new(0) })
    }
}

impl Tool for SubmitDiagram {
    fn spec(&self) -> ToolSpec {
        spec(SUBMIT_DIAGRAM, "Hand in the diagram: one tikzpicture environment, with \\usetikzlibrary lines before it if it needs them.", json!({"latex": {"type": "string"}}), &["latex"])
    }
    fn call<'a>(&'a self, _: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            match accept_diagram(&self.desk, &self.figure, &s(args, "latex"), self.tries.fetch_add(1, Ordering::SeqCst) > 0) {
                Ok(()) => finish("Diagram received.", format!("Drew \"{}\"", one_line(&self.figure.caption, 70))),
                Err(e) => ToolOutput::err(e),
            }
        })
    }
}

// ---------------------------------------------------------- literature --

/// Adds a paper to the reference list, only when its DOI or arXiv id
/// resolves at the source.
pub struct AddReference(pub Desk);

impl Tool for AddReference {
    fn spec(&self) -> ToolSpec {
        spec(
            ADD_REFERENCE,
            "Add a paper you found to the paper's references. Texo looks its DOI or arXiv id up and only adds it when it exists.",
            json!({"id": {"type": "string", "description": "DOI or arXiv id"}, "why": {"type": "string", "description": "What this paper is cited for, in one sentence"}}),
            &["id", "why"],
        )
    }
    fn call<'a>(&'a self, cx: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move {
            let Some(net) = &cx.net else { return ToolOutput::err("Web access isn't available in this run.") };
            let id = s(args, "id");
            let added = self.0.read(|st| st.references.iter().map(|r| r.bibtex.clone()).collect::<Vec<_>>().join("\n"));
            let mut bibs = self.0.bibs.as_ref().clone();
            bibs.push(("the new references".into(), added));
            if let Some(msg) = pipeline::already_cited(&bibs, &id) {
                return ToolOutput::err(msg);
            }
            let ctx = pipeline::scoped(net, Some(cx.root.to_string_lossy().into_owned()), None);
            let entry = match pipeline::fetch_entry(&ctx, &id, &bibs).await {
                Ok(e) => e,
                Err(e) => return ToolOutput::err(format!("{id} wasn't added: {}", e.message)),
            };
            // Built from the library because the service didn't answer: not
            // proof that the paper exists.
            if entry.doi.is_none() && entry.arxiv_id.is_none() || !matches!(entry.source.as_str(), "doi.org" | "arXiv") {
                return ToolOutput::err(format!("{id} wasn't added: Texo couldn't look it up just now. Try another paper, or this one again later."));
            }
            let unique = match pipeline::unique_entry(&entry, &bibs) {
                Ok(u) => u,
                Err(e) => return ToolOutput::err(e),
            };
            let r = Reference {
                key: unique.key.clone(),
                title: entry.title.clone().unwrap_or_default(),
                year: entry.year,
                id: entry.doi.clone().or(entry.arxiv_id.clone()).unwrap_or(id),
                bibtex: unique.bibtex,
                why: s(args, "why"),
                warnings: unique.warnings,
            };
            let summary = format!("Added {}: {}", r.key, one_line(&r.title, 90));
            let text = format!("Added \"{}\" with the key {}.", r.title, r.key);
            let count = self.0.change(|st| {
                st.references.push(r);
                st.references.len()
            });
            self.0.mark("literature", PlanStatus::Active, Some(format!("{count} added")));
            ToolOutput::ok(text, summary)
        })
    }
}

/// Tables in the material, described for a model.
pub fn describe_sources(sources: &[Source], text_chars: usize) -> String {
    let mut out = String::new();
    for src in sources {
        match src {
            Source::Table(t) => out.push_str(&format!("Data table {}\n", t.describe())),
            Source::Values { file, values } => out.push_str(&format!("{file}: {} named values, all on the facts sheet.\n", values.len())),
            Source::Text { file, text } => {
                let mut body = String::new();
                for (i, l) in text.lines().enumerate() {
                    if body.len() > text_chars {
                        body.push_str(&format!("(cut here; {} lines in all. Use read_file for the rest.)\n", text.lines().count()));
                        break;
                    }
                    body.push_str(&format!("{}| {}\n", i + 1, l.chars().take(400).collect::<String>()));
                }
                out.push_str(&format!("Text file {file}:\n{body}"));
            }
        }
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_texts_of_a_diagram() {
        let c = "\\begin{tikzpicture}\\node[draw={x}] (a) at (0,3) {Pour};\n\\draw (a) -- node[above] {30 s} (b); \\node (c) {\\textbf{Wait}};\\end{tikzpicture}";
        assert_eq!(node_texts(c), ["Pour", "30 s", "\\textbf{Wait}"]);
    }

    #[test]
    fn long_texts_are_cut_with_a_word() {
        let text = (0..100).map(|i| format!("line {i}")).collect::<Vec<_>>().join("\n");
        let d = describe_sources(&[Source::Text { file: "log.txt".into(), text }], 80);
        assert!(d.contains("1| line 0") && d.contains("100 lines in all"));
    }
}
