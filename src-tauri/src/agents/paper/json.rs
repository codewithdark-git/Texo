//! A small JSON reader that keeps each number as written (`0.930`, not
//! 0.93) and the line it stands on. serde_json gives up both.

use super::data::{finish_columns, split_unit, Cell, Column, KeyValue, Row, Source, Table, MAX_ROWS};
use super::num::{parse_number, Style};

#[derive(Debug, Clone, PartialEq)]
enum J {
    Null,
    Bool(bool),
    Num(String),
    Str(String),
    List(Vec<(u32, J)>),
    Map(Vec<(String, u32, J)>),
}

struct Reader<'a> {
    s: &'a [u8],
    i: usize,
    line: u32,
    depth: u32,
}

type Res<T> = Result<T, String>;

impl Reader<'_> {
    fn fail<T>(&self, what: &str) -> Res<T> {
        Err(format!("{what} on line {}", self.line))
    }

    fn space(&mut self) {
        while let Some(c) = self.s.get(self.i) {
            match c {
                b'\n' => self.line += 1,
                b' ' | b'\t' | b'\r' => {}
                _ => break,
            }
            self.i += 1;
        }
    }

    fn eat(&mut self, c: u8) -> bool {
        self.space();
        let hit = self.s.get(self.i) == Some(&c);
        self.i += hit as usize;
        hit
    }

    fn string(&mut self) -> Res<String> {
        let start = self.i;
        self.i += 1;
        loop {
            match self.s.get(self.i) {
                None | Some(b'\n') => return self.fail("a text isn't closed"),
                Some(b'\\') => self.i += 2,
                Some(b'"') => break,
                Some(_) => self.i += 1,
            }
        }
        self.i += 1;
        let raw = std::str::from_utf8(&self.s[start..self.i.min(self.s.len())]).unwrap_or("\"\"");
        serde_json::from_str(raw).or_else(|_| self.fail("a text can't be read"))
    }

    fn value(&mut self) -> Res<(u32, J)> {
        self.space();
        let line = self.line;
        let Some(&c) = self.s.get(self.i) else { return self.fail("it ends too early") };
        self.depth += 1;
        if self.depth > 60 {
            return self.fail("it is nested too deeply");
        }
        let v = match c {
            b'{' => {
                self.i += 1;
                let mut m = Vec::new();
                if !self.eat(b'}') {
                    loop {
                        self.space();
                        if self.s.get(self.i) != Some(&b'"') {
                            return self.fail("a name is missing");
                        }
                        let k = self.string()?;
                        if !self.eat(b':') {
                            return self.fail("a colon is missing");
                        }
                        let (l, v) = self.value()?;
                        m.push((k, l, v));
                        if self.eat(b'}') {
                            break;
                        }
                        if !self.eat(b',') {
                            return self.fail("a comma is missing");
                        }
                    }
                }
                J::Map(m)
            }
            b'[' => {
                self.i += 1;
                let mut a = Vec::new();
                if !self.eat(b']') {
                    loop {
                        a.push(self.value()?);
                        if self.eat(b']') {
                            break;
                        }
                        if !self.eat(b',') {
                            return self.fail("a comma is missing");
                        }
                    }
                }
                J::List(a)
            }
            b'"' => J::Str(self.string()?),
            _ => {
                let start = self.i;
                while self.s.get(self.i).is_some_and(|c| c.is_ascii_alphanumeric() || b"+-.".contains(c)) {
                    self.i += 1;
                }
                let w = std::str::from_utf8(&self.s[start..self.i]).unwrap_or_default();
                match w {
                    "true" => J::Bool(true),
                    "false" => J::Bool(false),
                    // Python's json module writes these.
                    "null" | "NaN" | "Infinity" | "-Infinity" => J::Null,
                    _ if w.parse::<f64>().is_ok() => J::Num(w.to_string()),
                    _ => return self.fail("something can't be read"),
                }
            }
        };
        self.depth -= 1;
        Ok((line, v))
    }
}

fn parse(text: &str, first_line: u32) -> Res<(u32, J)> {
    let mut r = Reader { s: text.as_bytes(), i: 0, line: first_line, depth: 0 };
    let v = r.value()?;
    r.space();
    if r.i < text.len() {
        return r.fail("there is something after the end");
    }
    Ok(v)
}

fn scalar(v: &J) -> Option<String> {
    match v {
        J::Null => Some(String::new()),
        J::Bool(b) => Some(b.to_string()),
        J::Num(n) => Some(n.clone()),
        J::Str(s) => Some(s.clone()),
        _ => None,
    }
}

/// The flat cells of one object, inner objects as `inner.name`.
fn flat(prefix: &str, m: &[(String, u32, J)], out: &mut Vec<(String, u32, String)>) -> bool {
    m.iter().all(|(k, l, v)| {
        let name = if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") };
        match v {
            J::Map(inner) => flat(&name, inner, out),
            _ => scalar(v).map(|s| out.push((name, *l, s))).is_some(),
        }
    })
}

fn build(file: &str, rows: Vec<(u32, Vec<(String, u32, String)>)>) -> Option<Table> {
    let mut names: Vec<String> = Vec::new();
    for (_, r) in &rows {
        for (k, _, _) in r {
            if !names.contains(k) {
                names.push(k.clone());
            }
        }
    }
    if names.is_empty() || names.len() > 200 {
        return None;
    }
    let mut notes = Vec::new();
    if rows.len() > MAX_ROWS {
        notes.push(format!("{file} has more than {MAX_ROWS} rows. Texo read the first {MAX_ROWS}."));
    }
    let mut t = Table {
        file: file.into(),
        rows: rows
            .iter()
            .take(MAX_ROWS)
            .map(|(line, r)| Row {
                line: *line,
                cells: names
                    .iter()
                    .map(|n| {
                        let raw = r.iter().find(|(k, _, _)| k == n).map(|(_, _, v)| v.clone()).unwrap_or_default();
                        Cell { num: parse_number(&raw, Style::default()), raw }
                    })
                    .collect(),
            })
            .collect(),
        columns: names
            .iter()
            .map(|n| {
                let (name, unit) = split_unit(n);
                Column { name, unit, numeric: false }
            })
            .collect(),
        notes,
    };
    finish_columns(&mut t);
    Some(t)
}

/// A list of objects, one row each.
fn objects(file: &str, list: &[(u32, J)]) -> Option<Table> {
    let mut rows = Vec::new();
    for (line, v) in list {
        let J::Map(m) = v else { return None };
        let mut cells = Vec::new();
        if !flat("", m, &mut cells) {
            return None;
        }
        rows.push((*line, cells));
    }
    (!rows.is_empty()).then(|| build(file, rows))?
}

/// An object of equally long lists: one column each.
fn columns(file: &str, m: &[(String, u32, J)]) -> Option<Table> {
    let mut cols: Vec<(&str, Vec<(u32, String)>)> = Vec::new();
    for (k, _, v) in m {
        let J::List(a) = v else { return None };
        cols.push((k, a.iter().map(|(l, x)| scalar(x).map(|s| (*l, s))).collect::<Option<_>>()?));
    }
    let n = cols.first()?.1.len();
    if n == 0 || cols.iter().any(|c| c.1.len() != n) {
        return None;
    }
    let rows = (0..n).map(|r| (cols[0].1[r].0, cols.iter().map(|(k, c)| (k.to_string(), c[r].0, c[r].1.clone())).collect())).collect();
    build(file, rows)
}

fn values(prefix: &str, line: u32, v: &J, out: &mut Vec<KeyValue>) {
    match v {
        J::Num(n) => out.push(KeyValue { path: if prefix.is_empty() { "value".into() } else { prefix.into() }, raw: n.clone(), line }),
        // Scores saved as text ("93.1 %").
        J::Str(s) if parse_number(s, Style::default()).is_some() => out.push(KeyValue { path: prefix.into(), raw: s.trim().into(), line }),
        J::Map(m) => m.iter().for_each(|(k, l, v)| values(&if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") }, *l, v, out)),
        J::List(a) => a.iter().enumerate().for_each(|(i, (l, v))| values(&format!("{prefix}[{i}]"), *l, v, out)),
        _ => {}
    }
}

pub fn read(file: &str, text: &str) -> Res<Source> {
    let (line, v) = parse(text, 1)?;
    let t = match &v {
        J::List(a) => objects(file, a),
        // {"A": {...}, "B": {...}}: one row per name.
        J::Map(m) if m.len() > 1 && m.iter().all(|(_, _, v)| matches!(v, J::Map(_))) => {
            let rows: Vec<(u32, J)> = m
                .iter()
                .map(|(k, l, v)| {
                    let J::Map(inner) = v else { unreachable!() };
                    let mut row = vec![("name".to_string(), *l, J::Str(k.clone()))];
                    row.extend(inner.iter().cloned());
                    (*l, J::Map(row))
                })
                .collect();
            objects(file, &rows)
        }
        // {"results": [...]} with nothing else in it.
        J::Map(m) => columns(file, m).or_else(|| match m.as_slice() {
            [(_, _, J::List(a))] => objects(file, a),
            _ => None,
        }),
        _ => None,
    };
    if let Some(t) = t {
        return Ok(Source::Table(t));
    }
    let mut out = Vec::new();
    values("", line, &v, &mut out);
    if out.is_empty() {
        return Ok(Source::Text { file: file.into(), text: text.into() });
    }
    Ok(Source::Values { file: file.into(), values: out })
}

/// One JSON object per line.
pub fn read_lines(file: &str, text: &str) -> Res<Source> {
    let mut list = Vec::new();
    for (i, l) in text.lines().enumerate().filter(|(_, l)| !l.trim().is_empty()) {
        list.push(parse(l, i as u32 + 1)?);
    }
    Ok(match objects(file, &list) {
        Some(t) => Source::Table(t),
        None => Source::Text { file: file.into(), text: text.into() },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_of_objects_is_a_table() {
        let Source::Table(t) = read("r.json", "[\n {\"cup\": \"A\", \"temp (°C)\": 81.50, \"extra\": {\"lid\": 1}},\n {\"cup\": \"B\", \"temp (°C)\": null}\n]").unwrap() else { panic!() };
        assert_eq!(t.columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["cup", "temp", "extra.lid"]);
        assert_eq!(t.columns[1].unit, "°C");
        assert_eq!(t.rows[0].line, 2);
        assert_eq!(t.rows[0].cells[1].num.as_ref().unwrap().text, "81.50", "as written");
        assert!(t.rows[1].cells[1].num.is_none() && t.columns[1].numeric);
    }

    #[test]
    fn lists_side_by_side_named_objects_and_json_lines() {
        let Source::Table(t) = read("r.json", "{\"t\": [0, 5],\n\"T\": [81.5,\n70.2]}").unwrap() else { panic!() };
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.rows[1].cells[1].raw, "70.2");
        let Source::Table(t) = read("r.json", "{\"A\": {\"k\": 0.1},\n\"B\": {\"k\": 0.2}}").unwrap() else { panic!() };
        assert_eq!(t.rows[1].cells[0].raw, "B");
        assert_eq!(t.label_column(), Some(0));
        let Source::Table(t) = read_lines("r.jsonl", "{\"a\": 1}\n\n{\"a\": 2}\n").unwrap() else { panic!() };
        assert_eq!(t.rows[1].line, 3);
    }

    #[test]
    fn mixed_json_gives_named_values_with_lines() {
        let Source::Values { values, .. } = read("r.json", "{\n \"name\": \"run\",\n \"best\": {\"rate\": 0.930},\n \"list\": [1, 2, \"x\"]\n}").unwrap() else { panic!() };
        assert_eq!(values[0], KeyValue { path: "best.rate".into(), raw: "0.930".into(), line: 3 });
        assert_eq!(values[2].path, "list[1]");
    }

    #[test]
    fn broken_json_says_where() {
        assert!(read("r.json", "{\n\"a\": 1,\n}").unwrap_err().contains("line 3"));
        assert!(read("r.json", "[1, 2").is_err());
        assert!(read("r.json", "[\"a").is_err());
        assert!(read("r.json", &"[".repeat(5000)).is_err(), "no stack overflow");
    }
}
