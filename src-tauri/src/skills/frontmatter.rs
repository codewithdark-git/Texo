//! The YAML block at the top of a `SKILL.md`. Skills use a small part of
//! YAML: `key: value` lines, quoted values, `|` and `>` blocks, values that
//! run over several lines, and one level of nesting (`metadata:`). That part
//! is read here by hand; anything else is kept as plain text or skipped, and
//! never stops a skill from being read.

/// One top-level entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    Text(String),
    /// `metadata:` with indented `key: value` lines.
    Map(Vec<(String, String)>),
    List(Vec<String>),
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Frontmatter {
    entries: Vec<(String, Value)>,
}

impl Frontmatter {
    /// A value as text (a list is joined with ", ").
    pub fn text(&self, key: &str) -> Option<String> {
        let text = match self.entries.iter().find(|(k, _)| k == key).map(|(_, v)| v)? {
            Value::Text(t) => t.trim().to_string(),
            Value::List(items) => items.join(", "),
            Value::Map(_) => return None,
        };
        (!text.is_empty()).then_some(text)
    }

    /// A value inside `metadata:`.
    pub fn metadata(&self, key: &str) -> Option<String> {
        match self.entries.iter().find(|(k, _)| k == "metadata").map(|(_, v)| v)? {
            Value::Map(m) => m.iter().find(|(k, _)| k == key).map(|(_, v)| v.trim().to_string()).filter(|v| !v.is_empty()),
            _ => None,
        }
    }
}

/// Splits a `SKILL.md` into its frontmatter and the instructions after it.
/// `None` when it doesn't start with a closed `---` block.
pub fn split(text: &str) -> Option<(Frontmatter, &str)> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rest = text.strip_prefix("---")?;
    let (first, mut rest) = rest.split_once('\n')?;
    if !first.trim().is_empty() {
        return None;
    }
    let mut lines = Vec::new();
    loop {
        let (line, after) = rest.split_once('\n').unwrap_or((rest, ""));
        if matches!(line.trim_end(), "---" | "...") {
            return Some((parse(&lines), after.trim_start_matches(['\r', '\n'])));
        }
        if after.is_empty() {
            return None;
        }
        lines.push(line.trim_end_matches('\r'));
        rest = after;
    }
}

fn indent_of(line: &str) -> usize {
    line.len() - line.trim_start_matches([' ', '\t']).len()
}

fn is_blank(line: &str) -> bool {
    line.trim().is_empty()
}

/// `key: value` at the start of a line; the value is what follows the colon.
fn key_value(line: &str) -> Option<(String, &str)> {
    let (key, value) = match line.split_once(": ") {
        Some(kv) => kv,
        None => (line.trim_end().strip_suffix(':')?, ""),
    };
    let key = key.trim().trim_matches(['"', '\'']);
    (!key.is_empty() && !key.contains(char::is_whitespace)).then(|| (key.to_string(), value.trim()))
}

fn parse(lines: &[&str]) -> Frontmatter {
    let mut entries: Vec<(String, Value)> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        if is_blank(line) || line.trim_start().starts_with('#') || indent_of(line) > 0 {
            continue;
        }
        let Some((key, value)) = key_value(line) else { continue };
        // Everything indented under the key belongs to it.
        let start = i;
        while i < lines.len() && (is_blank(lines[i]) || indent_of(lines[i]) > 0 || (value.is_empty() && lines[i].starts_with("- "))) {
            i += 1;
        }
        let value = read_value(value, &lines[start..i]);
        // The first one wins, so a second `name:` further down can't change
        // what was read above it.
        if !entries.iter().any(|(k, _)| *k == key) {
            entries.push((key, value));
        }
    }
    Frontmatter { entries }
}

fn read_value(first: &str, under: &[&str]) -> Value {
    let block = first.split('#').next().unwrap_or_default().trim();
    if let Some(rest) = block.strip_prefix(['|', '>']) {
        if rest.chars().all(|c| matches!(c, '-' | '+') || c.is_ascii_digit()) {
            return Value::Text(block_text(under, block.starts_with('>')));
        }
    }
    let nested = first.is_empty() || first.starts_with('#');
    if nested {
        let items: Vec<&str> = under.iter().copied().filter(|l| !is_blank(l) && !l.trim_start().starts_with('#')).collect();
        if !items.is_empty() && items.iter().all(|l| l.trim_start().starts_with("- ")) {
            return Value::List(items.iter().map(|l| scalar(l.trim_start()[2..].trim())).collect());
        }
        let pairs: Vec<(String, String)> = items.iter().filter_map(|l| key_value(l.trim_start())).map(|(k, v)| (k, scalar(v))).collect();
        if !pairs.is_empty() && pairs.len() == items.len() {
            return Value::Map(pairs);
        }
    }
    if let Some(list) = first.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
        return Value::List(list.split(',').map(|v| scalar(v.trim())).filter(|v| !v.is_empty()).collect());
    }
    // A plain or quoted value may go on over the next lines.
    let mut text = if nested { String::new() } else { first.to_string() };
    for line in under.iter().map(|l| l.trim()).filter(|l| !l.is_empty()) {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(line);
    }
    Value::Text(scalar(&text))
}

/// `|` keeps line breaks; `>` joins lines, with a blank line as a break.
fn block_text(lines: &[&str], folded: bool) -> String {
    let indent = lines.iter().filter(|l| !is_blank(l)).map(|l| indent_of(l)).min().unwrap_or(0);
    let cut: Vec<&str> = lines.iter().map(|l| l.get(indent..).unwrap_or("").trim_end()).collect();
    if !folded {
        return cut.join("\n").trim_end().to_string();
    }
    let mut out = String::new();
    for line in cut {
        if line.is_empty() {
            out.push('\n');
        } else {
            if !out.is_empty() && !out.ends_with('\n') {
                out.push(' ');
            }
            out.push_str(line);
        }
    }
    out.trim_end().to_string()
}

/// A value on one line: quoted, or plain with a trailing `# comment` cut.
fn scalar(v: &str) -> String {
    let v = v.trim();
    if let Some(inner) = v.strip_prefix('\'') {
        // '' is a quote inside single quotes.
        let mut out = String::new();
        let mut chars = inner.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\'' {
                if chars.peek() != Some(&'\'') {
                    break;
                }
                chars.next();
            }
            out.push(c);
        }
        return out;
    }
    if let Some(inner) = v.strip_prefix('"') {
        let mut out = String::new();
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            match c {
                '"' => break,
                '\\' => match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('t') => out.push('\t'),
                    Some('u') => {
                        let hex: String = chars.by_ref().take(4).collect();
                        out.extend(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32));
                    }
                    Some(other) => out.push(other),
                    None => {}
                },
                c => out.push(c),
            }
        }
        return out;
    }
    v.split(" #").next().unwrap_or_default().trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fm(text: &str) -> Frontmatter {
        split(text).expect("a frontmatter block").0
    }

    #[test]
    fn reads_plain_quoted_and_unknown_keys() {
        let (f, body) = split(
            "---\nname: clear-abstract\ndescription: \"Writes: a \\\"good\\\" abstract\\u00e9\"\nlicense: 'It''s MIT' # yes\nx-own: 3\nallowed-tools: Read, Bash(git:*)\n# a comment\nodd line\n---\n\n# Title\nBody\n",
        )
        .unwrap();
        assert_eq!(f.text("name").as_deref(), Some("clear-abstract"));
        assert_eq!(f.text("description").as_deref(), Some("Writes: a \"good\" abstracté"));
        assert_eq!(f.text("license").as_deref(), Some("It's MIT"));
        assert_eq!(f.text("x-own").as_deref(), Some("3"));
        assert_eq!(f.text("allowed-tools").as_deref(), Some("Read, Bash(git:*)"));
        assert_eq!(f.text("nope"), None);
        assert_eq!(body, "# Title\nBody\n");
    }

    #[test]
    fn reads_folded_literal_and_wrapped_values() {
        let f = fm("---\ndescription: >-\n  One line\n  and the next.\n\n  New paragraph.\nnotes: |\n  a\n    b\n  c\nplain: starts here\n  and goes on # not here\nname: x\n---\n");
        assert_eq!(f.text("description").as_deref(), Some("One line and the next.\nNew paragraph."));
        assert_eq!(f.text("notes").as_deref(), Some("a\n  b\nc"));
        assert_eq!(f.text("plain").as_deref(), Some("starts here and goes on"));
        assert_eq!(f.text("name").as_deref(), Some("x"));
        let f = fm("---\ndescription: \"first\n  second: third\"\nname: y\n---\n");
        assert_eq!(f.text("description").as_deref(), Some("first second: third"));
        // A value on the line below its key.
        assert_eq!(fm("---\ndescription:\n  Some words here.\n---\n").text("description").as_deref(), Some("Some words here."));
    }

    #[test]
    fn reads_metadata_and_lists() {
        let f = fm("---\nmetadata:\n  author: Texo\n  version: \"1.0\"\nallowed-tools:\n  - Read\n  - 'Grep'\nflow: [a, \"b\"]\nflush:\n- one\n- two\nname: z\n---\n");
        assert_eq!(f.metadata("author").as_deref(), Some("Texo"));
        assert_eq!(f.metadata("version").as_deref(), Some("1.0"));
        assert_eq!(f.metadata("name"), None);
        assert_eq!(f.text("metadata"), None);
        assert_eq!(f.text("allowed-tools").as_deref(), Some("Read, Grep"));
        assert_eq!(f.text("flow").as_deref(), Some("a, b"));
        assert_eq!(f.text("flush").as_deref(), Some("one, two"));
        assert_eq!(f.text("name").as_deref(), Some("z"));
    }

    #[test]
    fn needs_a_closed_block_at_the_top_and_takes_the_first_of_two() {
        assert!(split("# Title\n---\nname: x\n---\n").is_none());
        assert!(split("---\nname: x\n").is_none());
        assert!(split("--- name: x\n---\n").is_none());
        assert!(split("").is_none());
        let (f, body) = split("\u{feff}---\r\nname: a\r\nname: b\r\ndescription: c\r\n---\r\nBody\r\n").unwrap();
        assert_eq!((f.text("name").as_deref(), f.text("description").as_deref()), (Some("a"), Some("c")));
        assert_eq!(body, "Body\r\n");
        assert_eq!(split("---\nname: x\n---").unwrap().1, "");
    }
}
