use super::super::data::{read_text, Source};
use super::super::latex::balance;
use super::*;

fn table(file: &str, csv: &str) -> Table {
    match read_text(file, csv).unwrap() {
        Source::Table(t) => t,
        o => panic!("{o:?}"),
    }
}

fn fig(kind: FigureKind, x: &str, y: &[&str], group: &str) -> Figure {
    Figure { id: "cooling".into(), kind, file: "cups.csv".into(), x: x.into(), y: y.iter().map(|s| s.to_string()).collect(), group: group.into(), used: true, ..Default::default() }
}

fn draw(f: &Figure, csv: &str) -> Rendered {
    let r = render(f, &[table("cups.csv", csv)]).unwrap();
    assert_eq!(balance(&r.body), None, "{}", r.body);
    r
}

const TIMES: &str = "minute,steel (°C),50% full_cup (°C)\n0,81.50,80\n5,78.25,66.5\n10,,55.125\n";
const RUNS: &str = "cup,trial,temp (°C)\nsteel & lid,1,78.1\nsteel & lid,2,78.4\nglass,1,60\nglass,2,61\n";

#[test]
fn a_line_chart_has_every_value_as_written() {
    let r = draw(&fig(FigureKind::Line, "minute", &["steel", "50% full_cup"], ""), TIMES);
    for s in ["(0,81.50) (5,78.25)\n", "(10,55.125)", "\\addlegendentry{50\\% full\\_cup ($^\\circ$C)}", "xlabel={minute}", "ylabel={$^\\circ$C}"] {
        assert!(r.body.contains(s), "{s} in {}", r.body);
    }
    assert!(r.packages.contains("pgfplots") && r.notes.is_empty());
    let one = draw(&fig(FigureKind::Scatter, "minute", &["steel"], ""), TIMES);
    assert!(one.body.contains("only marks") && !one.body.contains("legend"));
}

#[test]
fn repeated_rows_become_a_mean_with_its_spread() {
    let r = draw(&fig(FigureKind::Bar, "cup", &["temp"], ""), RUNS);
    assert!(r.body.contains("(0,78.25) +- (0,0.21)"), "{}", r.body);
    assert!(r.body.contains("xticklabels={{steel \\& lid},{glass}}"));
    assert!(r.body.contains("ymin=0"));
    assert!(r.notes[0].contains("mean"));
    let r = draw(&fig(FigureKind::GroupedBar, "trial", &["temp"], "cup"), RUNS);
    assert!(r.body.contains("\\addlegendentry{steel \\& lid}") && r.body.contains("\\addlegendentry{glass}"));
    // A scatter keeps every row.
    let r = draw(&fig(FigureKind::Scatter, "trial", &["temp"], "cup"), RUNS);
    assert!(r.notes.is_empty() && r.body.matches("\\addplot").count() == 2);
}

#[test]
fn heat_maps_in_both_shapes() {
    let long = "cup,lid,temp\nA,yes,70\nA,no,60.5\nB,yes,80\n";
    let r = draw(&fig(FigureKind::Heatmap, "lid", &["temp"], "cup"), long);
    assert!(r.body.contains("{60.5}") && r.body.contains("blue!55]") && r.body.contains("blue!6]"), "{}", r.body);
    assert_eq!(r.body.matches("\\fill").count(), 3, "a missing cell stays empty");
    let wide = "cup,t1,t2\nA,1.0,-2\nB,3,4\n";
    let r = draw(&fig(FigureKind::Heatmap, "cup", &[], ""), wide);
    assert!(r.body.contains("{$-2$}") && r.body.matches("\\fill").count() == 4);
}

#[test]
fn tables_with_booktabs() {
    let r = draw(&fig(FigureKind::Table, "", &[], ""), TIMES);
    assert!(r.body.contains("\\begin{tabular}{rrr}"));
    assert!(r.body.contains("minute & steel ($^\\circ$C) & 50\\% full\\_cup ($^\\circ$C) \\\\"));
    assert!(r.body.contains("10 & -- & 55.125 \\\\"));
    let r = draw(&fig(FigureKind::Table, "", &["temp"], "cup"), RUNS);
    assert!(r.body.contains("steel \\& lid & $78.25 \\pm 0.21$ \\\\"), "{}", r.body);
    assert!(r.body.contains("{lr}") && !r.notes.is_empty());
}

#[test]
fn plans_that_cant_be_drawn_say_why() {
    let t = [table("cups.csv", RUNS)];
    let e = |f: &Figure| render(f, &t).unwrap_err();
    assert!(e(&fig(FigureKind::Line, "hour", &["temp"], "")).contains("Its columns are: cup, trial, temp"));
    assert!(e(&fig(FigureKind::Line, "trial", &["cup"], "")).contains("isn't numbers"));
    assert!(e(&fig(FigureKind::Scatter, "cup", &["temp"], "")).contains("numbers on both sides"));
    assert!(e(&fig(FigureKind::Line, "trial", &[], "")).contains("value column"));
    let mut f = fig(FigureKind::Line, "trial", &["temp"], "");
    f.file = "other.csv".into();
    assert!(e(&f).contains("The tables are: cups.csv"));
    assert!(render(&f, &[]).unwrap_err().contains("no data table"));
    let many: String = std::iter::once("a,b\n".to_string()).chain((0..60).map(|i| format!("c{i},{i}\n"))).collect();
    let big = [table("cups.csv", &many)];
    assert!(render(&fig(FigureKind::Bar, "a", &["b"], ""), &big).unwrap_err().contains("60 different values"));
    assert!(render(&fig(FigureKind::Table, "", &[], ""), &big).unwrap_err().contains("60 rows"));
}

#[test]
fn long_series_are_thinned_and_say_so() {
    let csv: String = std::iter::once("x,y\n".to_string()).chain((0..1200).map(|i| format!("{i},{}\n", i * 2))).collect();
    let r = draw(&fig(FigureKind::Line, "x", &["y"], ""), &csv);
    assert_eq!(r.body.matches('(').count(), 400);
    assert!(r.notes[0].contains("400 of the 1200 points"), "{:?}", r.notes);
}

#[test]
fn logarithmic_axes_only_where_they_work() {
    let mut f = fig(FigureKind::Line, "minute", &["steel"], "");
    (f.log_x, f.log_y) = (true, true);
    let r = draw(&f, TIMES);
    assert!(r.body.contains("ymode=log") && !r.body.contains("xmode=log"), "minute 0 has no logarithm");
    assert_eq!(r.notes.len(), 1);
}

#[test]
fn edited_values_reach_the_charts() {
    let t = table("cups.csv", TIMES);
    let (mut facts, _) = super::super::facts::extract(&[Source::Table(t.clone())]);
    facts[0].value = "82.75".into();
    facts[0].edited = true;
    let r = render(&fig(FigureKind::Line, "minute", &["steel"], ""), &with_edits(vec![t], &facts)).unwrap();
    assert!(r.body.contains("(0,82.75)") && !r.body.contains("81.50"));
}

#[test]
fn floats() {
    let f = fig(FigureKind::Table, "", &[], "");
    let s = float(&f, "\\begin{tabular}{lrrrr}\nx\n\\end{tabular}", "Cups", true);
    assert!(s.starts_with("\\begin{table*}[t]") && s.contains("\\label{tab:cooling}") && s.find("\\caption").unwrap() < s.find("tabular").unwrap());
    let s = float(&fig(FigureKind::Line, "", &[], ""), "X", "Cups", true);
    assert!(s.starts_with("\\begin{figure}[t]") && s.ends_with("\\label{fig:cooling}\n\\end{figure}\n"));
}
