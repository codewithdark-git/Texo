//! The checks between a writer's draft and the paper: `\fact{F12}` becomes
//! the exact value, any other number that looks like a result is caught, and
//! so are citation keys and references that don't exist.

use std::collections::{BTreeSet, HashSet};
use std::sync::OnceLock;

use regex::Regex;

use super::facts::{get, usable, Fact};
use super::latex::{escape, is_cite, mask};
use super::num::{parse_number, Style};

/// What a draft may refer to.
pub struct Known<'a> {
    pub facts: &'a [Fact],
    /// Numbers the user wrote (the idea, notes), also as settings. `true`:
    /// as a percentage.
    pub own: HashSet<(String, bool)>,
    pub cites: &'a BTreeSet<String>,
    pub labels: &'a BTreeSet<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum What {
    Number,
    Fact,
    Cite,
    Ref,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Problem {
    pub start: usize,
    pub end: usize,
    pub what: What,
    /// The number, id or key.
    pub text: String,
    /// The words around it.
    pub near: String,
    math: bool,
}

impl Problem {
    pub fn message(&self) -> String {
        match self.what {
            What::Number => format!("The number {} (in \"{}\") isn't a fact reference.", self.text, self.near),
            What::Fact => format!("There is no confirmed fact {} (in \"{}\").", self.text, self.near),
            What::Cite => format!("There is no reference with the key {}.", self.text),
            What::Ref => format!("There is no label {}.", self.text),
        }
    }
}

fn re(slot: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    slot.get_or_init(|| Regex::new(pattern).expect("valid regex"))
}

fn fact_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"\\(fact|factnum)\s*\{\s*([^{}]*?)\s*\}")
}

fn number_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^(?:\d+(?:[.,]\d+)*|\.\d+)(?:[eE][+-]?\d+)?(?:\s*(?:\\times|\\cdot|×)\s*10\s*\^\s*(?:\{\s*-?\d+\s*\}|\d))?")
}

/// What follows a number: spaces LaTeX knows, then a percent sign or a unit.
fn tail_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r"^(?:\s|~|\\[,;: ]|\$|\\(?:mathrm|text|textrm)\{|\{\})*(?P<u>\\%|percent(?:age points?)?\b|°\s?[CF]?|\^\s*\{?\\circ\}?\s*\$?\s*[CF]?\b|\\(?:degree|celsius)\b|\\times\b|×|times\b|-?fold\b|x\b|(?:ms|s|sec|seconds?|min|minutes?|h|hours?|days?|kg|g|mg|km|m|cm|mm|nm|Hz|kHz|MHz|GHz|J|kJ|W|kW|V|mV|K|Pa|kPa|bar|L|mL|ml|mol|dB|KB|MB|GB|points?|degrees?)\b)\}?",
    )
}

fn own_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?)(\s*(?:%|\\%|percent\b))?")
}

/// The numbers in the user's own words.
pub fn own_numbers(texts: &[&str]) -> HashSet<(String, bool)> {
    // The 12 in "cup12" is part of a name.
    let alone = |t: &str, at: usize| !t[..at].ends_with(|c: char| c.is_alphanumeric() || c == '_');
    texts.iter().flat_map(|t| own_re().captures_iter(t).filter(move |c| alone(t, c.get(0).map_or(0, |m| m.start())))).map(|c| (c[1].to_string(), c.get(2).is_some())).collect()
}

fn result_words() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r"(?i)improv|increas|decreas|reduc|gain|higher|lower|faster|slower|better|worse|outperform|accura|error|score|average|\bmean\b|achiev|reach|drop|rise|rose|fell|measured|observed",
    )
}

/// The part of the sentence before `at`, at most `n` characters back.
fn before(tex: &str, at: usize, n: usize) -> &str {
    let start = tex[..at].char_indices().rev().take(n).last().map(|(i, _)| i).unwrap_or(at);
    let s = &tex[start..at];
    s.rfind(". ").map(|i| &s[i + 2..]).unwrap_or(s)
}

fn around(tex: &str, a: usize, b: usize) -> String {
    let start = tex[..a].char_indices().rev().take(45).last().map(|(i, _)| i).unwrap_or(a);
    let end = tex[b..].char_indices().nth(35).map(|(i, _)| b + i).unwrap_or(tex.len());
    tex[start..end].split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Every result-like number that isn't a fact reference. Passed over:
/// numbers the user wrote, conditions that come with a fact ("minute = 10"),
/// years, "Section 3", small counts ("3 groups"), indices and lengths.
fn numbers(tex: &str, known: &Known, out: &mut Vec<Problem>) {
    let m = mask(tex);
    let s = tex.as_bytes();
    let conditions: HashSet<String> = own_numbers(&usable(known.facts).map(|f| f.label.as_str()).collect::<Vec<_>>()).into_iter().map(|x| x.0).collect();
    let mut i = 0;
    while i < s.len() {
        let starts = s[i].is_ascii_digit() || s[i] == b'.' && s.get(i + 1).is_some_and(u8::is_ascii_digit);
        if m.skip[i] || !starts {
            i += 1;
            continue;
        }
        let Some(hit) = number_re().find(&tex[i..]) else {
            i += 1;
            continue;
        };
        let (at, mut end) = (i, i + hit.end());
        i = end;
        // Part of a name (H2O, x_2, GPT-4, utf8) or of a word (3D).
        let prev = tex[..at].chars().next_back();
        let name = match prev {
            Some(c) if c.is_alphabetic() || matches!(c, '_' | '^' | '@' | '#' | '/' | ':') => true,
            Some('{') => tex[..at - 1].trim_end().ends_with(['_', '^']),
            Some('-') => tex[..at - 1].chars().next_back().is_some_and(char::is_alphabetic) && !m.math[at],
            _ => false,
        };
        if name {
            continue;
        }
        let tail = tail_re().captures(&tex[end..]);
        let unit = tail.as_ref().map(|c| c["u"].to_string()).unwrap_or_default();
        if tex[end..].starts_with(|c: char| c.is_alphabetic()) && unit.is_empty() {
            continue;
        }
        let percent = unit == "\\%" || unit.starts_with("percent");
        let text = hit.as_str();
        let lead = before(tex, at, 90);
        let last_word = lead.trim_end_matches(['~', ' ', '\u{a0}', '(', '$', '\n']).rsplit([' ', '~', '\n']).next().unwrap_or_default().trim_matches(['(', '.', ',']).to_lowercase();
        if known.own.contains(&(text.to_string(), percent)) || !percent && conditions.contains(text) {
            continue;
        }
        if matches!(last_word.as_str(), "section" | "sections" | "sec" | "figure" | "fig" | "table" | "tab" | "equation" | "eq" | "chapter" | "appendix" | "step" | "algorithm" | "line" | "phase" | "stage" | "part" | "type" | "version") && unit.is_empty() {
            continue;
        }
        let whole = text.parse::<u64>().ok();
        let fine = match whole {
            Some(n) if unit.is_empty() => {
                let sized = matches!(last_word.as_str(), "by" | "about" | "approximately" | "only" | "to" | "=" | "\\approx" | "\\sim" | "than" | "of");
                let result = sized && result_words().is_match(lead);
                let year = (1900..=2099).contains(&n) && text.len() == 4;
                (n <= 10 || year) && !result
            }
            _ => false,
        };
        if fine {
            continue;
        }
        if let Some(c) = &tail {
            end += c.get(0).map(|x| x.end()).unwrap_or(0);
            // Never take half of a maths group along.
            if tex[at..end].matches('$').count() % 2 == 1 || tex[at..end].matches('{').count() != tex[at..end].matches('}').count() {
                end = at + hit.end();
            }
        }
        let start = if prev == Some('-') || prev == Some('+') { at - 1 } else { at };
        let shown = tex[start..end].trim().to_string();
        i = i.max(end);
        out.push(Problem { start, end, what: What::Number, near: around(tex, start, end), text: shown, math: m.math[at] });
    }
}

fn command_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"\\([A-Za-z]+)\*?((?:\s*\[[^\]]*\]){0,2})\s*\{([^{}]*)\}")
}

/// Everything in `tex` that doesn't hold up, in order.
pub fn problems(tex: &str, known: &Known) -> Vec<Problem> {
    let mut out = Vec::new();
    let m = mask(tex);
    let comment = |at: usize| tex[tex[..at].rfind('\n').map(|i| i + 1).unwrap_or(0)..at].replace("\\%", "").contains('%');
    for c in fact_re().captures_iter(tex) {
        let all = c.get(0).expect("whole match");
        let ok = get(known.facts, &c[2]).is_some_and(|f| f.used);
        if !ok && !comment(all.start()) {
            out.push(Problem { start: all.start(), end: all.end(), what: What::Fact, text: c[2].to_string(), near: around(tex, all.start(), all.end()), math: m.math[all.start()] });
        }
    }
    for c in command_re().captures_iter(tex) {
        let all = c.get(0).expect("whole match");
        let (name, keys) = (&c[1], &c[3]);
        let (what, have) = if is_cite(name) {
            (What::Cite, known.cites)
        } else if name.ends_with("ref") && name != "href" {
            (What::Ref, known.labels)
        } else {
            continue;
        };
        if comment(all.start()) {
            continue;
        }
        for k in keys.split(',').map(str::trim).filter(|k| !have.contains(*k)) {
            out.push(Problem { start: all.start(), end: all.end(), what, text: k.to_string(), near: around(tex, all.start(), all.end()), math: m.math[all.start()] });
        }
    }
    numbers(tex, known, &mut out);
    out.sort_by_key(|p| (p.start, p.end));
    out
}

/// Takes out what `problems` found: a visible `[TBD: …]` in its place, or
/// the citation without the unknown keys. Returns what was taken out.
pub fn replace(tex: &str, problems: &[Problem]) -> String {
    let mut out = tex.to_string();
    let mut done: Option<usize> = None;
    for p in problems.iter().rev() {
        // Several unknown keys in one command: one replacement.
        if done == Some(p.start) {
            continue;
        }
        done = Some(p.start);
        let tbd = |what: &str| if p.math { format!("\\mbox{{[TBD: {what}]}}") } else { format!("{{[TBD: {what}]}}") };
        let new = match p.what {
            What::Number | What::Fact => tbd("result"),
            What::Ref => tbd("reference"),
            What::Cite => {
                let bad: Vec<&str> = problems.iter().filter(|q| q.start == p.start && q.what == What::Cite).map(|q| q.text.as_str()).collect();
                let cmd = &tex[p.start..p.end];
                let at = cmd.rfind('{').unwrap_or(0);
                let keep: Vec<&str> = cmd[at + 1..cmd.len() - 1].split(',').map(str::trim).filter(|k| !k.is_empty() && !bad.contains(k)).collect();
                if keep.is_empty() {
                    tbd("citation")
                } else {
                    format!("{}{{{}}}", &cmd[..at], keep.join(", "))
                }
            }
        };
        out.replace_range(p.start..p.end, &new);
    }
    out
}

// ------------------------------------------------------------ the facts --

fn math_number(v: &str) -> String {
    let one = |v: &str| {
        let v = v.trim().replace('\u{2212}', "-");
        match v.to_ascii_lowercase().split_once('e') {
            Some((m, e)) => format!("{m}\\times 10^{{{}}}", e.trim_start_matches('+').trim_start_matches('0')),
            None => v,
        }
    };
    match v.split_once('\u{b1}') {
        Some((a, b)) => format!("{} \\pm {}", one(a), one(b)),
        None => one(v),
    }
}

/// A value as LaTeX, in maths or in text.
pub fn value_tex(value: &str, math: bool) -> String {
    if parse_number(value, Style::default()).is_none() {
        let t = escape(value);
        return if math { format!("\\mbox{{{t}}}") } else { t };
    }
    let m = math_number(value);
    let plain = m.chars().all(|c| c.is_ascii_digit() || c == '.');
    if math || plain {
        m
    } else {
        format!("${m}$")
    }
}

/// A unit as LaTeX, with the space that belongs before it.
pub fn unit_tex(unit: &str, math: bool) -> String {
    let u = unit.trim();
    match u {
        "" => String::new(),
        "%" => "\\%".into(),
        _ if math => format!("\\,\\mbox{{{}}}", escape(u)),
        _ if u.chars().filter(|c| c.is_alphabetic()).count() > 4 => format!(" {}", escape(u)),
        _ => format!("\\,{}", escape(u)),
    }
}

/// Puts the exact value for every fact reference. Returns the text and the
/// ids it used. A unit the writer typed after the reference again is dropped.
pub fn expand(tex: &str, facts: &[Fact]) -> (String, BTreeSet<String>) {
    let m = mask(tex);
    let mut out = String::with_capacity(tex.len());
    let mut used = BTreeSet::new();
    let mut at = 0;
    for c in fact_re().captures_iter(tex) {
        let all = c.get(0).expect("whole match");
        if all.start() < at {
            continue;
        }
        let Some(f) = get(facts, &c[2]).filter(|f| f.used) else { continue };
        let math = m.math[all.start()];
        out.push_str(&tex[at..all.start()]);
        out.push_str(&value_tex(&f.value, math));
        at = all.end();
        if &c[1] == "fact" && !f.unit.is_empty() {
            out.push_str(&unit_tex(&f.unit, math));
            at += repeated_unit(&tex[at..], &f.unit);
        }
        used.insert(f.id.clone());
    }
    out.push_str(&tex[at..]);
    (out, used)
}

/// How much of `rest` says the unit once more.
fn repeated_unit(rest: &str, unit: &str) -> usize {
    let t = rest.trim_start_matches([' ', '~']);
    let t = t.strip_prefix("\\,").unwrap_or(t).trim_start_matches(' ');
    let tex = unit_tex(unit, false);
    let forms: Vec<&str> = match unit {
        "%" => vec!["\\%", "percent"],
        u => vec![u, tex.trim_start_matches("\\,").trim_start()],
    };
    for f in forms {
        if let Some(after) = t.strip_prefix(f) {
            if !after.starts_with(|c: char| c.is_alphanumeric()) {
                return rest.len() - after.len();
            }
        }
    }
    0
}

fn claim_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r"(?i)\b(?:doubl(?:e|es|ed)|tripl(?:e|es|ed)|halv(?:e|es|ed)|twice|thrice|(?:two|three|four|five|ten)-?fold|orders? of magnitude|statistically significant(?:ly)?|state[- ]of[- ]the[- ]art)\b",
    )
}

/// Claims in words that a number should back; listed for the user, not
/// changed.
pub fn claims(tex: &str) -> Vec<String> {
    let m = mask(tex);
    claim_re().find_iter(tex).filter(|c| !m.skip[c.start()]).map(|c| around(tex, c.start(), c.end())).collect()
}

#[cfg(test)]
#[path = "check_tests.rs"]
mod tests;
