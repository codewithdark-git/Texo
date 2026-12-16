//! Puts the paper together in the project's own format: the template's
//! preamble and title block stay, its placeholder text goes.

use std::collections::BTreeSet;
use std::sync::OnceLock;

use regex::Regex;

use super::latex::{escape, group_end};
use crate::agents::kinds::cheat::strip_comments;
use crate::agents::tools::bibtex;
use crate::templates::Template;

/// The format used when the project has no usable main document.
const PLAIN: &str = "\\documentclass[11pt]{article}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath, amssymb}\n\\usepackage{graphicx}\n\\usepackage{booktabs}\n\\usepackage{hyperref}\n\n\\title{}\n\\author{}\n\\date{}\n\n\\begin{document}\n\\maketitle\n\\end{document}\n";

const PAPERS: [Template; 5] = [Template::Blank, Template::Example, Template::Conference, Template::Report, Template::Thesis];

fn re(slot: &'static OnceLock<Regex>, p: &str) -> &'static Regex {
    slot.get_or_init(|| Regex::new(p).expect("valid regex"))
}

/// What the writers need to know about the format.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Format {
    /// The document Texo starts from.
    pub base: String,
    pub two_column: bool,
    /// Sections are `\chapter`s.
    pub chapters: bool,
    /// The user has own text in the main document: it isn't replaced unless
    /// they say so.
    pub has_own_text: bool,
}

fn class(tex: &str) -> Option<(String, String)> {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}").captures(tex).map(|c| (c[2].trim().to_string(), c.get(1).map(|m| m.as_str().to_string()).unwrap_or_default()))
}

/// Whether most lines of `body` come from one of Texo's templates.
fn from_template(body: &str) -> bool {
    let lines = |s: &str| s.lines().map(str::trim).filter(|l| l.len() > 3).map(str::to_string).collect::<Vec<_>>();
    let mine = lines(body);
    PAPERS.iter().any(|t| {
        let theirs: BTreeSet<String> = t.files().iter().flat_map(|(_, text)| lines(text)).collect();
        mine.iter().filter(|l| theirs.contains(*l)).count() * 10 >= mine.len() * 9
    })
}

pub fn format_of(main: Option<&str>) -> Format {
    let Some(tex) = main.filter(|t| t.contains("\\begin{document}")) else {
        return Format { base: PLAIN.into(), ..Default::default() };
    };
    let code = strip_comments(tex);
    let (class, options) = class(&code).unwrap_or_default();
    let body = tex.split_once("\\begin{document}").map(|x| x.1).unwrap_or_default();
    let body_code = strip_comments(body);
    let own = super::latex::words(&body_code) > 60 && !from_template(body) || body_code.contains("\\input") && !from_template(body);
    // Slides, letters and CVs have no sections and abstract to fill.
    let usable = !["beamer", "letter", "scrlttr2", "moderncv"].contains(&class.as_str());
    if !usable {
        return Format { base: PLAIN.into(), has_own_text: true, ..Default::default() };
    }
    Format {
        two_column: options.split(',').any(|o| o.trim() == "twocolumn") || class.starts_with("IEEEtran") || code.contains("\\twocolumn"),
        chapters: matches!(class.as_str(), "report" | "book" | "scrreprt" | "scrbook" | "memoir") && (code.contains("\\chapter") || code.contains("\\include") || code.contains("\\input")),
        has_own_text: own,
        base: tex.to_string(),
    }
}

/// The example entries of Texo's templates: nobody may cite those.
pub fn real_keys(bibs: &[(String, String)]) -> BTreeSet<String> {
    let samples: Vec<(String, String)> = PAPERS
        .iter()
        .flat_map(|t| t.files())
        .filter(|(f, _)| f.ends_with(".bib"))
        .flat_map(|(_, text)| bibtex::parse_entries(text))
        .map(|e| (e.key.clone(), e.get("title").unwrap_or_default().to_string()))
        .collect();
    bibs.iter()
        .flat_map(|(_, text)| bibtex::parse_entries(text))
        .filter(|e| !e.key.trim().is_empty() && !samples.iter().any(|(k, t)| *k == e.key && t == e.get("title").unwrap_or_default()))
        .map(|e| e.key)
        .collect()
}

/// The `.bib` file the format reads (`\bibliography{refs}`), if it names one.
pub fn bib_of(format: &Format) -> Option<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let code = strip_comments(&format.base);
    let name = re(&R, r"\\(?:bibliography|addbibresource(?:\[[^\]]*\])?)\s*\{([^},]+)").captures(&code)?[1].trim().to_string();
    Some(if name.ends_with(".bib") { name } else { format!("{name}.bib") })
}

/// One piece of the body: a section with its figures.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Part {
    /// The unit it comes from (`method`, `figure:cooling`).
    pub unit: String,
    pub latex: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Document {
    /// Plain text.
    pub title: String,
    pub abstract_: Option<String>,
    pub parts: Vec<Part>,
    pub packages: BTreeSet<String>,
    /// The references file, when the text cites something.
    pub bib: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Assembled {
    pub text: String,
    /// First and last line of every unit, to place compile errors.
    pub units: Vec<(String, u32, u32)>,
}

impl Assembled {
    pub fn unit_at(&self, line: u32) -> Option<&str> {
        self.units.iter().find(|(_, a, b)| (*a..=*b).contains(&line)).map(|(u, _, _)| u.as_str())
    }
}

/// Replaces the argument of `\name{…}`; `None` when there is no such command.
fn set_argument(tex: &str, name: &str, f: impl Fn(&str) -> Option<String>) -> Option<String> {
    let want = format!("\\{name}");
    let mut from = 0;
    while let Some(i) = tex[from..].find(&want).map(|i| i + from) {
        let mut k = i + want.len();
        let line = &tex[tex[..i].rfind('\n').map(|x| x + 1).unwrap_or(0)..i];
        let s = tex.as_bytes();
        if s.get(k).is_some_and(u8::is_ascii_alphabetic) || line.replace("\\%", "").contains('%') {
            from = k;
            continue;
        }
        while s.get(k).is_some_and(u8::is_ascii_whitespace) || s.get(k) == Some(&b'[') {
            k = if s[k] == b'[' { group_end(s, k)? } else { k + 1 };
        }
        if s.get(k) != Some(&b'{') {
            from = k;
            continue;
        }
        let end = group_end(s, k)?;
        return Some(match f(&tex[k + 1..end - 1]) {
            Some(new) => format!("{}{{{new}}}{}", &tex[..k], &tex[end..]),
            None => tex.to_string(),
        });
    }
    None
}

/// A name block that only says where names go.
fn placeholder_author(a: &str) -> bool {
    let l = a.to_lowercase();
    a.trim().is_empty() || ["author", "your name", "example.org", "example.com", "jane doe", "john doe", "first name", "student name"].iter().any(|p| l.contains(p))
}

fn lead_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^\s*(?:\\(?:Huge|huge|LARGE|Large|large|bfseries|bf|sffamily|scshape)\b\s*)+")
}

fn title_block(head: &str, title: &str) -> String {
    let t = escape(title);
    let with = |old: &str| Some(format!("{}{t}", lead_re().find(old).map(|m| m.as_str()).unwrap_or_default()));
    let mut out = set_argument(head, "title", with).unwrap_or_else(|| insert_before_document(head, &format!("\\title{{{t}}}\n")));
    let blank = |old: &str| placeholder_author(old).then(String::new);
    out = set_argument(&out, "author", blank).unwrap_or_else(|| insert_before_document(&out, "\\author{}\n"));
    out
}

fn insert_before_document(tex: &str, what: &str) -> String {
    let i = tex.find("\\begin{document}").unwrap_or(0);
    format!("{}{what}{}", &tex[..i], &tex[i..])
}

fn has_package(preamble: &str, name: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}").captures_iter(preamble).any(|c| c[1].split(',').any(|p| p.trim() == name))
}

/// `\subsection` one level up, for formats made of chapters.
fn raise(tex: &str) -> String {
    tex.replace("\\subsection", "\\section").replace("\\subsubsection", "\\subsection")
}

pub fn heading(format: &Format, title: &str, id: &str) -> String {
    format!("\\{}{{{}}}\n\\label{{sec:{id}}}\n\n", if format.chapters { "chapter" } else { "section" }, escape(title))
}

pub fn assemble(format: &Format, doc: &Document) -> Assembled {
    let base = format.base.replace("\r\n", "\n");
    let code = strip_comments(&base);
    let begin = base.find("\\begin{document}").unwrap_or(0);
    // The title block ends with \maketitle, wherever the format has it.
    let make = {
        let mut at = begin;
        loop {
            match base[at..].find("\\maketitle") {
                Some(i) => {
                    let line = base[..at + i].rfind('\n').map(|x| x + 1).unwrap_or(0);
                    if !base[line..at + i].contains('%') {
                        break Some(at + i + "\\maketitle".len());
                    }
                    at += i + 10;
                }
                None => break None,
            }
        }
    };
    let head = match make {
        Some(end) => base[..end].to_string(),
        None => format!("{}\\begin{{document}}\n\\maketitle", &base[..begin]),
    };
    let mut head = title_block(&head, &doc.title);

    let mut add = String::new();
    let pre = strip_comments(&head);
    for p in &doc.packages {
        if !has_package(&pre, p) && !(p == "tikz" && (doc.packages.contains("pgfplots") || has_package(&pre, "pgfplots"))) {
            add.push_str(&format!("\\usepackage{{{p}}}\n"));
        }
    }
    if doc.packages.contains("pgfplots") && !pre.contains("compat=") {
        add.push_str("\\pgfplotsset{compat=newest}\n");
    }
    if !add.is_empty() {
        head = insert_before_document(&head, &add);
    }

    // Some classes want the abstract before \maketitle.
    let mut units: Vec<(String, u32, u32)> = Vec::new();
    let mut text = String::new();
    let count = |s: &str| s.matches('\n').count() as u32 + 1;
    let body_abstract = match (&doc.abstract_, head.find("\\begin{abstract}")) {
        (Some(a), Some(i)) if i > begin => {
            let end = head[i..].find("\\end{abstract}").map(|e| i + e).unwrap_or(head.len());
            text.push_str(&head[..i]);
            let first = count(&text);
            text.push_str(&format!("\\begin{{abstract}}\n{}\n", a.trim()));
            units.push(("abstract".into(), first, count(&text)));
            text.push_str(&head[end..]);
            None
        }
        (a, _) => {
            text.push_str(&head);
            a.as_ref()
        }
    };
    text.push_str("\n\n");
    if let Some(a) = body_abstract {
        let first = count(&text);
        let no_env = matches!(class(&code).map(|c| c.0).as_deref(), Some("book" | "scrbook"));
        text.push_str(&if no_env { format!("\\section*{{Abstract}}\n{}\n\n", a.trim()) } else { format!("\\begin{{abstract}}\n{}\n\\end{{abstract}}\n\n", a.trim()) });
        units.push(("abstract".into(), first, count(&text)));
    }
    if code.contains("\\tableofcontents") {
        text.push_str("\\tableofcontents\n\n");
    }
    for p in &doc.parts {
        let first = count(&text);
        let latex = if format.chapters { raise(&p.latex) } else { p.latex.clone() };
        text.push_str(latex.trim_end());
        text.push_str("\n\n");
        units.push((p.unit.clone(), first, count(&text).saturating_sub(1)));
    }
    if let Some(bib) = &doc.bib {
        let stem = bib.trim_end_matches(".bib");
        if code.contains("\\printbibliography") {
            text.push_str("\\printbibliography\n\n");
        } else {
            static S: OnceLock<Regex> = OnceLock::new();
            let style = re(&S, r"\\bibliographystyle\s*\{([^}]*)\}").captures(&code).map(|c| c[1].to_string()).unwrap_or_else(|| "plain".into());
            text.push_str(&format!("\\bibliographystyle{{{style}}}\n\\bibliography{{{stem}}}\n\n"));
        }
    }
    text.push_str("\\end{document}\n");
    Assembled { text, units }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn template(t: Template) -> &'static str {
        t.files()[0].1
    }

    fn doc() -> Document {
        Document {
            title: "Cups & cooling: 50% less_heat".into(),
            abstract_: Some("We measure cups.".into()),
            parts: vec![
                Part { unit: "method".into(), latex: "\\section{Method}\n\\label{sec:method}\n\n\\subsection{Cups}\nText \\cite{a}.".into() },
                Part { unit: "figure:cooling".into(), latex: "\\begin{figure}X\\end{figure}\n".into() },
            ],
            packages: ["pgfplots", "booktabs", "tikz"].map(String::from).into(),
            bib: Some("references.bib".into()),
        }
    }

    #[test]
    fn the_conference_template_is_filled_in() {
        let f = format_of(Some(template(Template::Conference)));
        assert!(f.two_column && !f.chapters && !f.has_own_text);
        assert_eq!(bib_of(&f).as_deref(), Some("references.bib"));
        let a = assemble(&f, &doc());
        let t = &a.text;
        assert!(t.contains("\\title{\\Large\\bfseries Cups \\& cooling: 50\\% less\\_heat}"), "{t}");
        assert!(t.contains("\\author{}") && !t.contains("First Author"), "names stay blank");
        assert!(!t.contains("placeholder") && !t.contains("surname2023conf"));
        assert_eq!(t.matches("\\usepackage{booktabs}").count(), 1);
        assert!(t.contains("\\usepackage{pgfplots}\n\\pgfplotsset{compat=newest}\n\\begin{document}"));
        assert!(!t.contains("\\usepackage{tikz}"), "pgfplots brings it");
        assert!(t.find("\\maketitle").unwrap() < t.find("\\begin{abstract}").unwrap());
        assert!(t.contains("\\bibliographystyle{plain}\n\\bibliography{references}\n\n\\end{document}"));
        // Lines lead back to their unit.
        let line = |s: &str| t[..t.find(s).unwrap()].matches('\n').count() as u32 + 1;
        assert_eq!(a.unit_at(line("Text \\cite")), Some("method"));
        assert_eq!(a.unit_at(line("X\\end")), Some("figure:cooling"));
        assert_eq!(a.unit_at(line("We measure")), Some("abstract"));
        assert_eq!(a.unit_at(1), None);
    }

    #[test]
    fn chapters_and_every_paper_template() {
        let f = format_of(Some(template(Template::Report)));
        assert!(f.chapters);
        let t = assemble(&f, &doc()).text;
        assert!(t.contains("\\section{Cups}") && heading(&f, "A", "a").starts_with("\\chapter{A}"));
        for p in PAPERS {
            let f = format_of(Some(template(p)));
            assert!(!f.has_own_text, "{p:?}");
            let t = assemble(&f, &doc()).text;
            assert_eq!(super::super::latex::balance(&t), None, "{p:?}");
            for once in ["\\maketitle", "\\begin{document}", "\\end{document}", "\\author{"] {
                assert_eq!(strip_comments(&t).matches(once).count(), 1, "{p:?}: {once}");
            }
        }
    }

    #[test]
    fn the_users_own_text_and_names_are_noticed() {
        let own = format!("\\documentclass{{article}}\n\\title{{T}}\n\\author{{Ada Lovelace}}\n\\begin{{document}}\n\\maketitle\n{}\n\\end{{document}}\n", "These are words the user wrote themselves. ".repeat(12));
        let f = format_of(Some(&own));
        assert!(f.has_own_text);
        let t = assemble(&f, &doc()).text;
        assert!(t.contains("\\author{Ada Lovelace}") && !t.contains("wrote themselves"));
        // Slides can't hold a paper; a missing main document neither.
        assert!(format_of(Some(template(Template::Presentation))).has_own_text);
        assert!(format_of(Some(template(Template::Presentation))).base.contains("{article}"));
        let f = format_of(None);
        assert!(!f.has_own_text);
        assert!(assemble(&f, &doc()).text.contains("\\title{Cups"));
    }

    #[test]
    fn an_abstract_before_maketitle_stays_there() {
        let base = "\\documentclass{acmart}\n\\begin{document}\n\\title{Old}\n\\begin{abstract}\nOld words\n\\end{abstract}\n\\maketitle\nBody\n\\end{document}\n";
        let t = assemble(&format_of(Some(base)), &doc()).text;
        assert!(!t.contains("Old") && t.matches("\\begin{abstract}").count() == 1, "{t}");
        assert!(t.find("We measure").unwrap() < t.find("\\maketitle").unwrap());
    }

    #[test]
    fn sample_references_dont_count() {
        let bib = Template::Conference.files()[1].1.to_string();
        let mine = format!("{bib}\n@article{{newton1701, title={{Scala graduum caloris}}, year={{1701}}}}\n");
        assert_eq!(real_keys(&[("references.bib".into(), mine)]), BTreeSet::from(["newton1701".to_string()]));
    }
}
