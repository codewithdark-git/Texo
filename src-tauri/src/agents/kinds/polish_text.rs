//! The text side of "Polish the writing": cutting a paper into sections,
//! and telling what a rewrite must leave exactly as it was.

use std::collections::BTreeMap;

use crate::agents::types::one_line;

/// Longer sections are split at subsections or paragraphs.
const PART_CHARS: usize = 7000;

/// A stretch of one file: a section, or a part of a long one.
#[derive(Debug, Clone, PartialEq)]
pub struct Part {
    pub file: String,
    /// The place among the file's parts.
    pub index: usize,
    pub heading: String,
    pub text: String,
}

/// The index after the `}` of the group that starts at `at`.
fn group_end(s: &str, at: usize) -> Option<usize> {
    let b = s.as_bytes();
    let (mut depth, mut i) = (0usize, at);
    while i < b.len() {
        match b[i] {
            b'\\' => i += 1,
            b'{' => depth += 1,
            b'}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// The title when this line starts a new section (or, `deep`, a subsection).
fn heading_at(line: &str, deep: bool) -> Option<String> {
    let t = line.trim_start();
    if !deep && t.starts_with("\\begin{abstract}") {
        return Some("Abstract".into());
    }
    let names: &[&str] = if deep { &["\\subsection", "\\subsubsection", "\\paragraph"] } else { &["\\chapter", "\\section"] };
    let name = names.iter().find(|n| t.strip_prefix(**n).is_some_and(|r| r.starts_with(['{', '*', '['])))?;
    let rest = &t[name.len()..];
    let open = rest.find('{')?;
    let title = match group_end(rest, open) {
        Some(end) => &rest[open + 1..end - 1],
        None => &rest[open + 1..],
    };
    Some(one_line(title, 80))
}

/// Cuts before every line `starts` picks; the pieces join to the whole text.
fn cut(text: &str, starts: impl Fn(&str) -> Option<String>) -> Vec<(Option<String>, &str)> {
    let mut out: Vec<(Option<String>, &str)> = Vec::new();
    let (mut from, mut title, mut at) = (0, None, 0);
    for line in text.split_inclusive('\n') {
        if let Some(h) = starts(line) {
            if at > from {
                out.push((title.take(), &text[from..at]));
            }
            (from, title) = (at, Some(h));
        }
        at += line.len();
    }
    out.push((title, &text[from..]));
    out
}

/// Splits a long text at blank lines outside environments.
fn by_paragraphs(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut from, mut at, mut depth) = (0usize, 0usize, 0i32);
    for line in text.split_inclusive('\n') {
        depth += line.matches("\\begin{").count() as i32 - line.matches("\\end{").count() as i32;
        at += line.len();
        if line.trim().is_empty() && depth <= 0 && at - from >= PART_CHARS * 2 / 3 {
            out.push(&text[from..at]);
            from = at;
        }
    }
    if from < text.len() {
        out.push(&text[from..]);
    }
    out
}

/// Where the document's text starts and ends in a file.
fn body(text: &str) -> (usize, usize) {
    const BEGIN: &str = "\\begin{document}";
    let to = text.find("\\end{document}").unwrap_or(text.len());
    let from = text.find(BEGIN).map_or(0, |i| i + BEGIN.len());
    (from.min(to), to)
}

/// A file's parts, in order; joined they are its text between
/// `\begin{document}` and `\end{document}`.
pub fn parts_of(file: &str, text: &str) -> Vec<Part> {
    let (from, to) = body(text);
    let mut out: Vec<Part> = Vec::new();
    let mut push = |heading: String, text: &str| {
        let index = out.len();
        out.push(Part { file: file.into(), index, heading, text: text.into() });
    };
    for (title, piece) in cut(&text[from..to], |l| heading_at(l, false)) {
        let title = title.unwrap_or_else(|| file.to_string());
        if piece.len() <= PART_CHARS {
            push(title, piece);
            continue;
        }
        for (sub, text) in cut(piece, |l| heading_at(l, true)) {
            let name = sub.map(|s| format!("{title}: {s}")).unwrap_or_else(|| title.clone());
            let pieces = if text.len() > PART_CHARS { by_paragraphs(text) } else { vec![text] };
            let many = pieces.len() > 1;
            for (i, p) in pieces.into_iter().enumerate() {
                push(if many { format!("{name} ({})", i + 1) } else { name.clone() }, p);
            }
        }
    }
    out
}

/// Where part `index` starts in its file.
pub fn offset_of(file: &str, whole: &str, index: usize) -> usize {
    body(whole).0 + parts_of(file, whole).iter().take(index).map(|p| p.text.len()).sum::<usize>()
}

/// Environments whose content is kept as it is.
const FIXED_ENVS: &[&str] = &[
    "equation", "align", "alignat", "gather", "multline", "eqnarray", "flalign", "math", "displaymath", "array", "cases", "split", "matrix",
    "tabular", "tabularx", "longtable", "tikzpicture", "axis", "lstlisting", "verbatim", "minted", "algorithmic", "algorithm2e", "thebibliography",
    "filecontents",
];

/// Commands whose arguments aren't running text.
const FIXED_COMMANDS: &[&str] = &[
    "label", "ref", "eqref", "pageref", "autoref", "cref", "Cref", "nameref", "vref", "includegraphics", "input", "include", "subfile", "url", "href",
    "bibliography", "bibliographystyle", "addbibresource", "printbibliography", "part", "chapter", "section", "subsection", "subsubsection", "paragraph",
    "subparagraph", "begin", "end", "gls", "Gls", "acrshort", "SI", "si", "num", "qty", "vspace", "hspace", "usepackage", "newcommand", "renewcommand",
];

enum Piece<'a> {
    /// Running text.
    Text(&'a str),
    /// Something kept as it is: what it is, and its source.
    Fixed(&'static str, &'a str),
}

fn what_command(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    match name {
        _ if lower.contains("cite") => "citation",
        "label" => "label",
        "begin" | "end" => "environment",
        "chapter" | "part" => "heading",
        _ if lower.contains("section") || lower.contains("paragraph") => "heading",
        _ if lower.ends_with("ref") && lower != "href" => "reference",
        _ => "command",
    }
}

/// The end of a command's star, `[..]` and `{..}` arguments.
fn arguments_end(s: &str, mut end: usize) -> usize {
    let b = s.as_bytes();
    if b.get(end) == Some(&b'*') {
        end += 1;
    }
    loop {
        let next = match b.get(end) {
            Some(b'[') => s[end..].find(']').map(|p| end + p + 1),
            Some(b'{') => group_end(s, end),
            _ => None,
        };
        match next {
            Some(e) => end = e,
            None => return end,
        }
    }
}

/// The end of the formula that starts with `$` or `$$` at `at`.
fn dollar_end(s: &str, at: usize) -> usize {
    let b = s.as_bytes();
    let open = if b.get(at + 1) == Some(&b'$') { 2 } else { 1 };
    let mut j = at + open;
    while let Some(c) = b.get(j) {
        match c {
            b'\\' => j += 2,
            b'$' => break,
            _ => j += 1,
        }
    }
    (j + open).min(s.len())
}

/// Walks LaTeX source and tells running text from what must stay.
fn scan<'a>(s: &'a str, f: &mut dyn FnMut(Piece<'a>)) {
    let b = s.as_bytes();
    let (mut i, mut from) = (0usize, 0usize);
    let until = |at: usize, what: &str| s[at..].find(what).map_or(s.len(), |p| at + p + what.len());
    while i < b.len() {
        let fixed: Option<(&'static str, usize)> = match b[i] {
            b'%' => Some(("comment", s[i..].find('\n').map_or(s.len(), |p| i + p))),
            b'$' => Some(("formula", dollar_end(s, i))),
            b'\\' => {
                let letters = b[i + 1..].iter().take_while(|c| c.is_ascii_alphabetic()).count();
                let name = &s[i + 1..i + 1 + letters];
                let end = i + 1 + letters;
                match (letters, b.get(i + 1)) {
                    (0, Some(b'[')) => Some(("formula", until(i, "\\]"))),
                    (0, Some(b'(')) => Some(("formula", until(i, "\\)"))),
                    (0, _) => {
                        // An escaped sign belongs to the text ("5\%").
                        i += 1 + s[i + 1..].chars().next().map_or(0, char::len_utf8);
                        continue;
                    }
                    _ => {
                        let env = s[end..].strip_prefix('{').and_then(|r| r.split('}').next()).filter(|_| name == "begin");
                        if let Some(e) = env.filter(|e| FIXED_ENVS.contains(&e.trim_end_matches('*'))) {
                            Some(("formula, table or listing", until(i, &format!("\\end{{{e}}}"))))
                        } else if name.to_ascii_lowercase().contains("cite") || FIXED_COMMANDS.contains(&name) {
                            Some((what_command(name), arguments_end(s, end)))
                        } else {
                            // \emph, \footnote …: their argument is text.
                            f(Piece::Text(&s[from..i]));
                            (i, from) = (end, end);
                            continue;
                        }
                    }
                }
            }
            _ => None,
        };
        match fixed {
            Some((what, end)) => {
                f(Piece::Text(&s[from..i]));
                f(Piece::Fixed(what, &s[i..end]));
                (i, from) = (end, end);
            }
            None => i += 1,
        }
    }
    f(Piece::Text(&s[from..]));
}

/// Words of running text: commands, maths and tables don't count.
pub fn prose_words(text: &str) -> usize {
    let mut n = 0;
    scan(text, &mut |piece| {
        if let Piece::Text(t) = piece {
            n += t.split_whitespace().filter(|w| w.chars().any(char::is_alphabetic)).count();
        }
    });
    n
}

/// Numbers written with digits, as they stand ("1,024", "0.5", "95").
fn numbers(text: &str) -> Vec<String> {
    let c: Vec<char> = text.chars().collect();
    let digit = |i: usize| c.get(i).is_some_and(char::is_ascii_digit);
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        if !digit(i) {
            i += 1;
            continue;
        }
        let from = i;
        while digit(i) || (matches!(c.get(i), Some('.' | ',')) && digit(i + 1)) {
            i += 1;
        }
        out.push(c[from..i].iter().collect());
    }
    out
}

/// Everything that must be the same after a rewrite, counted.
fn fixed_things(text: &str) -> BTreeMap<(&'static str, String), usize> {
    let mut out: BTreeMap<(&'static str, String), usize> = BTreeMap::new();
    let mut add = |what: &'static str, v: String| *out.entry((what, v)).or_insert(0) += 1;
    let squash = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ");
    scan(text, &mut |piece| match piece {
        Piece::Text(t) => numbers(t).into_iter().for_each(|n| add("number", n)),
        Piece::Fixed("comment", t) if t.trim_start_matches('%').trim().is_empty() => {}
        Piece::Fixed(what, t) => add(what, squash(t)),
    });
    out
}

/// What a rewrite lost or added that had to stay, in words for the model
/// and the report. Empty when all is well.
pub fn differences(before: &str, after: &str) -> Vec<String> {
    let (a, b) = (fixed_things(before), fixed_things(after));
    let mut out = Vec::new();
    for (key, n) in &a {
        if b.get(key).copied().unwrap_or(0) < *n {
            out.push(format!("The {} {} is missing.", key.0, one_line(&key.1, 80)));
        }
    }
    for (key, n) in &b {
        if a.get(key).copied().unwrap_or(0) < *n {
            out.push(format!("The {} {} was added.", key.0, one_line(&key.1, 80)));
        }
    }
    let open = |t: &str| t.matches('{').count() as i64 - t.matches('}').count() as i64;
    if open(before) != open(after) {
        out.push("The braces don't match any more.".into());
    }
    let (w, v) = (prose_words(before), prose_words(after));
    if v * 2 < w || v > w * 2 + 10 {
        out.push(format!("The text went from {w} to {v} words; keep all of its content."));
    }
    out
}

/// The section in the model's answer, with the original's blank ends and
/// line endings.
pub fn rewritten(answer: &str, before: &str) -> Option<String> {
    let t = answer.trim();
    let inner = match t.find("```") {
        Some(a) => {
            let rest = &t[a + 3..];
            let rest = &rest[rest.find('\n')? + 1..];
            &rest[..rest.rfind("```")?]
        }
        None => t,
    };
    let inner = inner.trim();
    if inner.is_empty() {
        return None;
    }
    let lead = &before[..before.len() - before.trim_start().len()];
    let tail = &before[before.trim_end().len()..];
    let inner = inner.replace("\r\n", "\n");
    let inner = if before.contains("\r\n") { inner.replace('\n', "\r\n") } else { inner };
    Some(format!("{lead}{inner}{tail}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAPER: &str = "\\documentclass{article}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\nWe leverage a novel approach \\cite{a}.\n\\end{abstract}\n\\section{Intro \\textbf{x}}\n\\label{sec:i}\nIt is worth noting that 95\\% of cups, $T_0=3$, cool.\n\\section*{Method}\nText.\n\\end{document}\nrest";

    #[test]
    fn a_paper_is_cut_into_its_sections_without_losing_a_letter() {
        let parts = parts_of("main.tex", PAPER);
        assert_eq!(parts.iter().map(|p| p.heading.as_str()).collect::<Vec<_>>(), ["main.tex", "Abstract", "Intro \\textbf{x}", "Method"]);
        assert!(PAPER[offset_of("main.tex", PAPER, 2)..].starts_with("\\section{Intro"));
        let joined: String = parts.iter().map(|p| p.text.as_str()).collect();
        assert!(PAPER.contains(&joined) && joined.ends_with("Text.\n"));
        // Long sections are cut at subsections, then at paragraphs, never inside a float.
        let para = format!("{}\n\n", "word ".repeat(300));
        let long = format!("\\section{{A}}\n{para}\\subsection{{B}}\n{}\\begin{{table}}\n{para}\\end{{table}}\n\n{para}", para.repeat(5));
        let parts = parts_of("a.tex", &long);
        assert_eq!(parts.iter().map(|p| p.text.as_str()).collect::<String>(), long);
        assert!(parts.len() >= 3 && parts.iter().all(|p| p.text.matches("\\begin").count() == p.text.matches("\\end").count()));
        assert!(parts[1].heading.starts_with("A: B"));
    }

    #[test]
    fn what_must_stay_is_compared() {
        let before = "It is worth noting that 95\\% of the 1,024 cups cool \\cite[p.~3]{a,b}, see Fig.~\\ref{f}. % check\n\\begin{equation}\nT = 3 \\label{e}\n\\end{equation}\nThis is \\emph{very} clear.";
        let good = "Of the 1,024 cups, 95\\% cool \\cite[p.~3]{a,b} (Fig.~\\ref{f}). % check\n\\begin{equation}\nT = 3 \\label{e}\n\\end{equation}\nThis is clear.";
        assert_eq!(differences(before, good), Vec::<String>::new());
        let has = |after: &str, what: &str| assert!(differences(before, after).iter().any(|d| d.contains(what)), "{what}: {:?}", differences(before, after));
        has(&good.replace("95", "96"), "number 95 is missing");
        has(&good.replace("95", "96"), "number 96 was added");
        has(&good.replace("a,b", "a"), "citation");
        has(&good.replace("\\ref{f}", "\\ref{g}"), "reference \\ref{g} was added");
        has(&good.replace("T = 3", "T = 4"), "formula, table or listing");
        has(&good.replace(" % check", ""), "comment");
        has(&good.replace("is clear.", "is {clear."), "braces");
        has("Cups cool.", "keep all of its content");
        has(&good.replace("clear.", "clear\\footnote{In 2019.}."), "number 2019");
    }

    #[test]
    fn words_are_counted_without_commands_and_maths() {
        assert_eq!(prose_words("\\section{Two words} We \\emph{really} cool $a+b$ cups \\cite{x}."), 4);
        assert_eq!(prose_words("\\begin{tabular}{c} a & b \\end{tabular}"), 0);
    }

    #[test]
    fn odd_input_never_panics() {
        for s in ["\\", "$", "$$", "\\begin{equation}", "\\cite{", "é$é\\", "$\\é", "\\[", "%", "\\é", "{", "}", "\\section{", "\\end{document}\\begin{document}"] {
            let _ = (differences(s, "x"), prose_words(s), parts_of("f", s), offset_of("f", s, 3), rewritten(s, s));
        }
    }

    #[test]
    fn the_answer_is_taken_out_of_its_block() {
        assert_eq!(rewritten("Here:\n```latex\nNew text.\n```\n", "\nOld.\n\n").as_deref(), Some("\nNew text.\n\n"));
        assert_eq!(rewritten("New.", "Old.").as_deref(), Some("New."));
        assert_eq!(rewritten("```latex\nA\nB\n```", "x\r\ny").as_deref(), Some("A\r\nB"));
        assert_eq!(rewritten("```\n```", "x"), None);
    }
}
