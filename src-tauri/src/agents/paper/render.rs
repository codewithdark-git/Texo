//! Charts and tables straight from the data files: this code writes the
//! pgfplots and booktabs source, so no value passes through a model.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::calc::{compute, Op};
use super::check::value_tex;
use super::data::{Column, Table};
use super::facts::{Fact, From};
use super::latex::escape;
use super::num::{parse_number, Dec, Style};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FigureKind {
    #[default]
    Line,
    Bar,
    GroupedBar,
    Scatter,
    Heatmap,
    Table,
    /// TikZ written by the model.
    Diagram,
    /// One of the user's own pictures.
    Picture,
}

/// A planned figure or table.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Figure {
    /// `cooling`: the label is `fig:cooling` (or `tab:cooling`).
    pub id: String,
    pub kind: FigureKind,
    pub caption: String,
    /// The data file, or the picture.
    pub file: String,
    pub x: String,
    /// The value columns (a table's columns; empty: all of them).
    pub y: Vec<String>,
    /// One series per value of this column.
    pub group: String,
    pub log_x: bool,
    pub log_y: bool,
    /// What a diagram shows.
    pub shows: String,
    #[serde(rename = "use")]
    pub used: bool,
}

impl Figure {
    pub fn label(&self) -> String {
        format!("{}:{}", if self.kind == FigureKind::Table { "tab" } else { "fig" }, self.id)
    }
    pub fn from_data(&self) -> bool {
        !matches!(self.kind, FigureKind::Diagram | FigureKind::Picture)
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Rendered {
    /// What goes inside the float, without caption and label.
    pub body: String,
    pub packages: BTreeSet<String>,
    pub notes: Vec<String>,
}

const MAX_POINTS: usize = 500;
const MAX_BARS: usize = 40;
const MAX_SERIES: usize = 8;
const MAX_TABLE_ROWS: usize = 40;
const MAX_TABLE_COLUMNS: usize = 10;
const MAX_HEAT: usize = 24;

/// Distinct in print and for colour-blind readers, with a mark each.
const STYLES: [(&str, &str); MAX_SERIES] = [
    ("blue!70!black", "*"),
    ("orange!90!black", "square*"),
    ("teal!80!black", "triangle*"),
    ("red!70!black", "diamond*"),
    ("cyan!70!black", "o"),
    ("brown!80!black", "square"),
    ("black!65", "triangle"),
    ("olive", "diamond"),
];

/// The tables with the values the user changed on the facts sheet.
pub fn with_edits(mut tables: Vec<Table>, facts: &[Fact]) -> Vec<Table> {
    for f in facts.iter().filter(|f| f.edited) {
        let From::Cell { file, line, column } = &f.source else { continue };
        for t in tables.iter_mut().filter(|t| &t.file == file) {
            let Some(c) = t.columns.iter().position(|x| &x.name == column) else { continue };
            if let Some(r) = t.rows.iter_mut().find(|r| r.line == *line) {
                r.cells[c].num = parse_number(&f.value, Style::default());
                r.cells[c].raw = f.value.clone();
            }
        }
    }
    tables
}

fn title(c: &Column) -> String {
    if c.unit.is_empty() {
        escape(&c.name)
    } else {
        format!("{} ({})", escape(&c.name), escape(&c.unit))
    }
}

fn find(t: &Table, name: &str) -> Result<usize, String> {
    t.column(name).ok_or_else(|| {
        let all: Vec<&str> = t.columns.iter().map(|c| c.name.as_str()).collect();
        format!("{} has no column \"{name}\". Its columns are: {}.", t.file, all.join(", "))
    })
}

fn find_number(t: &Table, name: &str) -> Result<usize, String> {
    let c = find(t, name)?;
    if t.columns[c].numeric {
        Ok(c)
    } else {
        Err(format!("The column \"{}\" of {} isn't numbers, so it can't be drawn as a value.", t.columns[c].name, t.file))
    }
}

/// One point: where, the value, and the spread when several rows share it.
struct Point {
    x: String,
    y: Dec,
    spread: Option<Dec>,
}

struct Series {
    name: String,
    points: Vec<Point>,
}

/// Splits rows into series (by value column and group). Rows of a series
/// with the same x become one point: their mean, with the deviation.
fn series(t: &Table, x: usize, ys: &[usize], group: Option<usize>, merge: bool, pos: &dyn Fn(usize) -> Option<String>, notes: &mut Vec<String>) -> Vec<Series> {
    let mut out: Vec<(String, Vec<(String, Vec<Dec>)>)> = Vec::new();
    for (r, row) in t.rows.iter().enumerate() {
        let Some(at) = pos(r) else { continue };
        for &y in ys {
            let Some(v) = &row.cells[y].num else { continue };
            let g = group.map(|g| row.cells[g].raw.trim().to_string());
            let name = match (g, ys.len()) {
                (Some(g), 1) => escape(&g),
                (Some(g), _) => format!("{}, {}", escape(&g), escape(&t.columns[y].name)),
                (None, _) => title(&t.columns[y]),
            };
            let s = match out.iter().position(|(n, _)| *n == name) {
                Some(i) => &mut out[i].1,
                None => {
                    out.push((name, Vec::new()));
                    &mut out.last_mut().expect("just added").1
                }
            };
            match s.iter_mut().find(|(p, _)| merge && *p == at) {
                Some((_, vs)) => vs.push(v.dec),
                None => s.push((at.clone(), vec![v.dec])),
            }
        }
    }
    if out.iter().flat_map(|s| &s.1).any(|(_, v)| v.len() > 1) {
        notes.push(format!("Rows of {} with the same {} are shown as their mean; the bars are one standard deviation.", t.file, t.columns[x].name));
    }
    out.into_iter()
        .map(|(name, pts)| Series {
            name,
            points: pts.into_iter().filter_map(|(x, v)| Some(Point { x, y: if v.len() == 1 { v[0] } else { compute(Op::Mean, &v)? }, spread: if v.len() > 1 { compute(Op::Sd, &v) } else { None } })).collect(),
        })
        .collect()
}

/// The x values as categories, in file order.
fn categories(t: &Table, x: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for r in &t.rows {
        let v = r.cells[x].raw.trim();
        if !v.is_empty() && !out.iter().any(|o| o == v) {
            out.push(v.to_string());
        }
    }
    out
}

fn table_of<'a>(fig: &Figure, tables: &'a [Table]) -> Result<&'a Table, String> {
    tables.iter().find(|t| t.file == fig.file.trim().trim_start_matches("./")).ok_or_else(|| {
        let all: Vec<&str> = tables.iter().map(|t| t.file.as_str()).collect();
        if all.is_empty() {
            "There is no data table in the material, so nothing can be drawn from data.".into()
        } else {
            format!("There is no data table \"{}\". The tables are: {}.", fig.file, all.join(", "))
        }
    })
}

/// Draws a chart or table from its data file. `Err` says what is wrong
/// with the plan, in words a model or the user can act on.
pub fn render(fig: &Figure, tables: &[Table]) -> Result<Rendered, String> {
    match fig.kind {
        FigureKind::Table => booktabs(fig, table_of(fig, tables)?),
        FigureKind::Heatmap => heatmap(fig, table_of(fig, tables)?),
        FigureKind::Diagram | FigureKind::Picture => Err("This figure isn't drawn from data.".into()),
        _ => plot(fig, table_of(fig, tables)?),
    }
}

fn plot(fig: &Figure, t: &Table) -> Result<Rendered, String> {
    let x = find(t, &fig.x)?;
    if fig.y.is_empty() {
        return Err("Name at least one value column in y.".into());
    }
    let ys: Vec<usize> = fig.y.iter().map(|y| find_number(t, y)).collect::<Result<_, _>>()?;
    let group = if fig.group.trim().is_empty() { None } else { Some(find(t, &fig.group)?) };
    let bars = matches!(fig.kind, FigureKind::Bar | FigureKind::GroupedBar);
    let by_name = bars || !t.columns[x].numeric;
    if fig.kind == FigureKind::Scatter && by_name {
        return Err(format!("A scatter chart needs numbers on both sides; \"{}\" isn't numbers.", t.columns[x].name));
    }
    let cats = if by_name { categories(t, x) } else { Vec::new() };
    if by_name && cats.len() > MAX_BARS {
        return Err(format!("\"{}\" has {} different values, too many for this chart (at most {MAX_BARS}). Use a line chart or another column.", t.columns[x].name, cats.len()));
    }
    let mut out = Rendered::default();
    let pos = |r: usize| {
        let cell = &t.rows[r].cells[x];
        if by_name {
            cats.iter().position(|c| c == cell.raw.trim()).map(|i| i.to_string())
        } else {
            cell.num.as_ref().map(|n| n.dec.text())
        }
    };
    let mut all = series(t, x, &ys, group, fig.kind != FigureKind::Scatter, &pos, &mut out.notes);
    all.retain(|s| !s.points.is_empty());
    if all.is_empty() {
        return Err(format!("{} has no values to draw for this chart.", t.file));
    }
    if all.len() > MAX_SERIES {
        return Err(format!("This chart would have {} series (at most {MAX_SERIES}). Use fewer columns or another group.", all.len()));
    }
    let positive = |f: &dyn Fn(&Point) -> bool| all.iter().flat_map(|s| &s.points).all(f);
    let log_x = fig.log_x && !by_name && positive(&|p| Dec::parse(&p.x).is_some_and(|d| d.m > 0));
    let log_y = fig.log_y && !bars && positive(&|p| p.y.m > 0);
    if fig.log_x && !log_x || fig.log_y && !log_y {
        out.notes.push("A logarithmic axis isn't possible with these values, so the axis is linear.".into());
    }
    let mut o = vec!["width=\\linewidth".to_string(), "height=0.62\\linewidth".into(), format!("xlabel={{{}}}", title(&t.columns[x]))];
    let y_title = match ys[..] {
        [y] => title(&t.columns[y]),
        // One unit for all columns: the legend names them.
        _ => {
            let u = &t.columns[ys[0]].unit;
            if !u.is_empty() && ys.iter().all(|&y| &t.columns[y].unit == u) { escape(u) } else { String::new() }
        }
    };
    if !y_title.is_empty() {
        o.push(format!("ylabel={{{y_title}}}"));
    }
    if by_name {
        let long = cats.iter().map(|c| c.chars().count()).sum::<usize>() > 45 || cats.len() > 8;
        o.push(format!("xtick={{{}}}", (0..cats.len()).map(|i| i.to_string()).collect::<Vec<_>>().join(",")));
        o.push(format!("xticklabels={{{}}}", cats.iter().map(|c| format!("{{{}}}", escape(c))).collect::<Vec<_>>().join(",")));
        if long {
            o.push("x tick label style={rotate=40, anchor=east, font=\\small}".into());
        }
    }
    if bars {
        let width = (70.0 / (cats.len() * all.len()) as f64).clamp(2.0, 14.0);
        o.extend([format!("ybar, bar width={width:.1}pt"), "enlarge x limits={abs=0.6}".into()]);
        if positive(&|p| p.y.m >= 0) {
            o.push("ymin=0".into());
        }
    }
    if log_x {
        o.push("xmode=log".into());
    }
    if log_y {
        o.push("ymode=log".into());
    }
    o.push(if bars { "ymajorgrids, grid style={black!12}" } else { "grid=major, grid style={black!12}" }.into());
    if all.len() > 1 {
        let cols = all.len().min(if all.iter().any(|s| s.name.chars().count() > 18) { 2 } else { 4 });
        o.push(format!("legend style={{at={{(0.5,1.03)}}, anchor=south, draw=none, font=\\small, legend columns={cols}}}"));
    }
    let mut s = format!("\\begin{{tikzpicture}}\n\\begin{{axis}}[\n  {}\n]\n", o.join(",\n  "));
    for (i, ser) in all.iter().enumerate() {
        let (color, mark) = STYLES[i];
        let n = ser.points.len();
        let mut style = match fig.kind {
            _ if bars => format!("fill={color}, draw=none"),
            FigureKind::Scatter => format!("only marks, mark={mark}, mark size=1.6pt, color={color}"),
            _ if n > 40 => format!("thick, no marks, color={color}"),
            _ => format!("thick, mark={mark}, mark size=1.6pt, color={color}"),
        };
        let spread = ser.points.iter().any(|p| p.spread.is_some());
        if spread {
            style.push_str(", error bars/.cd, y dir=both, y explicit, error bar style={black!70}");
        }
        let step = n.div_ceil(MAX_POINTS);
        if step > 1 {
            out.notes.push(format!("The chart draws {} of the {n} points of {} from {}, evenly spread.", n.div_ceil(step), ser.name, t.file));
        }
        s.push_str(&format!("\\addplot+[{style}] coordinates {{\n"));
        let pts: Vec<String> = ser
            .points
            .iter()
            .step_by(step)
            .map(|p| format!("({},{}){}", p.x, p.y.text(), if spread { format!(" +- (0,{})", p.spread.map(Dec::text).unwrap_or_else(|| "0".into())) } else { String::new() }))
            .collect();
        for chunk in pts.chunks(6) {
            s.push_str(&format!("  {}\n", chunk.join(" ")));
        }
        s.push_str("};\n");
        if all.len() > 1 {
            s.push_str(&format!("\\addlegendentry{{{}}}\n", ser.name));
        }
    }
    s.push_str("\\end{axis}\n\\end{tikzpicture}");
    out.body = s;
    out.packages.insert("pgfplots".into());
    Ok(out)
}

/// Coloured cells with the exact value in each, so no colour bar is needed.
fn heatmap(fig: &Figure, t: &Table) -> Result<Rendered, String> {
    let mut out = Rendered::default();
    // Long form: x, group (the rows), one value column. Else a matrix: one
    // row per line, one column per value column.
    let (cols, rows, cells, x_title, y_title, what): (Vec<String>, Vec<String>, Vec<Vec<Option<(Dec, String)>>>, String, String, String);
    if !fig.group.trim().is_empty() && fig.y.len() == 1 {
        let (x, g, v) = (find(t, &fig.x)?, find(t, &fig.group)?, find_number(t, &fig.y[0])?);
        cols = categories(t, x);
        rows = categories(t, g);
        let mut grid: Vec<Vec<Vec<(Dec, String)>>> = vec![vec![Vec::new(); cols.len()]; rows.len()];
        for r in &t.rows {
            let at = (rows.iter().position(|k| k == r.cells[g].raw.trim()), cols.iter().position(|k| k == r.cells[x].raw.trim()));
            if let ((Some(a), Some(b)), Some(n)) = (at, &r.cells[v].num) {
                grid[a][b].push((n.dec, n.text.clone()));
            }
        }
        if grid.iter().flatten().any(|c| c.len() > 1) {
            out.notes.push(format!("Cells of the heat map with several rows in {} show their mean.", t.file));
        }
        let one = |c: &Vec<(Dec, String)>| match c.as_slice() {
            [] => None,
            [only] => Some(only.clone()),
            many => compute(Op::Mean, &many.iter().map(|x| x.0).collect::<Vec<_>>()).map(|m| (m, m.text())),
        };
        cells = grid.iter().map(|r| r.iter().map(one).collect()).collect();
        (x_title, y_title, what) = (title(&t.columns[x]), title(&t.columns[g]), title(&t.columns[v]));
    } else {
        let name = if fig.x.trim().is_empty() { t.label_column().ok_or("Name the column that labels the rows in x.")? } else { find(t, &fig.x)? };
        let ys: Vec<usize> = if fig.y.is_empty() { (0..t.columns.len()).filter(|&c| t.columns[c].numeric && c != name).collect() } else { fig.y.iter().map(|y| find_number(t, y)).collect::<Result<_, _>>()? };
        cols = ys.iter().map(|&y| t.columns[y].name.clone()).collect();
        rows = t.rows.iter().map(|r| r.cells[name].raw.clone()).collect();
        cells = t.rows.iter().map(|r| ys.iter().map(|&y| r.cells[y].num.as_ref().map(|n| (n.dec, n.text.clone()))).collect()).collect();
        (x_title, y_title, what) = (String::new(), title(&t.columns[name]), String::new());
    }
    if cols.is_empty() || rows.is_empty() {
        return Err(format!("{} has no values for a heat map.", t.file));
    }
    if cols.len() > MAX_HEAT || rows.len() > MAX_HEAT {
        return Err(format!("This heat map would be {} by {} cells (at most {MAX_HEAT} each way).", rows.len(), cols.len()));
    }
    let values: Vec<f64> = cells.iter().flatten().flatten().map(|c| c.0.f64()).collect();
    let (lo, hi) = values.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
    let font = if cols.len() > 8 { "\\tiny" } else { "\\scriptsize" };
    let mut s = format!("\\begin{{tikzpicture}}[x={:.4}\\linewidth, y=-0.5cm, font={font}]\n", 0.78 / cols.len() as f64);
    for (r, row) in cells.iter().enumerate() {
        s.push_str(&format!("\\node[anchor=east] at (0,{r}.5) {{{}}};\n", escape(&rows[r])));
        for (c, v) in row.iter().enumerate() {
            let Some((d, text)) = v else { continue };
            let share = if hi > lo { (d.f64() - lo) / (hi - lo) } else { 0.5 };
            s.push_str(&format!("\\fill[blue!{}] ({c},{r}) rectangle ({},{}); \\node at ({c}.5,{r}.5) {{{}}};\n", (6.0 + share * 49.0).round(), c + 1, r + 1, value_tex(text, false)));
        }
    }
    s.push_str(&format!("\\draw[black!30] (0,0) rectangle ({},{});\n", cols.len(), rows.len()));
    let tilt = cols.iter().any(|c| c.chars().count() > 60 / cols.len());
    for (c, name) in cols.iter().enumerate() {
        let how = if tilt { "rotate=40, anchor=east" } else { "anchor=north" };
        s.push_str(&format!("\\node[{how}] at ({c}.5,{}.1) {{{}}};\n", rows.len(), escape(name)));
    }
    s.push_str("\\end{tikzpicture}");
    if !x_title.is_empty() {
        s.push_str(&format!("\n\n{{\\small Columns: {x_title}. Rows: {y_title}. Values: {what}.}}"));
    }
    out.body = s;
    out.packages.insert("tikz".into());
    Ok(out)
}

fn booktabs(fig: &Figure, t: &Table) -> Result<Rendered, String> {
    let mut out = Rendered::default();
    let wanted: Vec<usize> = if fig.y.is_empty() { (0..t.columns.len()).collect() } else { fig.y.iter().map(|y| find(t, y)).collect::<Result<_, _>>()? };
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cols = wanted.clone();
    if !fig.group.trim().is_empty() {
        let g = find(t, &fig.group)?;
        cols.retain(|&c| c != g && t.columns[c].numeric);
        if cols.is_empty() {
            return Err("A grouped table needs at least one number column in y.".into());
        }
        let mut several = false;
        for (name, members) in super::calc::groups(t, &[g]) {
            let mut row = vec![escape(&name)];
            for &c in &cols {
                let v: Vec<Dec> = members.iter().filter_map(|&r| t.rows[r].cells[c].num.as_ref().map(|n| n.dec)).collect();
                row.push(match v.as_slice() {
                    [] => "--".into(),
                    [one] => value_tex(&one.text(), false),
                    many => {
                        several = true;
                        let (m, sd) = (compute(Op::Mean, many), compute(Op::Sd, many));
                        m.zip(sd).map(|(m, sd)| format!("${} \\pm {}$", m.text(), sd.text())).unwrap_or_else(|| "--".into())
                    }
                });
            }
            rows.push(row);
        }
        if several {
            out.notes.push(format!("The table shows the mean and one standard deviation of the rows of {} for each {}.", t.file, t.columns[g].name));
        }
        cols.insert(0, g);
    } else {
        for r in &t.rows {
            rows.push(cols.iter().map(|&c| match &r.cells[c].num {
                Some(n) => value_tex(&n.text, false),
                None if super::num::is_missing(&r.cells[c].raw) => "--".into(),
                None => escape(&r.cells[c].raw),
            }).collect());
        }
    }
    if rows.is_empty() || rows.len() > MAX_TABLE_ROWS {
        return Err(format!("This table would have {} rows (at most {MAX_TABLE_ROWS}). Group the rows with group, or use a chart.", rows.len()));
    }
    if cols.len() > MAX_TABLE_COLUMNS {
        return Err(format!("This table would have {} columns (at most {MAX_TABLE_COLUMNS}). Name the ones to show in y.", cols.len()));
    }
    let spec: String = cols.iter().enumerate().map(|(i, &c)| if t.columns[c].numeric && !(i == 0 && !fig.group.is_empty()) { 'r' } else { 'l' }).collect();
    let head: Vec<String> = cols.iter().map(|&c| title(&t.columns[c])).collect();
    let mut s = format!("\\small\n\\begin{{tabular}}{{{spec}}}\n  \\toprule\n  {} \\\\\n  \\midrule\n", head.join(" & "));
    for r in &rows {
        s.push_str(&format!("  {} \\\\\n", r.join(" & ")));
    }
    s.push_str("  \\bottomrule\n\\end{tabular}");
    out.body = s;
    out.packages.insert("booktabs".into());
    Ok(out)
}

/// The float around a body: caption, label, both columns when it is wide.
pub fn float(fig: &Figure, body: &str, caption: &str, two_column: bool) -> String {
    let table = fig.kind == FigureKind::Table;
    let columns = body.lines().find_map(|l| l.strip_prefix("\\begin{tabular}{")).map(|l| l.len().saturating_sub(1)).unwrap_or(0);
    let star = if two_column && (table && columns > 4 || fig.kind == FigureKind::Diagram) { "*" } else { "" };
    let env = if table { "table" } else { "figure" };
    let cap = format!("  \\caption{{{caption}}}\n  \\label{{{}}}\n", fig.label());
    let (above, below) = if table { (cap.as_str(), "") } else { ("", cap.as_str()) };
    format!("\\begin{{{env}{star}}}[t]\n  \\centering\n{above}{}\n{below}\\end{{{env}{star}}}\n", body.trim_end())
}

#[cfg(test)]
#[path = "render_tests.rs"]
mod tests;
