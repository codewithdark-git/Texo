//! The skills that come with Texo. They are part of the program, so the list
//! works offline and nobody else can change it.

use std::sync::OnceLock;

use super::files::{Collector, Skill, SKILL_FILE};

macro_rules! bundled {
    ($($name:literal),* $(,)?) => {
        &[$(($name, include_str!(concat!("bundled/", $name, "/SKILL.md")))),*]
    };
}

const FILES: &[(&str, &str)] = bundled![
    "clear-abstract",
    "clear-introduction",
    "related-work",
    "reproducible-method",
    "honest-results",
    "report-statistics",
    "figure-and-table-captions",
    "booktabs-tables",
    "consistent-notation",
    "check-proofs",
    "plain-english",
    "thesis-chapter-check",
    "rebuttal-tone",
    "submission-checklist",
];

pub fn all() -> &'static [Skill] {
    static ALL: OnceLock<Vec<Skill>> = OnceLock::new();
    ALL.get_or_init(|| FILES.iter().filter_map(|(_, text)| read(text).ok()).collect())
}

pub fn find(name: &str) -> Option<Skill> {
    all().iter().find(|s| s.name == name).cloned()
}

fn read(text: &str) -> Result<Skill, String> {
    let mut c = Collector::default();
    c.add(SKILL_FILE, text.as_bytes(), false)?;
    c.finish(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_skill_is_valid_and_complete() {
        assert!(FILES.len() >= 12);
        assert_eq!(all().len(), FILES.len());
        for (name, text) in FILES {
            let s = read(text).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(&s.name, name);
            assert_eq!((s.license.as_deref(), s.author.as_deref()), (Some("MIT"), Some("Texo")), "{name}");
            // Long enough to say when to use it, short enough for the list.
            assert!((60..=300).contains(&s.description.len()), "{name}: {}", s.description.len());
            let lines = text.lines().count();
            assert!((40..=120).contains(&lines), "{name} has {lines} lines");
            // It has to reach the AI in one piece.
            assert!(text.len() < super::super::in_use::PART_CHARS, "{name} is {} bytes", text.len());
            assert!(text.is_ascii(), "{name} has characters that may not show everywhere");
        }
    }

    #[test]
    fn every_skill_forbids_making_things_up() {
        for (name, text) in FILES {
            let flat = text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
            assert!(flat.contains("never invent"), "{name}");
            assert!(flat.contains("numbers") && flat.contains("citations") && flat.contains("results"), "{name}");
        }
    }

    #[test]
    fn latex_in_the_skills_is_balanced() {
        for (name, text) in FILES {
            for env in ["table", "tabular", "figure", "theorem", "proof", "abstract", "lemma"] {
                // Inline mentions such as `\begin{proof}` have no end, so only
                // code blocks are compared.
                let blocks: Vec<&str> = text.split("```").skip(1).step_by(2).collect();
                let in_blocks = |what: &str| blocks.iter().map(|b| b.matches(&format!("\\{what}{{{env}}}")).count()).sum::<usize>();
                assert_eq!(in_blocks("begin"), in_blocks("end"), "{name}: {env}");
            }
            assert_eq!(text.matches("```").count() % 2, 0, "{name}");
        }
    }
}
