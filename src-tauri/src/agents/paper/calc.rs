//! The few calculations Texo does itself, exactly and with their formula
//! written down: mean, standard deviation, lowest, highest, difference,
//! percent change, ratio, sum and count.

use serde::{Deserialize, Serialize};

use super::data::Table;
use super::facts::{bookkeeping, get, next_id, Fact, From, Input};
use super::num::{mean, std_dev, sum, Dec};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Mean,
    Sd,
    Min,
    Max,
    Sum,
    Count,
    Difference,
    PercentChange,
    Ratio,
}

impl Op {
    /// From a model's words.
    pub fn parse(s: &str) -> Option<Op> {
        let s: String = s.chars().filter(|c| c.is_alphabetic()).collect::<String>().to_lowercase();
        Some(match s.as_str() {
            "mean" | "average" | "avg" => Op::Mean,
            "sd" | "std" | "stddev" | "standarddeviation" => Op::Sd,
            "min" | "minimum" | "lowest" => Op::Min,
            "max" | "maximum" | "highest" => Op::Max,
            "sum" | "total" => Op::Sum,
            "count" | "n" => Op::Count,
            "difference" | "diff" | "subtract" => Op::Difference,
            "percentchange" | "percent" | "relativechange" | "change" | "improvement" => Op::PercentChange,
            "ratio" | "times" | "factor" | "speedup" => Op::Ratio,
            _ => return None,
        })
    }

    fn word(self) -> &'static str {
        match self {
            Op::Mean => "Mean",
            Op::Sd => "Standard deviation",
            Op::Min => "Lowest",
            Op::Max => "Highest",
            Op::Sum => "Sum",
            Op::Count => "Count",
            Op::Difference => "Difference",
            Op::PercentChange => "Percent change",
            Op::Ratio => "Ratio",
        }
    }
}

/// The result with a sensible number of decimals: what the inputs have, one
/// more for a mean or a spread.
pub fn compute(op: Op, xs: &[Dec]) -> Option<Dec> {
    let places = xs.iter().map(|x| x.s).max().unwrap_or(0);
    match (op, xs) {
        (Op::Mean, _) => mean(xs, places + 1),
        (Op::Sd, _) => std_dev(xs, places + 1),
        (Op::Min, _) => xs.iter().copied().reduce(|a, b| if b.cmp(a).is_lt() { b } else { a }),
        (Op::Max, _) => xs.iter().copied().reduce(|a, b| if b.cmp(a).is_gt() { b } else { a }),
        (Op::Sum, [_, ..]) => sum(xs),
        (Op::Count, _) => Some(Dec { m: xs.len() as i128, s: 0 }),
        (Op::Difference, [a, b]) => a.sub(*b),
        (Op::PercentChange, [a, b]) => {
            // From b to a, over the size of b.
            let size = Dec { m: b.m.checked_abs()?, s: b.s };
            let d = a.sub(*b)?;
            Dec { m: d.m.checked_mul(100)?, s: d.s }.div(size, 1)
        }
        (Op::Ratio, [a, b]) => a.div(*b, 2),
        _ => None,
    }
}

fn ranges(lines: &[u32]) -> Vec<[u32; 2]> {
    let mut out: Vec<[u32; 2]> = Vec::new();
    for &l in lines {
        match out.last_mut() {
            Some(r) if r[1] + 1 == l => r[1] = l,
            _ => out.push([l, l]),
        }
    }
    out
}

fn lines_text(r: &[[u32; 2]]) -> String {
    let part = |[a, b]: &[u32; 2]| if a == b { a.to_string() } else { format!("{a} to {b}") };
    let shown: Vec<String> = r.iter().take(6).map(part).collect();
    format!("{}{}", shown.join(", "), if r.len() > 6 { format!(" and {} more", r.len() - 6) } else { String::new() })
}

fn column_calc(t: &Table, c: usize, rows: &[usize], op: Op, about: &str) -> Option<Fact> {
    let with: Vec<(u32, Dec, usize)> = rows.iter().filter_map(|&r| t.rows[r].cells[c].num.as_ref().map(|n| (t.rows[r].line, n.dec, r))).collect();
    let xs: Vec<Dec> = with.iter().map(|x| x.1).collect();
    let value = compute(op, &xs)?;
    let col = &t.columns[c];
    let lines = ranges(&with.iter().map(|x| x.0).collect::<Vec<_>>());
    let formula = format!("{} of column {} in {}, lines {} ({} values)", op.word().to_lowercase(), col.name, t.file, lines_text(&lines), xs.len());
    let mut label = format!("{} {}", op.word(), col.name);
    if !about.is_empty() {
        label.push_str(&format!(": {about}"));
    }
    if matches!(op, Op::Min | Op::Max) {
        // Which row it is, when only one has it.
        let hits: Vec<usize> = with.iter().filter(|x| x.1.cmp(value).is_eq()).map(|x| x.2).collect();
        if let [r] = hits[..] {
            let keys = super::facts::key_columns(t);
            if !keys.is_empty() && !keys.contains(&c) {
                let name: Vec<String> = keys.iter().map(|&k| if t.columns[k].numeric { format!("{} = {}", t.columns[k].name, t.rows[r].cells[k].raw) } else { t.rows[r].cells[k].raw.clone() }).collect();
                label.push_str(&format!(" ({})", name.join(", ")));
            }
        }
    }
    let source = From::Calc { op, inputs: vec![Input::Cells { file: t.file.clone(), column: col.name.clone(), lines }], formula };
    Some(Fact::new(String::new(), label, value.text(), if op == Op::Count { String::new() } else { col.unit.clone() }, source))
}

/// Groups of rows with the same text values, when rows repeat them
/// (several runs of each method): `(name, rows)`.
pub fn groups(t: &Table, by: &[usize]) -> Vec<(String, Vec<usize>)> {
    let mut out: Vec<(String, Vec<usize>)> = Vec::new();
    for (r, row) in t.rows.iter().enumerate() {
        let name = by.iter().map(|&c| row.cells[c].raw.trim()).collect::<Vec<_>>().join(", ");
        match out.iter_mut().find(|(n, _)| *n == name) {
            Some((_, rows)) => rows.push(r),
            None => {
                if out.len() > 60 {
                    return Vec::new();
                }
                out.push((name, vec![r]));
            }
        }
    }
    out
}

/// The calculations every table gets (ids are filled in by the caller).
pub fn of_table(t: &Table, keys: &[usize], cols: &[usize]) -> Vec<Fact> {
    let mut out = Vec::new();
    let all: Vec<usize> = (0..t.rows.len()).collect();
    if all.len() < 2 {
        return out;
    }
    let text_keys: Vec<usize> = keys.iter().copied().filter(|&c| !t.columns[c].numeric).collect();
    let mut splits: Vec<Vec<(String, Vec<usize>)>> = Vec::new();
    if !text_keys.is_empty() {
        let every = groups(t, &text_keys);
        if every.len() > 1 && every.len() <= 24 && every.len() < t.rows.len() {
            splits.push(every);
        } else if text_keys.len() > 1 {
            for &k in &text_keys {
                let g = groups(t, &[k]);
                if g.len() > 1 && g.len() <= 12 && g.len() < t.rows.len() {
                    splits.push(g);
                }
            }
        }
    }
    for &c in cols.iter().filter(|c| !bookkeeping(&t.columns[**c].name)) {
        // An average over different things (methods) says nothing.
        let named = text_keys.is_empty() || !splits.is_empty();
        let ops: &[Op] = if named && splits.is_empty() { &[Op::Mean, Op::Sd, Op::Min, Op::Max] } else { &[Op::Min, Op::Max] };
        for &op in ops {
            out.extend(column_calc(t, c, &all, op, ""));
        }
        for g in &splits {
            for (name, rows) in g.iter().filter(|(_, r)| r.len() > 1) {
                out.extend(column_calc(t, c, rows, Op::Mean, name));
                out.extend(column_calc(t, c, rows, Op::Sd, name));
            }
        }
    }
    out
}

/// A calculation over facts of the sheet, asked for by a model.
pub fn over_facts(facts: &[Fact], op: Op, ids: &[String], label: &str) -> Result<Fact, String> {
    let two = matches!(op, Op::Difference | Op::PercentChange | Op::Ratio);
    if two && ids.len() != 2 || ids.is_empty() {
        return Err(if two { "This calculation takes exactly two facts: [new, old].".into() } else { "Name the facts to use by their ids.".into() });
    }
    let mut from = Vec::new();
    for id in ids {
        let f = get(facts, id).ok_or_else(|| format!("There is no fact {id}."))?;
        from.push((f, f.dec().ok_or_else(|| format!("{id} isn't a number."))?));
    }
    let units: Vec<&str> = from.iter().map(|(f, _)| f.unit.as_str()).collect();
    if op != Op::Count && units.iter().any(|u| *u != units[0]) {
        return Err(format!("These facts have different units ({}).", units.iter().map(|u| if u.is_empty() { "none" } else { u }).collect::<Vec<_>>().join(", ")));
    }
    let xs: Vec<Dec> = from.iter().map(|x| x.1).collect();
    let v = compute(op, &xs).ok_or("This can't be calculated (too few values, or a division by zero).")?;
    let unit = match op {
        Op::PercentChange => "%",
        Op::Ratio | Op::Count => "",
        // A difference of percentages isn't a percentage of something.
        Op::Difference if units[0] == "%" => "percentage points",
        _ => units[0],
    };
    let ids: Vec<String> = from.iter().map(|(f, _)| f.id.clone()).collect();
    let label = if label.trim().is_empty() {
        format!("{}: {}", op.word(), from.iter().take(3).map(|(f, _)| f.label.as_str()).collect::<Vec<_>>().join(" against "))
    } else {
        label.trim().to_string()
    };
    let source = From::Calc { op, inputs: ids.iter().map(|id| Input::Fact { id: id.clone() }).collect(), formula: formula(op, &ids) };
    Ok(Fact::new(next_id(facts), label, v.text(), unit.into(), source))
}

fn formula(op: Op, ids: &[String]) -> String {
    match (op, ids) {
        (Op::Difference, [a, b]) => format!("{a} - {b}"),
        (Op::PercentChange, [a, b]) => format!("({a} - {b}) / {b} x 100"),
        (Op::Ratio, [a, b]) => format!("{a} / {b}"),
        _ => format!("{} of {}", op.word().to_lowercase(), ids.join(", ")),
    }
}

/// Does every calculation again with the user's changed values.
pub fn redo(facts: &mut [Fact], tables: &[Table]) {
    for i in 0..facts.len() {
        let (op, inputs) = match &facts[i].source {
            From::Calc { op, inputs, .. } if !facts[i].edited => (*op, inputs.clone()),
            _ => continue,
        };
        let mut xs: Vec<Option<Dec>> = Vec::new();
        let mut touched = false;
        for input in &inputs {
            match input {
                Input::Fact { id } => {
                    let f = get(facts, id);
                    touched |= f.is_some_and(|f| f.edited || f.note == REDONE);
                    xs.push(f.and_then(Fact::dec));
                }
                Input::Cells { file, column, lines } => {
                    let Some(t) = tables.iter().find(|t| &t.file == file) else { continue };
                    let Some(c) = t.columns.iter().position(|x| &x.name == column) else { continue };
                    for r in t.rows.iter().filter(|r| lines.iter().any(|[a, b]| (*a..=*b).contains(&r.line))) {
                        let own = facts.iter().find(|f| f.edited && matches!(&f.source, From::Cell { file: ff, line, column: fc } if ff == file && *line == r.line && fc == column));
                        touched |= own.is_some();
                        match own {
                            Some(f) => xs.push(f.dec()),
                            None => xs.extend(r.cells[c].num.as_ref().map(|n| Some(n.dec))),
                        }
                    }
                }
            }
        }
        if !touched {
            continue;
        }
        let v = xs.into_iter().collect::<Option<Vec<_>>>().and_then(|xs| compute(op, &xs));
        let f = &mut facts[i];
        match v {
            Some(v) => {
                f.value = v.text();
                f.note = REDONE.into();
            }
            None => {
                f.used = false;
                f.note = "Can't be calculated any more: a value you entered isn't a number.".into();
            }
        }
    }
}

const REDONE: &str = "Calculated with a value you entered.";

#[cfg(test)]
mod tests {
    use super::super::data::{read_text, Source};
    use super::super::facts::extract;
    use super::*;

    fn sheet(csv: &str) -> Vec<Fact> {
        extract(&[read_text("runs.csv", csv).unwrap()]).0
    }
    fn value<'a>(facts: &'a [Fact], label: &str) -> &'a str {
        facts.iter().find(|f| f.label == label).map(|f| f.value.as_str()).unwrap_or_else(|| panic!("{label}: {:?}", facts.iter().map(|f| &f.label).collect::<Vec<_>>()))
    }

    #[test]
    fn repeated_runs_get_a_mean_and_a_spread_per_group() {
        let f = sheet("cup,trial,temp (°C)\nsteel,1,78.1\nsteel,2,78.4\nsteel,3,77.9\nglass,1,60\nglass,2,61\n");
        assert_eq!(value(&f, "Mean temp: steel"), "78.13");
        assert_eq!(value(&f, "Standard deviation temp: steel"), "0.25");
        assert_eq!(value(&f, "Mean temp: glass"), "60.5");
        assert_eq!(value(&f, "Highest temp (steel, trial = 2)"), "78.4");
        assert!(!f.iter().any(|f| f.label.starts_with("trial")));
        let m = f.iter().find(|f| f.label == "Mean temp: steel").unwrap();
        assert_eq!(m.unit, "°C");
        assert_eq!(m.source_text(), "mean of column temp in runs.csv, lines 2 to 4 (3 values)");
    }

    #[test]
    fn one_row_per_method_gets_extremes_not_averages() {
        let f = sheet("method,error\nA,0.30\nB,0.12\nC,0.25\n");
        assert_eq!(value(&f, "Lowest error (B)"), "0.12");
        assert_eq!(value(&f, "Highest error (A)"), "0.30");
        assert!(!f.iter().any(|f| f.label.starts_with("Mean")));
        // Two text columns: an average over each of them.
        let f = sheet("method,cup,error\nA,x,1\nA,y,2\nB,x,3\nB,y,5\n");
        assert_eq!(value(&f, "Mean error: A"), "1.5");
        assert_eq!(value(&f, "Mean error: y"), "3.5");
    }

    #[test]
    fn calculations_over_facts() {
        let f = sheet("method,rate (%)\nA,80.0\nB,84.5\n");
        let id = |s: &str| f.iter().find(|x| x.label == s).unwrap().id.clone();
        let (a, b) = (id("rate: A"), id("rate: B"));
        let d = over_facts(&f, Op::Difference, &[b.clone(), a.clone()], "B over A").unwrap();
        assert_eq!((d.value.as_str(), d.unit.as_str()), ("4.5", "percentage points"));
        assert_eq!(d.source_text(), format!("{b} - {a}"));
        let p = over_facts(&f, Op::PercentChange, &[b.clone(), a.clone()], "").unwrap();
        assert_eq!((p.value.as_str(), p.unit.as_str()), ("5.6", "%"));
        assert_eq!(over_facts(&f, Op::Ratio, &[b.clone(), a.clone()], "").unwrap().value, "1.06");
        assert!(over_facts(&f, Op::Difference, &[b.clone()], "").unwrap_err().contains("two facts"));
        assert!(over_facts(&f, Op::Mean, &["F99".into()], "").unwrap_err().contains("F99"));
        assert_eq!(Op::parse("percent_change"), Some(Op::PercentChange));
        assert_eq!(Op::parse("median"), None);
        // A fall is negative also when the start is below zero.
        assert_eq!(compute(Op::PercentChange, &[Dec::parse("-6").unwrap(), Dec::parse("-4").unwrap()]).unwrap().text(), "-50.0");
    }

    #[test]
    fn a_chain_of_calculations_follows_an_edit() {
        let csv = "method,rate\nA,80\nB,84\n";
        let Source::Table(t) = read_text("runs.csv", csv).unwrap() else { panic!() };
        let mut f = sheet(csv);
        let d = over_facts(&f, Op::Difference, &["F2".into(), "F1".into()], "gain").unwrap();
        f.push(d);
        let d2 = over_facts(&f, Op::Ratio, &[f.last().unwrap().id.clone(), "F1".into()], "share").unwrap();
        f.push(d2);
        f[0].value = "82".into();
        f[0].edited = true;
        redo(&mut f, std::slice::from_ref(&t));
        assert_eq!(value(&f, "gain"), "2");
        assert_eq!(value(&f, "share"), "0.02");
        assert_eq!(value(&f, "Lowest rate (A)"), "82");
        f[0].value = "warm".into();
        redo(&mut f, &[t]);
        assert!(!f.iter().find(|x| x.label == "gain").unwrap().used);
    }
}
