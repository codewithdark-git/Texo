//! The facts sheet: every number the paper may use as a result, with where
//! it comes from. Values are read from the files by this code, worked out
//! from them by [`super::calc`], or found by a model in free text and then
//! checked here to stand in that very line.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::calc::{self, Op};
use super::data::{Source, Table};
use super::num::{parse_number, Dec, Style};
use crate::agents::types::one_line;

/// The sheet's limit: more than this nobody checks.
pub const MAX_FACTS: usize = 800;
/// Tables with more numbers than this give calculations, not every cell.
pub const MAX_CELLS: usize = 240;
/// The name of the user's own description as a source.
pub const IDEA: &str = "your description";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum From {
    Cell { file: String, line: u32, column: String },
    /// Found in free text; the line has the value in it.
    Text { file: String, line: u32, quote: String },
    Calc { op: Op, inputs: Vec<Input>, formula: String },
    /// Typed in by the user.
    User,
}

/// What a calculation used.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Input {
    /// Lines of a column, as ranges (`[2, 61]`).
    Cells { file: String, column: String, lines: Vec<[u32; 2]> },
    Fact { id: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fact {
    /// `F12`
    pub id: String,
    pub label: String,
    /// As it goes into the paper.
    pub value: String,
    /// As the file writes it, when that differs (`3,14`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written: Option<String>,
    #[serde(default)]
    pub unit: String,
    pub source: From,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// Ticked: the paper may use it.
    #[serde(rename = "use")]
    pub used: bool,
    /// The user typed this value ("entered by you").
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub edited: bool,
    /// The value before the user changed it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was: Option<String>,
}

impl Fact {
    pub fn new(id: String, label: String, value: String, unit: String, source: From) -> Fact {
        Fact { id, label: one_line(&label, 160), value, written: None, unit, source, note: String::new(), used: true, edited: false, was: None }
    }

    pub fn dec(&self) -> Option<Dec> {
        parse_number(&self.value, Style::default()).map(|n| n.dec)
    }

    pub fn source_text(&self) -> String {
        let from = match &self.source {
            From::Cell { file, line, column } => format!("{file}, line {line}, column {column}"),
            From::Text { file, line, .. } => format!("{file}, line {line}"),
            From::Calc { formula, .. } => formula.clone(),
            From::User => return "entered by you".into(),
        };
        match &self.was {
            Some(w) if self.edited => format!("entered by you (it was {w}: {from})"),
            _ => from,
        }
    }

    pub fn with_unit(&self) -> String {
        match self.unit.as_str() {
            "" => self.value.clone(),
            "%" => format!("{}%", self.value),
            u => format!("{} {u}", self.value),
        }
    }

    /// One line for a model.
    pub fn line(&self) -> String {
        let note = if self.note.is_empty() { String::new() } else { format!(" | note: {}", one_line(&self.note, 200)) };
        format!("{} | {} | {} | {}{note}", self.id, self.label, self.with_unit(), one_line(&self.source_text(), 160))
    }
}

/// The next free id.
pub fn next_id(facts: &[Fact]) -> String {
    let n = facts.iter().filter_map(|f| f.id.strip_prefix('F')?.parse::<u32>().ok()).max().unwrap_or(0);
    format!("F{}", n + 1)
}

/// The ticked facts a paper may use.
pub fn usable(facts: &[Fact]) -> impl Iterator<Item = &Fact> {
    facts.iter().filter(|f| f.used)
}

pub fn get<'a>(facts: &'a [Fact], id: &str) -> Option<&'a Fact> {
    facts.iter().find(|f| f.id.eq_ignore_ascii_case(id.trim()))
}

// ---------------------------------------------------------- from files --

/// Columns that only number the rows.
pub(super) fn bookkeeping(name: &str) -> bool {
    matches!(name.trim().to_lowercase().as_str(), "id" | "index" | "idx" | "#" | "no" | "nr" | "row" | "seed" | "fold" | "run" | "trial" | "repeat" | "replicate")
}

/// The columns that say what a row is about: the text columns (with the
/// number column that tells equal ones apart: time, dose, trial), else the
/// first number column when its values are all different.
pub(super) fn key_columns(t: &Table) -> Vec<usize> {
    let texts: Vec<usize> = (0..t.columns.len()).filter(|&c| !t.columns[c].numeric && t.rows.iter().any(|r| !r.cells[c].raw.is_empty())).take(3).collect();
    if !texts.is_empty() {
        let mut keys = texts;
        let different = |keys: &[usize]| {
            let mut seen = std::collections::HashSet::new();
            t.rows.iter().all(|r| seen.insert(keys.iter().map(|&k| r.cells[k].raw.trim()).collect::<Vec<_>>()))
        };
        if !different(&keys) {
            let numeric: Vec<usize> = (0..t.columns.len()).filter(|&c| t.columns[c].numeric).collect();
            let more = numeric.iter().copied().find(|&c| {
                // A condition comes back for every group; a result doesn't.
                let values: std::collections::HashSet<&str> = t.rows.iter().map(|r| r.cells[c].raw.trim()).collect();
                let last = numeric.iter().all(|&o| o == c || bookkeeping(&t.columns[o].name));
                (bookkeeping(&t.columns[c].name) || !last && values.len() * 2 <= t.rows.len()) && different(&[keys.as_slice(), &[c]].concat())
            });
            keys.extend(more);
        }
        return keys;
    }
    let mut seen = std::collections::HashSet::new();
    let first = (0..t.columns.len()).find(|&c| t.columns[c].numeric && !bookkeeping(&t.columns[c].name));
    match first {
        Some(c) if t.columns.len() > 1 && t.rows.len() > 1 && t.rows.iter().all(|r| !r.cells[c].raw.is_empty() && seen.insert(r.cells[c].raw.as_str())) => vec![c],
        _ => Vec::new(),
    }
}

fn row_name(t: &Table, keys: &[usize], r: usize) -> String {
    let row = &t.rows[r];
    if keys.is_empty() {
        return format!("line {}", row.line);
    }
    let parts: Vec<String> = keys
        .iter()
        .filter(|&&c| !row.cells[c].raw.trim().is_empty())
        .map(|&c| {
            let col = &t.columns[c];
            if col.numeric {
                format!("{} = {}{}", col.name, row.cells[c].raw, if col.unit.is_empty() { String::new() } else { format!(" {}", col.unit) })
            } else {
                row.cells[c].raw.split_whitespace().collect::<Vec<_>>().join(" ")
            }
        })
        .collect();
    parts.join(", ")
}

/// One cell as a fact.
pub fn cell_fact(t: &Table, r: usize, c: usize, id: String) -> Option<Fact> {
    let n = t.rows.get(r)?.cells.get(c)?.num.as_ref()?;
    let keys: Vec<usize> = key_columns(t).into_iter().filter(|&k| k != c).collect();
    let col = &t.columns[c];
    let unit = if n.percent { "%".to_string() } else { col.unit.clone() };
    let mut f = Fact::new(
        id,
        format!("{}: {}", col.name, row_name(t, &keys, r)),
        n.text.clone(),
        unit,
        From::Cell { file: t.file.clone(), line: t.rows[r].line, column: col.name.clone() },
    );
    let raw = t.rows[r].cells[c].raw.trim();
    if raw.trim_end_matches('%').trim() != n.text {
        f.written = Some(raw.to_string());
    }
    Some(f)
}

/// The sheet from everything the files say, and what the user should know.
pub fn extract(sources: &[Source]) -> (Vec<Fact>, Vec<String>) {
    let mut facts: Vec<Fact> = Vec::new();
    let mut notes = Vec::new();
    let mut full = false;
    for s in sources {
        match s {
            Source::Table(t) => {
                notes.extend(t.notes.iter().cloned());
                let keys = key_columns(t);
                let cols: Vec<usize> = (0..t.columns.len()).filter(|c| t.columns[*c].numeric && !keys.contains(c) && !bookkeeping(&t.columns[*c].name)).collect();
                if cols.len() * t.rows.len() <= MAX_CELLS {
                    for r in 0..t.rows.len() {
                        for &c in &cols {
                            let id = next(&facts);
                            facts.extend(cell_fact(t, r, c, id));
                        }
                    }
                } else if !cols.is_empty() {
                    notes.push(format!(
                        "{} has {} numbers. The sheet lists averages, spread and extremes instead of every value; charts still use all of them.",
                        t.file,
                        cols.len() * t.rows.len()
                    ));
                }
                for f in calc::of_table(t, &keys, &cols) {
                    let id = next(&facts);
                    facts.push(Fact { id, ..f });
                }
            }
            Source::Values { file, values } => {
                for v in values {
                    let Some(n) = parse_number(&v.raw, Style::default()) else { continue };
                    let id = next(&facts);
                    let source = From::Cell { file: file.clone(), line: v.line, column: v.path.clone() };
                    facts.push(Fact::new(id, v.path.clone(), n.text, if n.percent { "%".into() } else { String::new() }, source));
                    if facts.len() > MAX_FACTS {
                        break;
                    }
                }
            }
            Source::Text { .. } => {}
        }
        if facts.len() > MAX_FACTS {
            facts.truncate(MAX_FACTS);
            full = true;
            break;
        }
    }
    if full {
        notes.push(format!("Texo lists at most {MAX_FACTS} facts. Use fewer or smaller files to see the rest."));
    }
    (facts, notes)
}

fn next(facts: &[Fact]) -> String {
    // Ids are handed out in order here, so the count is enough.
    format!("F{}", facts.len() + 1)
}

// ----------------------------------------------------------- from text --

/// Where `value` stands as a whole number in `line` (not inside a longer
/// one: 0.93 isn't in 0.931, and 5 isn't in -5 or 1.5).
pub fn stands_in(line: &str, value: &str) -> bool {
    let v = value.trim();
    if v.is_empty() || !v.chars().any(|c| c.is_ascii_digit()) {
        return false;
    }
    line.match_indices(v).any(|(at, _)| {
        let (before, after) = (&line[..at], &line[at + v.len()..]);
        let mut b = before.chars().rev();
        let left = match b.next() {
            None => true,
            Some(c) if c.is_ascii_digit() => false,
            Some('.' | ',') => !b.next().is_some_and(|d| d.is_ascii_digit()),
            // A minus that belongs to the number; "5-10" is a range.
            Some('-' | '\u{2212}') if !v.starts_with(['-', '\u{2212}']) => b.next().is_some_and(char::is_alphanumeric),
            Some(c) => !c.is_alphabetic() || !v.starts_with(|c: char| c.is_ascii_digit()) || c == 'x',
        };
        let mut a = after.chars();
        let right = match a.next() {
            None => true,
            Some(c) if c.is_ascii_digit() => false,
            Some('.' | ',') => !a.next().is_some_and(|d| d.is_ascii_digit()),
            Some('e' | 'E') => !a.next().is_some_and(|d| d.is_ascii_digit() || d == '-' || d == '+'),
            Some(_) => true,
        };
        left && right
    })
}

/// A number a model picked out of free text, accepted only when it stands
/// in the line it names. `Err` says what to do instead.
pub fn from_text(texts: &HashMap<String, String>, id: String, label: &str, value: &str, unit: &str, file: &str, line: u32) -> Result<Fact, String> {
    let file = file.trim().trim_start_matches("./");
    let Some(text) = texts.get(file) else {
        let mut names: Vec<&str> = texts.keys().map(String::as_str).collect();
        names.sort_unstable();
        return Err(format!("There is no text file called {file}. The files are: {}.", names.join(", ")));
    };
    if label.trim().is_empty() {
        return Err("Give the fact a label that says what was measured.".into());
    }
    let value = value.trim();
    let bare = value.trim_end_matches('%').trim();
    let Some(n) = parse_number(value, Style::default()).or_else(|| parse_number(bare, Style { decimal_comma: true })) else {
        return Err(format!("\"{value}\" isn't a number. Put only the number in value and the unit in unit."));
    };
    let lines: Vec<&str> = text.lines().collect();
    let found = (line as usize).checked_sub(1).and_then(|i| lines.get(i)).filter(|l| stands_in(l, bare));
    let Some(quote) = found else {
        let at: Vec<String> = lines.iter().enumerate().filter(|(_, l)| stands_in(l, bare)).take(5).map(|(i, _)| (i + 1).to_string()).collect();
        return Err(if at.is_empty() {
            format!("{bare} isn't in {file}. Only numbers that stand in the file can become facts; copy them exactly as written.")
        } else {
            format!("{bare} isn't in line {line} of {file}. It is in line {}. Check which one you mean.", at.join(", "))
        });
    };
    let unit = if unit.trim().is_empty() && n.percent { "%" } else { unit.trim() };
    let mut f = Fact::new(id, label.trim().into(), n.text.clone(), unit.into(), From::Text { file: file.into(), line, quote: one_line(quote, 240) });
    if n.text != bare {
        f.written = Some(value.into());
    }
    if !unit.is_empty() && !quote.contains(unit) {
        f.note = format!("The unit ({unit}) isn't in that line. Check it.");
    }
    Ok(f)
}

// ------------------------------------------------------- the user's say --

/// One row the user changed in the sheet; missing fields stay as they were.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Edit {
    pub id: String,
    #[serde(rename = "use")]
    pub used: Option<bool>,
    pub label: Option<String>,
    pub value: Option<String>,
    pub unit: Option<String>,
    pub note: Option<String>,
}

/// Puts the user's edits on the sheet. A changed value is marked, and the
/// calculations that used it are done again with it.
pub fn apply_edits(facts: &mut Vec<Fact>, edits: &[Edit], added: &[Edit], tables: &[Table]) {
    let mut changed = false;
    for e in edits {
        let Some(f) = facts.iter_mut().find(|f| f.id == e.id) else { continue };
        if let Some(u) = e.used {
            f.used = u;
        }
        let text = |s: &Option<String>| s.as_ref().map(|s| one_line(s.trim(), 300));
        if let Some(l) = text(&e.label).filter(|l| !l.is_empty()) {
            f.label = l;
        }
        if let Some(u) = text(&e.unit) {
            f.unit = u;
        }
        if let Some(n) = text(&e.note) {
            f.note = n;
        }
        if let Some(v) = text(&e.value).filter(|v| !v.is_empty() && *v != f.value) {
            f.was.get_or_insert(f.value.clone());
            f.value = v;
            f.written = None;
            f.edited = true;
            changed = true;
        }
    }
    for a in added {
        let (Some(label), Some(value)) = (&a.label, &a.value) else { continue };
        if label.trim().is_empty() || value.trim().is_empty() || facts.len() >= MAX_FACTS + 100 {
            continue;
        }
        let mut f = Fact::new(next_id(facts), label.trim().into(), one_line(value.trim(), 300), a.unit.clone().unwrap_or_default().trim().into(), From::User);
        f.note = a.note.clone().unwrap_or_default();
        f.edited = true;
        facts.push(f);
    }
    if changed {
        calc::redo(facts, tables);
    }
}

/// Facts whose file says something else now than when the user confirmed
/// them (checked when a run continues).
pub fn stale(facts: &[Fact], sources: &[Source]) -> Vec<String> {
    usable(facts)
        .filter(|f| !f.edited)
        .filter_map(|f| {
            let From::Cell { file, line, column } = &f.source else { return None };
            let now = sources.iter().find_map(|s| match s {
                Source::Table(t) if &t.file == file => {
                    let c = t.columns.iter().position(|x| &x.name == column)?;
                    t.rows.iter().find(|r| r.line == *line)?.cells[c].num.as_ref().map(|n| n.text.clone())
                }
                Source::Values { file: v, values } if v == file => values.iter().find(|v| &v.path == column).and_then(|v| parse_number(&v.raw, Style::default())).map(|n| n.text),
                _ => None,
            });
            match now {
                Some(n) if n == f.value => None,
                Some(n) => Some(format!("{} ({}) was {} when you confirmed it; {file} now says {n}.", f.id, f.label, f.value)),
                None => Some(format!("{} ({}) can't be found in {file} any more.", f.id, f.label)),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::data::read_text;
    use super::*;

    const CUPS: &str = "cup,lid,Temp (°C),time (min)\nceramic,yes,71.5,10\nceramic,no,64.25,10\nsteel,yes,78.0,10\n";

    #[test]
    fn every_cell_becomes_a_fact_with_its_place() {
        let (facts, notes) = extract(&[read_text("cups.csv", CUPS).unwrap()]);
        assert!(notes.is_empty());
        let f = &facts[0];
        assert_eq!((f.id.as_str(), f.value.as_str(), f.unit.as_str()), ("F1", "71.5", "°C"));
        assert_eq!(f.label, "Temp: ceramic, yes");
        assert_eq!(f.source, From::Cell { file: "cups.csv".into(), line: 2, column: "Temp".into() });
        assert_eq!(f.line(), "F1 | Temp: ceramic, yes | 71.5 °C | cups.csv, line 2, column Temp");
        // Ids are unique and in order.
        assert!(facts.iter().enumerate().all(|(i, f)| f.id == format!("F{}", i + 1)));
        // Cooling over time: the time names the row.
        let (facts, _) = extract(&[read_text("t.csv", "minute,temp\n0,81,\n5,70,\n").unwrap()]);
        assert_eq!(facts[0].label, "temp: minute = 0");
        // So does it next to a name that comes back, and it is no result then.
        let (facts, _) = extract(&[read_text("t.csv", "cup,minute,temp\nsteel,0,81\nsteel,10,71\nglass,0,80\nglass,10,58\n").unwrap()]);
        assert_eq!(facts[1].label, "temp: steel, minute = 10");
        assert!(facts.iter().all(|f| !f.label.starts_with("minute")));
        // A decimal comma is kept as written next to the value.
        let (facts, _) = extract(&[read_text("d.csv", "a;b\nx;81,5\n").unwrap()]);
        assert_eq!((facts[0].value.as_str(), facts[0].written.as_deref()), ("81.5", Some("81,5")));
    }

    #[test]
    fn big_tables_give_calculations_only() {
        let mut csv = String::from("minute,temp\n");
        (0..1000).for_each(|i| csv.push_str(&format!("{i},{}.5\n", 90 - i / 20)));
        let (facts, notes) = extract(&[read_text("big.csv", &csv).unwrap()]);
        assert!(facts.len() < 10 && facts.iter().all(|f| matches!(f.source, From::Calc { .. })), "{}", facts.len());
        assert!(notes[0].contains("1000 numbers"));
    }

    #[test]
    fn numbers_must_stand_whole_in_the_line() {
        for (line, v, yes) in [
            ("loss 0.93 after", "0.93", true),
            ("loss 0.931", "0.93", false),
            ("loss 10.93", "0.93", false),
            ("it was 0.93.", "0.93", true),
            ("delta -5 here", "5", false),
            ("delta -5 here", "-5", true),
            ("from 5-10 min", "10", true),
            ("1,234 cups", "1,234", true),
            ("1,234 cups", "234", false),
            ("3e5 units", "3", false),
            ("cup12", "12", false),
            ("T=81.5C", "81.5", true),
            ("no number", "", false),
        ] {
            assert_eq!(stands_in(line, v), yes, "{v} in {line}");
        }
    }

    #[test]
    fn text_facts_are_checked_against_the_line() {
        let texts = HashMap::from([("log.txt".to_string(), "start\nfinal temperature 41.2 °C after 30 min\nroom 21.0\n".to_string())]);
        let f = from_text(&texts, "F9".into(), "Final temperature", "41.2", "°C", "log.txt", 2).unwrap();
        assert!(f.note.is_empty());
        assert!(matches!(f.source, From::Text { line: 2, .. }));
        let e = from_text(&texts, "F9".into(), "Final", "43.0", "°C", "log.txt", 2).unwrap_err();
        assert!(e.contains("isn't in log.txt"), "{e}");
        let e = from_text(&texts, "F9".into(), "Room", "21.0", "", "log.txt", 1).unwrap_err();
        assert!(e.contains("It is in line 3"), "{e}");
        assert!(from_text(&texts, "F9".into(), "x", "warm", "", "log.txt", 1).unwrap_err().contains("isn't a number"));
        assert!(from_text(&texts, "F9".into(), "x", "1", "", "other.txt", 1).unwrap_err().contains("log.txt"));
        assert!(from_text(&texts, "F9".into(), "Room", "21.0", "K", "log.txt", 3).unwrap().note.contains("unit"));
    }

    #[test]
    fn the_users_edits_are_marked_and_calculations_follow() {
        let src = read_text("t.csv", "minute,temp\n0,80\n5,70\n10,60\n").unwrap();
        let (mut facts, _) = extract(std::slice::from_ref(&src));
        let Source::Table(t) = src else { panic!() };
        let mean = facts.iter().find(|f| f.label.starts_with("Mean")).unwrap().clone();
        assert_eq!(mean.value, "70.0");
        let edits = [
            Edit { id: "F1".into(), value: Some("83".into()), note: Some("read again".into()), ..Default::default() },
            Edit { id: "F2".into(), used: Some(false), label: Some("".into()), ..Default::default() },
            Edit { id: "F77".into(), ..Default::default() },
        ];
        let added = [Edit { label: Some("Room".into()), value: Some("21".into()), unit: Some("°C".into()), ..Default::default() }, Edit::default()];
        apply_edits(&mut facts, &edits, &added, &[t]);
        assert!(facts[0].edited && facts[0].source_text().starts_with("entered by you (it was 80"));
        assert!(!facts[1].used && facts[1].label == "temp: minute = 5");
        assert_eq!(get(&facts, &mean.id).unwrap().value, "71.0", "worked out again");
        assert_eq!(facts.last().unwrap().source, From::User);
        assert_eq!(usable(&facts).filter(|f| f.id == "F2").count(), 0);
    }

    #[test]
    fn a_changed_file_is_noticed() {
        let (facts, _) = extract(&[read_text("t.csv", "minute,temp\n0,80\n5,70\n").unwrap()]);
        let same = read_text("t.csv", "minute,temp\n0,80\n5,70\n").unwrap();
        assert!(stale(&facts, &[same]).is_empty());
        let new = read_text("t.csv", "minute,temp\n0,80\n5,71\n").unwrap();
        let s = stale(&facts, &[new]);
        assert_eq!(s.len(), 1);
        assert!(s[0].contains("now says 71"));
    }

    #[test]
    fn facts_survive_saving() {
        let (facts, _) = extract(&[read_text("cups.csv", CUPS).unwrap()]);
        let v = serde_json::to_value(&facts).unwrap();
        assert_eq!(v[0]["use"], true);
        assert_eq!(v[0]["source"]["type"], "cell");
        assert_eq!(serde_json::from_value::<Vec<Fact>>(v).unwrap(), facts);
    }
}
