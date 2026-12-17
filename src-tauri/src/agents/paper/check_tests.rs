use super::super::facts::{Fact, From};
use super::*;

fn fact(id: &str, value: &str, unit: &str) -> Fact {
    Fact::new(id.into(), format!("Temp: minute = 15, {id}"), value.into(), unit.into(), From::User)
}

struct World {
    facts: Vec<Fact>,
    cites: BTreeSet<String>,
    labels: BTreeSet<String>,
}

fn world() -> World {
    let mut off = fact("F4", "12", "");
    off.used = false;
    World {
        facts: vec![fact("F1", "81.5", "°C"), fact("F2", "93.1 ± 0.4", "%"), fact("F3", "1.2e-3", ""), off, fact("F5", "-4.0", "percentage points")],
        cites: ["newton1701".to_string()].into(),
        labels: ["fig:cooling".to_string(), "sec:method".to_string()].into(),
    }
}

fn found(tex: &str) -> Vec<String> {
    let w = world();
    let known = Known { facts: &w.facts, own: own_numbers(&["We fill 24 cups to 90 % and wait."]), cites: &w.cites, labels: &w.labels };
    problems(tex, &known).into_iter().map(|p| p.text).collect()
}

#[test]
fn invented_numbers_are_caught() {
    for (tex, want) in [
        ("The mean was 72.4 degrees.", vec!["72.4 degrees"]),
        ("It kept 88\\% of the heat.", vec!["88\\%"]),
        ("It is 3 times faster.", vec!["3 times"]),
        ("We reduced the error by 7 in all runs.", vec!["7"]),
        ("We used 120 participants.", vec!["120"]),
        ("a drop of $-3.2$ there", vec!["-3.2"]),
        ("$T = 64.2\\,^\\circ$C", vec!["64.2"]),
        ("from 12 to 40 ms", vec!["12", "40 ms"]),
        ("rates of $1.5 \\times 10^{-3}$", vec!["1.5 \\times 10^{-3}"]),
        ("steel & 71.0 \\\\", vec!["71.0"]),
        ("It took 5 min", vec!["5 min"]),
        ("It kept 90 of them, 90\\% in all, and 24\\% more", vec!["90", "24\\%"]),
    ] {
        assert_eq!(found(tex), want, "{tex}");
    }
}

#[test]
fn ordinary_numbers_pass() {
    for tex in [
        "Section 3 and Figure~2 show three cups.",
        "In 2019 we compared 3 groups with 2 lids.",
        "We filled 24 cups to 90\\% at minute 15.",
        "\\includegraphics[width=0.75\\linewidth]{fig12.png}",
        "CO_2, H2O, $x_{12}$ and $x^{2}$ and COVID-19",
        "The 3D model in \\cite{newton1701}",
        "\\fact{F1} at \\ref{fig:cooling} % 99.9",
        "[TBD: run 40 more cups]",
        "\\begin{tabular}{p{4.5cm}r} a & b \\\\[3.5pt] \\end{tabular}",
        "we write $i = 1, \\dots, n$",
    ] {
        assert_eq!(found(tex), Vec::<String>::new(), "{tex}");
    }
}

#[test]
fn unknown_facts_citations_and_references_are_caught() {
    assert_eq!(found("\\fact{F9} and \\fact{F4} and \\factnum{F1}"), ["F9", "F4"], "an unticked fact counts as unknown");
    assert_eq!(found("see \\citep[p.~3]{newton1701, smith2020} and \\textcite{ghost}"), ["smith2020", "ghost"]);
    assert_eq!(found("see \\cref{fig:none,fig:cooling} and \\href{http://a.b}{x}"), ["fig:none"]);
    assert!(found("% \\cite{ghost} \\fact{F9}\nok").is_empty());
}

#[test]
fn what_is_wrong_becomes_a_visible_placeholder() {
    let w = world();
    let known = Known { facts: &w.facts, own: HashSet::new(), cites: &w.cites, labels: &w.labels };
    let tex = "It was 72.4\\% \\cite{ghost}, $T=3.25$ and \\fact{F9}; see \\citep{newton1701, ghost, phantom} and \\ref{no}.";
    let out = replace(tex, &problems(tex, &known));
    assert_eq!(
        out,
        "It was {[TBD: result]} {[TBD: citation]}, $T=\\mbox{[TBD: result]}$ and {[TBD: result]}; see \\citep{newton1701} and {[TBD: reference]}."
    );
    assert!(problems(&out, &known).is_empty(), "nothing is left to find");
    assert_eq!(super::super::latex::balance(&out), None);
    // After a line break a bare [ would be read as a length.
    let t = "a \\\\ 55.5 b";
    assert!(replace(t, &problems(t, &known)).contains("\\\\ {[TBD"));
}

#[test]
fn facts_become_exact_values() {
    let w = world();
    let e = |t: &str| expand(t, &w.facts).0;
    assert_eq!(e("It was \\fact{F1}."), "It was 81.5\\,$^\\circ$C.");
    assert_eq!(e("\\fact{F2} and \\factnum{ F2 }"), "$93.1 \\pm 0.4$\\% and $93.1 \\pm 0.4$");
    assert_eq!(e("$k = \\fact{F3}$ or \\fact{F3}"), "$k = 1.2\\times 10^{-3}$ or $1.2\\times 10^{-3}$");
    assert_eq!(e("by \\fact{F5}"), "by $-4.0$ percentage points");
    assert_eq!(e("$T=\\fact{F1}$"), "$T=81.5\\,\\mbox{$^\\circ$C}$");
    // The unit once, also when the writer repeats it.
    assert_eq!(e("\\fact{F2}\\% x"), "$93.1 \\pm 0.4$\\% x");
    assert_eq!(e("\\fact{F1} °C x"), "81.5\\,$^\\circ$C x");
    assert_eq!(e("\\fact{F1} Cups"), "81.5\\,$^\\circ$C Cups");
    // Unticked and unknown ones stay for the check to find.
    assert_eq!(e("\\fact{F4}\\fact{F9}"), "\\fact{F4}\\fact{F9}");
    assert_eq!(expand("\\fact{F1}\\fact{F3}\\fact{F1}", &w.facts).1, BTreeSet::from(["F1".to_string(), "F3".to_string()]));
    let text = Fact::new("F6".into(), "x".into(), "n.s. & 5%".into(), String::new(), From::User);
    assert_eq!(expand("\\fact{F6}", &[text]).0, "n.s. \\& 5\\%");
}

#[test]
fn claims_in_words_are_listed() {
    let c = claims("This doubled the time, a state-of-the-art result. % twice\n");
    assert_eq!(c.len(), 2);
    assert!(c[0].contains("doubled"));
}
