//! Reads result files into tables. Every cell keeps the line it came from,
//! so a number in the paper can always be traced to its file.

use std::path::Path;

use super::num::{is_missing, parse_number, Number, Style};
use crate::agents::overlay::{clean_path, Overlay};

/// Larger files are refused (nothing is read halfway).
pub const MAX_FILE: u64 = 20_000_000;
/// Rows read from one table.
pub const MAX_ROWS: usize = 50_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Cell {
    /// As written in the file.
    pub raw: String,
    pub num: Option<Number>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    /// The 1-based line in the file where the row starts.
    pub line: u32,
    pub cells: Vec<Cell>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Column {
    pub name: String,
    /// From the header, "Temperature (°C)", or the cells ("%").
    pub unit: String,
    /// Every value that isn't missing is a number.
    pub numeric: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Table {
    /// Project path of the file.
    pub file: String,
    pub columns: Vec<Column>,
    pub rows: Vec<Row>,
    /// What the user should know about how it was read.
    pub notes: Vec<String>,
}

impl Table {
    /// A column by name, ignoring case, spaces and the unit.
    pub fn column(&self, name: &str) -> Option<usize> {
        let loose = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
        let want = name.trim();
        self.columns.iter().position(|c| c.name == want).or_else(|| {
            let w = loose(want);
            let (short, _) = split_unit(want);
            let short = loose(&short);
            (!w.is_empty()).then(|| self.columns.iter().position(|c| { let l = loose(&c.name); l == w || l == short }))?
        })
    }

    /// The column that names the rows: the first text column whose values
    /// are all different.
    pub fn label_column(&self) -> Option<usize> {
        (0..self.columns.len()).find(|&c| {
            !self.columns[c].numeric && {
                let mut seen = std::collections::HashSet::new();
                self.rows.iter().all(|r| !is_missing(&r.cells[c].raw) && seen.insert(r.cells[c].raw.trim()))
            }
        })
    }

    /// One paragraph for a model: columns, rows and a few values.
    pub fn describe(&self) -> String {
        let mut s = format!("{}: {} rows. Columns: ", self.file, self.rows.len());
        let cols: Vec<String> = self
            .columns
            .iter()
            .enumerate()
            .map(|(c, col)| {
                let mut values: Vec<&str> = Vec::new();
                for r in &self.rows {
                    let v = r.cells[c].raw.trim();
                    if !v.is_empty() && !values.contains(&v) {
                        values.push(v);
                    }
                    if values.len() == 4 {
                        break;
                    }
                }
                let unit = if col.unit.is_empty() { String::new() } else { format!(" [{}]", col.unit) };
                format!("\"{}\"{unit} ({}; e.g. {})", col.name, if col.numeric { "numbers" } else { "text" }, crate::agents::types::one_line(&values.join(", "), 80))
            })
            .collect();
        s.push_str(&cols.join("; "));
        s
    }
}

/// A number in a JSON file that isn't a table.
#[derive(Debug, Clone, PartialEq)]
pub struct KeyValue {
    /// `runs[2].accuracy`
    pub path: String,
    pub raw: String,
    pub line: u32,
}

/// One material file, read.
#[derive(Debug, Clone, PartialEq)]
pub enum Source {
    Table(Table),
    /// Single numbers with a name (a JSON file of settings and scores).
    Values { file: String, values: Vec<KeyValue> },
    /// Free text: notes, logs.
    Text { file: String, text: String },
}

/// Decodes a file: UTF-8 (with or without a mark), UTF-16 with a mark
/// (what Excel calls Unicode text), else Western European.
pub fn decode(bytes: &[u8]) -> String {
    let wide = |b: &[u8], le: bool| {
        let units: Vec<u16> = b.chunks_exact(2).map(|p| if le { u16::from_le_bytes([p[0], p[1]]) } else { u16::from_be_bytes([p[0], p[1]]) }).collect();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        [0xFF, 0xFE, rest @ ..] => wide(rest, true),
        [0xFE, 0xFF, rest @ ..] => wide(rest, false),
        _ => match std::str::from_utf8(bytes) {
            Ok(s) => s.to_string(),
            Err(_) => bytes.iter().map(|&b| b as char).collect(),
        },
    }
}

fn ext(file: &str) -> String {
    file.rsplit('/').next().and_then(|n| n.rsplit_once('.')).map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

/// Reads one project file. The editor's unsaved version counts.
pub fn read_file(root: &Path, overlay: &Overlay, rel: &str) -> Result<Source, String> {
    let file = clean_path(root, rel).map_err(|e| e.to_string())?;
    if matches!(ext(&file).as_str(), "xlsx" | "xls" | "ods" | "numbers") {
        return Err(format!("{file} is a spreadsheet. Save it as CSV and add that file."));
    }
    let path = root.join(&file);
    let text = match overlay.peek(&file) {
        Ok(Some(t)) => t.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(t),
        _ => {
            let meta = std::fs::metadata(&path).map_err(|_| format!("{file} isn't in the project any more."))?;
            if meta.len() > MAX_FILE {
                return Err(format!("{file} is too large ({} MB; the limit is {} MB).", meta.len() / 1_000_000, MAX_FILE / 1_000_000));
            }
            let bytes = std::fs::read(&path).map_err(|_| format!("{file} couldn't be read."))?;
            let wide = bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]);
            if !wide && bytes.iter().take(8000).any(|&b| b == 0) {
                return Err(format!("{file} isn't a text file, so its numbers can't be read."));
            }
            decode(&bytes)
        }
    };
    if text.trim().is_empty() {
        return Err(format!("{file} is empty."));
    }
    read_text(&file, &text)
}

/// Reads `text` as the kind of file its name says; free text when it has no
/// table in it.
pub fn read_text(file: &str, text: &str) -> Result<Source, String> {
    let plain = || Source::Text { file: file.to_string(), text: text.to_string() };
    match ext(file).as_str() {
        "csv" | "tsv" | "tab" | "dat" => Ok(read_table(file, text).map(Source::Table).unwrap_or_else(plain)),
        "json" => super::json::read(file, text).map_err(|e| format!("{file} isn't valid JSON: {e}.")),
        "jsonl" | "ndjson" => super::json::read_lines(file, text).map_err(|e| format!("{file} isn't valid JSON lines: {e}.")),
        _ => Ok(plain()),
    }
}

// ------------------------------------------------------------- records --

struct Record {
    line: u32,
    fields: Vec<String>,
}

/// Splits into records with CSV quoting: `"a, b"`, doubled quotes, line
/// breaks inside quotes; LF, CRLF and CR line ends. `cap` stops early.
fn records(text: &str, sep: char, cap: usize) -> Vec<Record> {
    let mut out = Vec::new();
    let (mut line, mut start) = (1u32, 1u32);
    let mut fields: Vec<String> = Vec::new();
    let mut cur = String::new();
    let (mut quoted, mut was_quoted) = (false, false);
    let mut it = text.chars().peekable();
    let push = |fields: &mut Vec<String>, cur: &mut String, start: u32, out: &mut Vec<Record>| {
        fields.push(std::mem::take(cur));
        let f = std::mem::take(fields);
        let comment = f[0].trim_start().starts_with('#') || f[0].trim_start().starts_with("%%");
        if f.iter().any(|x| !x.trim().is_empty()) && !comment {
            out.push(Record { line: start, fields: f });
        }
    };
    while let Some(c) = it.next() {
        if quoted {
            match c {
                '"' if it.peek() == Some(&'"') => {
                    it.next();
                    cur.push('"');
                }
                '"' => quoted = false,
                _ => {
                    if c == '\n' {
                        line += 1;
                    }
                    cur.push(c);
                }
            }
            continue;
        }
        match c {
            '"' if cur.trim().is_empty() && !was_quoted => {
                cur.clear();
                quoted = true;
                was_quoted = true;
            }
            '\r' | '\n' => {
                if c == '\r' && it.peek() == Some(&'\n') {
                    it.next();
                }
                push(&mut fields, &mut cur, start, &mut out);
                was_quoted = false;
                line += 1;
                start = line;
                if out.len() >= cap {
                    return out;
                }
            }
            _ if c == sep => {
                fields.push(std::mem::take(&mut cur));
                was_quoted = false;
            }
            _ => cur.push(c),
        }
    }
    if !cur.is_empty() || !fields.is_empty() {
        push(&mut fields, &mut cur, start, &mut out);
    }
    out
}

/// Whitespace-separated columns (`.dat` files).
fn space_records(text: &str) -> Vec<Record> {
    text.lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty() && !l.trim_start().starts_with(['#', '%']))
        .take(MAX_ROWS + 1)
        .map(|(i, l)| Record { line: i as u32 + 1, fields: l.split_whitespace().map(str::to_string).collect() })
        .collect()
}

/// The separator that splits the first lines most evenly into the most
/// columns.
fn separator(text: &str) -> Option<char> {
    let mut best: Option<(usize, usize, char)> = None;
    for sep in ['\t', ';', ',', '|'] {
        let recs = records(text, sep, 40);
        let Some(first) = recs.first() else { continue };
        let width = recs.get(1).unwrap_or(first).fields.len();
        if width < 2 {
            continue;
        }
        let same = recs.iter().filter(|r| r.fields.len() == width).count() * 100 / recs.len();
        // Ties go to the one named first: a semicolon file with decimal
        // commas also splits evenly at its commas.
        if best.is_none_or(|(s, _, _)| same > s) {
            best = Some((same, width, sep));
        }
    }
    best.filter(|(same, _, _)| *same >= 60).map(|(_, _, c)| c)
}

/// `Temperature (°C)` → ("Temperature", "°C").
pub fn split_unit(header: &str) -> (String, String) {
    let h = header.trim();
    for (open, close) in [('(', ')'), ('[', ']')] {
        if let Some(rest) = h.strip_suffix(close) {
            if let Some(i) = rest.rfind(open) {
                let (name, unit) = (rest[..i].trim(), rest[i + open.len_utf8()..].trim());
                if !name.is_empty() && !unit.is_empty() && unit.chars().count() <= 12 {
                    return (name.to_string(), unit.to_string());
                }
            }
        }
    }
    (h.to_string(), String::new())
}

/// Reads a delimited table. `None` when the text isn't one.
pub fn read_table(file: &str, text: &str) -> Option<Table> {
    let sep = separator(text);
    let recs = match sep {
        Some(s) => records(text, s, MAX_ROWS + 1),
        None => {
            let r = space_records(text);
            let single = r.iter().all(|r| r.fields.len() == 1);
            let even = r.len() > 1 && r[1..].iter().all(|x| x.fields.len() == r[1].fields.len());
            if single && r.len() > 1 {
                r
            } else if even && matches!(ext(file).as_str(), "dat" | "tsv" | "tab") {
                r
            } else {
                return None;
            }
        }
    };
    let width = recs.iter().map(|r| r.fields.len()).max()?;
    let mut notes = Vec::new();

    // A decimal comma: only where commas don't separate the columns.
    let body = || recs.iter().skip(1).flat_map(|r| r.fields.iter()).map(|f| f.trim().trim_end_matches('%').trim());
    let mut style = Style::default();
    if sep != Some(',') {
        let one_comma = |s: &str| s.matches(',').count() == 1 && !s.contains('.') && s.replace(',', ".").parse::<f64>().is_ok();
        let commas = body().filter(|s| one_comma(s)).count();
        let points = body().filter(|s| s.matches('.').count() == 1 && !s.contains(',') && s.parse::<f64>().is_ok()).count();
        style.decimal_comma = commas > 0 && commas >= points;
        if style.decimal_comma {
            let thousand = |s: &str| s.split_once(',').is_some_and(|(a, b)| b.len() == 3 && a.trim_start_matches('-').len() <= 3 && !a.trim_start_matches('-').starts_with('0'));
            if body().filter(|s| one_comma(s)).all(thousand) {
                notes.push(format!("{file}: Texo read 1,234 as 1.234 (a decimal comma). If the comma separates thousands, correct those values."));
            }
        }
    }

    let is_num = |s: &str| parse_number(s, style).is_some();
    let first = &recs[0];
    // Years as column names: "cup,2023,2024" over values that aren't years.
    let year = |s: &str| s.trim().len() == 4 && s.trim().parse::<u32>().is_ok_and(|y| (1800..2200).contains(&y));
    let years = first.fields.iter().any(|f| !is_num(f) && !is_missing(f))
        && first.fields.iter().enumerate().all(|(c, f)| !is_num(f) || year(f) && !recs[1..].iter().all(|r| r.fields.get(c).is_none_or(|v| year(v))));
    let header = recs.len() > 1 && years || !first.fields.iter().any(|f| is_num(f)) && recs.len() > 1
        || recs.len() > 1
            && (0..first.fields.len()).any(|c| {
                let h = &first.fields[c];
                !is_num(h) && !is_missing(h) && recs[1..].iter().take(20).all(|r| r.fields.get(c).is_none_or(|f| is_num(f) || is_missing(f)))
            });
    let mut columns: Vec<Column> = (0..width)
        .map(|c| {
            let h = if header { first.fields.get(c).map(|h| h.split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default() } else { String::new() };
            let (name, unit) = split_unit(&h);
            Column { name: if name.is_empty() { format!("Column {}", c + 1) } else { name }, unit, numeric: false }
        })
        .collect();
    for c in 1..columns.len() {
        if columns[..c].iter().any(|o| o.name == columns[c].name) {
            columns[c].name = format!("{} ({})", columns[c].name, c + 1);
        }
    }
    let mut short = 0;
    let rows: Vec<Row> = recs
        .iter()
        .skip(header as usize)
        .take(MAX_ROWS)
        .map(|r| {
            if r.fields.len() != width {
                short += 1;
            }
            let cells = (0..width)
                .map(|c| {
                    let raw = r.fields.get(c).map(|f| f.trim().to_string()).unwrap_or_default();
                    Cell { num: parse_number(&raw, style), raw }
                })
                .collect();
            Row { line: r.line, cells }
        })
        .collect();
    if rows.is_empty() {
        return None;
    }
    if recs.len() > MAX_ROWS {
        notes.push(format!("{file} has more than {MAX_ROWS} rows. Texo read the first {MAX_ROWS}."));
    }
    if short > 0 {
        notes.push(format!("{file}: {short} {} a different number of columns.", if short == 1 { "row has" } else { "rows have" }));
    }
    let mut t = Table { file: file.to_string(), columns, rows, notes };
    finish_columns(&mut t);
    Some(t)
}

/// Marks the number columns and takes "%" from their cells.
pub(super) fn finish_columns(t: &mut Table) {
    for c in 0..t.columns.len() {
        let (mut nums, mut texts, mut percent) = (0, 0, 0);
        for r in &t.rows {
            match &r.cells[c].num {
                Some(n) => {
                    nums += 1;
                    percent += n.percent as usize;
                }
                None if is_missing(&r.cells[c].raw) => {}
                None => texts += 1,
            }
        }
        t.columns[c].numeric = nums > 0 && texts == 0;
        if t.columns[c].numeric && percent == nums && t.columns[c].unit.is_empty() {
            t.columns[c].unit = "%".into();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(file: &str, text: &str) -> Table {
        match read_text(file, text).unwrap() {
            Source::Table(t) => t,
            other => panic!("{other:?}"),
        }
    }
    fn names(t: &Table) -> Vec<&str> {
        t.columns.iter().map(|c| c.name.as_str()).collect()
    }
    fn val(t: &Table, r: usize, c: usize) -> &str {
        t.rows[r].cells[c].num.as_ref().map(|n| n.text.as_str()).unwrap_or("-")
    }

    #[test]
    fn quoted_csv_keeps_lines_and_commas() {
        let t = table("cups.csv", "cup,\"note, short\",Temperature (°C)\r\n\"A, large\",\"said \"\"hot\"\"\nand full\",81.5\r\nB,,\"1,080.25\"\r\n");
        assert_eq!(names(&t), ["cup", "note, short", "Temperature"]);
        assert_eq!(t.columns[2].unit, "°C");
        assert_eq!(t.rows[0].cells[0].raw, "A, large");
        assert_eq!(t.rows[0].cells[1].raw, "said \"hot\"\nand full");
        assert_eq!((t.rows[0].line, t.rows[1].line), (2, 4));
        assert_eq!(val(&t, 1, 2), "1080.25");
        assert!(t.columns[2].numeric && !t.columns[0].numeric);
        assert_eq!(t.label_column(), Some(0));
    }

    #[test]
    fn semicolons_with_a_decimal_comma() {
        let t = table("de.csv", "Minute;Temp [°C];Anteil\n0;81,5;12,5 %\n5;70,25;9 %\n10;n/a;\n");
        assert_eq!(names(&t), ["Minute", "Temp", "Anteil"]);
        assert_eq!((val(&t, 0, 1), val(&t, 1, 1), val(&t, 2, 1)), ("81.5", "70.25", "-"));
        assert_eq!(t.rows[0].cells[1].raw, "81,5");
        assert_eq!(t.columns[2].unit, "%");
        assert!(t.columns.iter().all(|c| c.numeric));
        assert!(t.notes.is_empty(), "{:?}", t.notes);
        // Only three digits after every comma: it could be thousands.
        let t = table("de.csv", "a;b\nx;1,234\ny;2,500\n");
        assert_eq!(val(&t, 0, 1), "1.234");
        assert_eq!(t.notes.len(), 1);
    }

    #[test]
    fn marks_line_ends_missing_values_and_exponents() {
        let bytes = b"\xEF\xBB\xBFtime,rate\r\n0,1.2e-3\r\n1,NaN\r\n2,3E+2\r\n";
        let t = table("r.csv", &decode(bytes));
        assert_eq!(names(&t), ["time", "rate"], "no mark in the first name");
        assert_eq!((val(&t, 0, 1), val(&t, 1, 1), val(&t, 2, 1)), ("1.2e-3", "-", "3E+2"));
        assert!(t.columns[1].numeric);
        // UTF-16 from a spreadsheet program, and Latin-1.
        let wide: Vec<u8> = [0xFF, 0xFE].into_iter().chain("a\tb\n1\t2\n".encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
        assert_eq!(names(&table("w.tsv", &decode(&wide))), ["a", "b"]);
        assert_eq!(decode(b"\xB0C"), "°C");
        // Old Mac line ends.
        assert_eq!(table("m.csv", "a,b\r1,2\r3,4").rows.len(), 2);
    }

    #[test]
    fn files_without_a_header_comments_and_spaces() {
        let t = table("x.csv", "# measured in the kitchen\n0,81.5\n5,70.2\n");
        assert_eq!(names(&t), ["Column 1", "Column 2"]);
        assert_eq!(t.rows[0].line, 2);
        let t = table("x.dat", "# t T\nt  T\n0  81.5\n5  70.2\n");
        assert_eq!(names(&t), ["t", "T"]);
        assert_eq!(t.rows[1].line, 4);
        // A header with a year in it is still a header.
        let t = table("y.csv", "cup,2023,2024\nA,1.5,1.7\nB,1.6,1.9\n");
        assert_eq!(names(&t), ["cup", "2023", "2024"]);
        // Same name twice, and an uneven row.
        let t = table("z.csv", "a,a\n1,2\n3\n");
        assert_eq!(names(&t), ["a", "a (2)"]);
        assert_eq!(t.notes.len(), 1);
    }

    #[test]
    fn text_stays_text() {
        assert!(matches!(read_text("run.log", "step 1, loss 0.5\nstep 2, loss 0.4\n").unwrap(), Source::Text { .. }));
        assert!(matches!(read_text("notes.csv", "Just a sentence.").unwrap(), Source::Text { .. }));
    }

    #[test]
    fn finds_columns_loosely() {
        let t = table("c.csv", "Cup type,Temp (°C)\nA,1\n");
        assert_eq!(t.column("temp"), Some(1));
        assert_eq!(t.column("Temp (°C)"), Some(1));
        assert_eq!(t.column("cup_type"), Some(0));
        assert_eq!(t.column(""), None);
        assert!(t.describe().contains("\"Temp\" [°C] (numbers; e.g. 1)"));
    }

    #[test]
    fn reads_from_the_project_and_refuses_what_it_cant() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.csv"), "x,y\n1,2\n").unwrap();
        std::fs::write(d.path().join("b.bin"), b"PK\0\0").unwrap();
        std::fs::write(d.path().join("e.csv"), "  \n").unwrap();
        let o = Overlay::new(d.path(), vec![("a.csv".to_string(), "x,y\n1,3\n".to_string())]);
        match read_file(d.path(), &o, "a.csv").unwrap() {
            Source::Table(t) => assert_eq!(t.rows[0].cells[1].raw, "3", "the unsaved version"),
            o => panic!("{o:?}"),
        }
        for (f, says) in [("b.bin", "isn't a text file"), ("e.csv", "empty"), ("no.csv", "isn't in the project"), ("t.xlsx", "Save it as CSV"), ("../x.csv", "")] {
            let e = read_file(d.path(), &o, f).unwrap_err();
            assert!(e.contains(says), "{f}: {e}");
        }
    }
}
