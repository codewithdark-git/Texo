//! Just enough LaTeX reading to check a draft: which parts are prose,
//! maths or neither, escaping, and whether braces and environments close.

use std::sync::OnceLock;

use regex::Regex;

/// Every byte of a source: is it maths, and is it something nobody reads as
/// text (comments, command names, keys, lengths, code)?
pub struct Mask {
    pub math: Vec<bool>,
    pub skip: Vec<bool>,
}

const MATH_ENVS: &[&str] = &["equation", "align", "alignat", "gather", "multline", "eqnarray", "math", "displaymath", "flalign"];
const CODE_ENVS: &[&str] = &["verbatim", "lstlisting", "minted", "tikzpicture", "comment", "filecontents"];

/// Commands whose arguments aren't text: how many `{…}` to pass over.
fn silent_args(name: &str) -> usize {
    if is_cite(name) || name.ends_with("ref") {
        return 1;
    }
    match name {
        "label" | "includegraphics" | "vspace" | "hspace" | "input" | "include" | "url" | "href" | "usepackage" | "fact" | "factnum" | "color" | "textcolor"
        | "bibliography" | "bibliographystyle" | "cmidrule" | "multicolumn" | "scalebox" | "pgfplotsset" | "hypersetup" | "linespread" | "documentclass" | "RequirePackage" => 1,
        "setlength" | "addtolength" | "setcounter" | "resizebox" | "rule" | "fontsize" | "multirow" | "raisebox" => 2,
        "definecolor" => 3,
        _ => 0,
    }
}

pub fn is_cite(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.contains("cite") && n != "citestyle"
}

/// The end of the group that opens at `i` (just after its closing sign).
pub fn group_end(s: &[u8], i: usize) -> Option<usize> {
    let (open, close) = match s.get(i)? {
        b'{' => (b'{', b'}'),
        b'[' => (b'[', b']'),
        _ => return None,
    };
    let mut depth = 0i32;
    let mut braces = 0i32;
    let mut k = i;
    while k < s.len() {
        match s[k] {
            b'\\' => k += 1,
            c if c == open && (open == b'{' || braces == 0) => depth += 1,
            c if c == close && (open == b'{' || braces == 0) => {
                depth -= 1;
                if depth == 0 {
                    return Some(k + 1);
                }
            }
            b'{' => braces += 1,
            b'}' => braces -= 1,
            _ => {}
        }
        k += 1;
    }
    None
}

fn spaces(s: &[u8], mut i: usize) -> usize {
    while s.get(i).is_some_and(|c| c.is_ascii_whitespace()) {
        i += 1;
    }
    i
}

pub fn mask(tex: &str) -> Mask {
    let s = tex.as_bytes();
    let mut m = Mask { math: vec![false; s.len()], skip: vec![false; s.len()] };
    let mut math = false;
    let mut i = 0;
    let set = |m: &mut Mask, a: usize, b: usize, math: bool, skip: bool| {
        for k in a..b.min(s.len()) {
            m.math[k] = math;
            m.skip[k] = skip;
        }
    };
    while i < s.len() {
        match s[i] {
            b'%' => {
                let end = tex[i..].find('\n').map(|e| i + e).unwrap_or(s.len());
                set(&mut m, i, end, math, true);
                i = end;
            }
            b'$' => {
                let n = if s.get(i + 1) == Some(&b'$') { 2 } else { 1 };
                math = !math;
                set(&mut m, i, i + n, math, true);
                i += n;
            }
            b'[' if tex[i..].starts_with("[TBD") => {
                let end = tex[i..].find(']').map(|e| i + e + 1).unwrap_or(s.len());
                set(&mut m, i, end, math, true);
                i = end;
            }
            b'\\' => {
                let start = i;
                let next = s.get(i + 1).copied().unwrap_or(b' ');
                if !next.is_ascii_alphabetic() {
                    // Not inside a character of more than one byte.
                    let len = tex[i + 1..].chars().next().map(char::len_utf8).unwrap_or(1);
                    i += 1 + len;
                    match next {
                        b'(' | b'[' => math = true,
                        b')' | b']' => math = false,
                        b'\\' => {
                            if s.get(i) == Some(&b'*') {
                                i += 1;
                            }
                            if s.get(i) == Some(&b'[') && !tex[i..].starts_with("[TBD") {
                                i = group_end(s, i).unwrap_or(i + 1);
                            }
                        }
                        _ => {}
                    }
                    set(&mut m, start, i, math, true);
                    continue;
                }
                i += 1;
                while s.get(i).is_some_and(u8::is_ascii_alphabetic) {
                    i += 1;
                }
                let name = &tex[start + 1..i];
                if s.get(i) == Some(&b'*') {
                    i += 1;
                }
                if name == "begin" || name == "end" {
                    let at = spaces(s, i);
                    let end = group_end(s, at).unwrap_or(i);
                    let env = tex.get(at + 1..end.saturating_sub(1)).unwrap_or("").trim_end_matches('*').to_string();
                    i = end;
                    if name == "begin" && CODE_ENVS.contains(&env.as_str()) {
                        let close = format!("\\end{{{}}}", tex[at + 1..end - 1].trim());
                        i = tex[i..].find(&close).map(|e| i + e + close.len()).unwrap_or(s.len());
                    } else if MATH_ENVS.contains(&env.as_str()) {
                        math = name == "begin";
                    } else if name == "begin" {
                        // Column layouts and placement aren't text.
                        let mut k = spaces(s, i);
                        while s.get(k) == Some(&b'[') && !tex[k..].starts_with("[TBD") {
                            i = group_end(s, k).unwrap_or(k + 1);
                            k = spaces(s, i);
                        }
                        let args = match env.as_str() {
                            "tabular" | "array" | "minipage" | "tabularx" | "longtable" | "thebibliography" => 1 + (env == "tabularx") as usize,
                            _ => 0,
                        };
                        for _ in 0..args {
                            let k = spaces(s, i);
                            if s.get(k) == Some(&b'{') {
                                i = group_end(s, k).unwrap_or(k + 1);
                            }
                        }
                    }
                    set(&mut m, start, i, math, true);
                    continue;
                }
                let mut left = silent_args(name);
                if left > 0 {
                    loop {
                        let k = spaces(s, i);
                        match s.get(k) {
                            Some(b'[') if !tex[k..].starts_with("[TBD") => i = group_end(s, k).unwrap_or(k + 1),
                            Some(b'{') if left > 0 => {
                                i = group_end(s, k).unwrap_or(k + 1);
                                left -= 1;
                            }
                            _ => break,
                        }
                        if left == 0 {
                            break;
                        }
                    }
                }
                set(&mut m, start, i, math, true);
            }
            _ => {
                m.math[i] = math;
                i += 1;
            }
        }
    }
    m
}

/// Plain text as LaTeX: the special characters and the signs units use.
pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\textbackslash{}"),
            '&' | '%' | '$' | '#' | '_' | '{' | '}' => {
                out.push('\\');
                out.push(c);
            }
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            '<' => out.push_str("$<$"),
            '>' => out.push_str("$>$"),
            '|' => out.push_str("$|$"),
            '"' => out.push_str("''"),
            '°' => out.push_str("$^\\circ$"),
            '±' => out.push_str("$\\pm$"),
            '×' => out.push_str("$\\times$"),
            '·' => out.push_str("$\\cdot$"),
            'µ' | 'μ' => out.push_str("$\\mu$"),
            'α' => out.push_str("$\\alpha$"),
            'β' => out.push_str("$\\beta$"),
            'γ' => out.push_str("$\\gamma$"),
            'λ' => out.push_str("$\\lambda$"),
            'σ' => out.push_str("$\\sigma$"),
            'Δ' | '∆' => out.push_str("$\\Delta$"),
            'Ω' => out.push_str("$\\Omega$"),
            '²' => out.push_str("$^2$"),
            '³' => out.push_str("$^3$"),
            '¹' => out.push_str("$^1$"),
            '⁻' => out.push_str("$^-$"),
            '\u{2212}' => out.push_str("$-$"),
            '\u{a0}' | '\u{202f}' => out.push('~'),
            '\n' | '\r' | '\t' => out.push(' '),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

fn env_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\\(begin|end)\s*\{([^}]*)\}").expect("valid regex"))
}

/// What is left open or closed too often, in plain words.
pub fn balance(tex: &str) -> Option<String> {
    let clean = crate::agents::kinds::cheat::strip_comments(tex);
    let s = clean.as_bytes();
    let (mut depth, mut line, mut i) = (0i32, 1, 0);
    while i < s.len() {
        match s[i] {
            b'\\' => i += 1,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth < 0 {
                    return Some(format!("line {line} has a closing brace too many"));
                }
            }
            _ => {}
        }
        if s.get(i) == Some(&b'\n') {
            line += 1;
        }
        i += 1;
    }
    if depth > 0 {
        return Some(format!("{depth} opening {} never closed", if depth == 1 { "brace is" } else { "braces are" }));
    }
    let mut open: Vec<&str> = Vec::new();
    for c in env_re().captures_iter(&clean) {
        let env = c.get(2).map(|m| m.as_str()).unwrap_or_default();
        if &c[1] == "begin" {
            open.push(env);
        } else if open.pop() != Some(env) {
            return Some(format!("\\end{{{env}}} doesn't match the environment that is open"));
        }
    }
    open.last().map(|e| format!("\\begin{{{e}}} is never closed"))
}

fn label_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\\label\s*\{([^}]*)\}").expect("valid regex"))
}

pub fn labels(tex: &str) -> Vec<String> {
    label_re().captures_iter(&crate::agents::kinds::cheat::strip_comments(tex)).map(|c| c[1].trim().to_string()).collect()
}

/// The first `env` environment in `tex`, whole.
pub fn environment<'a>(tex: &'a str, env: &str) -> Option<&'a str> {
    let (open, close) = (format!("\\begin{{{env}}}"), format!("\\end{{{env}}}"));
    let a = tex.find(&open)?;
    let b = tex[a..].find(&close)? + a + close.len();
    Some(&tex[a..b])
}

/// Words a reader sees (rough: for the report and the length target).
pub fn words(tex: &str) -> usize {
    let m = mask(tex);
    let text: String = tex.char_indices().map(|(i, c)| if m.skip[i] || m.math[i] || matches!(c, '{' | '}') { ' ' } else { c }).collect();
    text.split_whitespace().filter(|w| w.chars().any(char::is_alphabetic)).count()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn visible(tex: &str) -> String {
        let m = mask(tex);
        tex.char_indices().filter(|(i, _)| !m.skip[*i]).map(|(_, c)| c).collect()
    }

    #[test]
    fn only_text_and_maths_are_visible() {
        let v = visible("Up 5\\% in Fig.~\\ref{fig:12} % not 99\n\\includegraphics[width=0.8\\linewidth]{a7.png} and \\cite[p.~3]{k2020, b1999}. $x=4$ \\\\[2pt] end");
        for hidden in ["12", "99", "0.8", "a7", "2020", "1999", "2pt"] {
            assert!(!v.contains(hidden), "{hidden} in {v}");
        }
        assert!(v.contains("Up 5") && v.contains("x=4") && v.contains("end"));
        let v = visible("\\begin{tabular}{p{3cm}r}\n a & 7 \\\\\n\\end{tabular}\\begin{tikzpicture}[scale=2]\\draw (0,0) -- (3,3);\\end{tikzpicture} z");
        assert!(v.contains("7") && !v.contains("3") && v.ends_with(" z"), "{v}");
        assert!(!visible("a [TBD: run 40 cups] b").contains("40"));
        // Characters of more than one byte, also after a backslash.
        visible("é \\é 5 °C — \\");
    }

    #[test]
    fn maths_is_known() {
        let t = "a $b$ c \\(d\\) e \\begin{equation}f\\end{equation} g \\[h\\] i";
        let m = mask(t);
        for (c, yes) in [('a', false), ('b', true), ('c', false), ('e', false), ('h', true), ('i', false)] {
            let at = if c == 'e' { t.find(" e ").unwrap() + 1 } else if c == 'i' { t.len() - 1 } else if c == 'h' { t.find("h\\]").unwrap() } else { t.find(c).unwrap() };
            assert_eq!(m.math[at], yes, "{c}");
        }
    }

    #[test]
    fn escaping() {
        assert_eq!(escape("50% of A_1 & B #2 {x} $"), "50\\% of A\\_1 \\& B \\#2 \\{x\\} \\$");
        assert_eq!(escape("°C m²"), "$^\\circ$C m$^2$");
        assert_eq!(escape("a\\b~^"), "a\\textbackslash{}b\\textasciitilde{}\\textasciicircum{}");
    }

    #[test]
    fn unclosed_things_are_found() {
        assert_eq!(balance("{a} \\{ \\begin{x}b\\end{x} % }"), None);
        assert!(balance("\\textbf{a").unwrap().contains("never closed"));
        assert!(balance("a\n}").unwrap().contains("line 2"));
        assert!(balance("\\begin{a}\\end{b}").unwrap().contains("doesn't match"));
        assert!(balance("\\begin{a}").unwrap().contains("never closed"));
    }

    #[test]
    fn labels_environments_and_words() {
        assert_eq!(labels("\\label{a} % \\label{b}\n\\label{ c }"), ["a", "c"]);
        assert_eq!(environment("x \\begin{t}1\\end{t} y", "t"), Some("\\begin{t}1\\end{t}"));
        assert_eq!(words("\\section{Two words} and $x$ \\cite{a}"), 3);
    }
}
