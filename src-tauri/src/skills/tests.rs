//! The whole way through, as the Extensions view goes it: look, install,
//! update. GitHub is a local server.

use std::fs;
use std::path::{Path, PathBuf};

use super::commands::*;
use super::files::tests::{link_dir, skill_md};
use super::github::tests::{archive, server, SHA};
use super::github::GitHub;
use super::store::{Scope, Source, State, Store};
use super::*;

struct Place {
    tmp: tempfile::TempDir,
    store: Store,
    root: PathBuf,
}

fn place() -> Place {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("Paper");
    fs::create_dir_all(&root).unwrap();
    Place { store: Store::new(&tmp.path().join("data")), root, tmp }
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn texo_skills_install_turn_off_and_show_in_the_list() {
    let p = place();
    let before = view(&p.store, &p.root);
    assert!(before.installed.is_empty() && before.available.len() >= 12);
    install(&p.store, &p.root, Scope::All, &Pick::Bundled { name: "clear-abstract".into() }).unwrap();
    assert!(install(&p.store, &p.root, Scope::All, &Pick::Bundled { name: "nope".into() }).is_err());
    let row = view(&p.store, &p.root).installed.remove(0);
    assert_eq!((row.title.as_str(), row.state, row.newer), ("Clear abstract", State::On, false));
    let d = detail(&p.store, &p.root, "clear-abstract", Scope::All).unwrap();
    assert_eq!(d.text.unwrap().license.as_deref(), Some("MIT"));
    assert!(detail(&p.store, &p.root, "clear-abstract", Scope::Project).is_err());
}

#[test]
fn a_picked_folder_gives_one_skill_or_lets_the_user_choose() {
    let p = place();
    let from = p.tmp.path().join("downloads");
    write(&from.join("one/SKILL.md"), &skill_md("one", "First"));
    write(&from.join("one/run.py"), "print()");
    write(&from.join("two/SKILL.md"), &skill_md("two", "Second"));
    write(&from.join("bad/SKILL.md"), "no block");
    let found = from_folder(&from).unwrap();
    assert_eq!(found.skills.iter().map(|s| s.path.as_str()).collect::<Vec<_>>(), ["bad", "one", "two"]);
    assert!(found.skills[0].problem.is_some() && found.skills[0].text.is_none());
    let one = found.skills[1].text.as_ref().unwrap();
    assert_eq!(one.programs, ["run.py"]);
    // Looking installs nothing.
    assert!(view(&p.store, &p.root).installed.is_empty());

    let pick = |index| Pick::Found { token: found.token.clone(), index };
    assert!(install(&p.store, &p.root, Scope::Project, &pick(0)).is_err());
    assert!(install(&p.store, &p.root, Scope::Project, &pick(9)).is_err());
    // What was shown is what is installed, whatever happens to the folder.
    write(&from.join("one/SKILL.md"), &skill_md("one", "Swapped"));
    install(&p.store, &p.root, Scope::Project, &pick(1)).unwrap();
    let d = detail(&p.store, &p.root, "one", Scope::Project).unwrap();
    let text = d.text.unwrap();
    assert!(text.files[0].text.contains("First"));
    assert_eq!(text.programs, ["run.py"]);
    assert!(matches!(d.installed.source, Source::Folder { .. }));

    let single = from_folder(&from.join("two")).unwrap();
    assert_eq!((single.skills.len(), single.skills[0].path.as_str()), (1, ""));
    let nothing = p.tmp.path().join("nothing");
    fs::create_dir_all(&nothing).unwrap();
    assert!(from_folder(&nothing).unwrap_err().contains("no SKILL.md"));
    if link_dir(&p.root, &from.join("two/out")) {
        assert!(from_folder(&from.join("two")).unwrap().skills[0].problem.as_deref().unwrap().contains("link"));
    }
}

#[tokio::test]
async fn a_github_skill_installs_then_updates_after_showing_the_changes() {
    const NEXT: &str = "fedcba9876543210fedcba9876543210fedcba98";
    let p = place();
    let old = archive(&[("s/a/SKILL.md", &skill_md("a", "Old words")), ("s/a/gone.md", "G"), ("s/b/SKILL.md", &skill_md("b", "B"))]);
    let new = archive(&[("s/a/SKILL.md", &skill_md("a", "New words")), ("s/a/added.md", "A"), ("s/a/x.py", "1"), ("s/b/SKILL.md", &skill_md("b", "B"))]);
    let (head, sha_url, next_url) = ("/api/repos/o/r/commits/HEAD", format!("/dl/o/r/tar.gz/{SHA}"), format!("/dl/o/r/tar.gz/{NEXT}"));
    let s = server(vec![(head, 200, SHA.into()), (&sha_url, 200, old), (&next_url, 200, new)]).await;
    let github = || GitHub::at(s.hosts.clone());

    let found = from_github(&github().unwrap(), "https://github.com/o/r").await.unwrap();
    for index in 0..2 {
        install(&p.store, &p.root, Scope::Project, &Pick::Found { token: found.token.clone(), index }).unwrap();
    }
    let commit = |name: &str| match view(&p.store, &p.root).installed.into_iter().find(|i| i.name == name).unwrap().source {
        Source::Github { commit, .. } => commit,
        other => panic!("{other:?}"),
    };
    assert_eq!(commit("a"), SHA);
    assert!(check_update(&p.store, github, &p.root, "a", Scope::Project).await.unwrap().is_none());

    s.answers.lock().unwrap()[0].2 = NEXT.into();
    // The repository moved on, but this skill is the same.
    assert!(check_update(&p.store, github, &p.root, "b", Scope::Project).await.unwrap().is_none());
    let found = check_update(&p.store, github, &p.root, "a", Scope::Project).await.unwrap().unwrap();
    let names: Vec<_> = found.changes.iter().map(|c| (c.path.as_str(), c.old_text.is_some(), c.new_text.is_some())).collect();
    assert_eq!(names, [("SKILL.md", true, true), ("added.md", false, true), ("gone.md", true, false)]);
    assert!(found.changes[0].old_text.as_ref().unwrap().contains("Old") && found.changes[0].new_text.as_ref().unwrap().contains("New"));
    assert_eq!(found.programs, ["x.py"]);
    assert_eq!(commit("a"), SHA, "checking changes nothing");

    assert!(update(&p.store, &p.root, "b", Scope::Project, &found.token).is_err());
    update(&p.store, &p.root, "a", Scope::Project, &found.token).unwrap();
    assert_eq!(commit("a"), NEXT);
    let text = detail(&p.store, &p.root, "a", Scope::Project).unwrap().text.unwrap();
    assert!(text.files[0].text.contains("New words") && text.files.iter().all(|f| f.path != "gone.md"));
    assert!(!p.root.join(".texo/skills/a/x.py").exists());
}

#[tokio::test]
async fn only_texo_and_github_skills_can_be_updated_and_texo_needs_no_network() {
    let p = place();
    let no_network = || -> Result<GitHub, String> { panic!("no request for this") };
    install(&p.store, &p.root, Scope::All, &Pick::Bundled { name: "plain-english".into() }).unwrap();
    assert!(check_update(&p.store, no_network, &p.root, "plain-english", Scope::All).await.unwrap().is_none());

    // As if an older Texo had installed it.
    let dir = p.tmp.path().join("data/skills/plain-english/SKILL.md");
    write(&dir, &skill_md("plain-english", "Older text"));
    let row = view(&p.store, &p.root).installed.remove(0);
    assert!(row.newer && row.state == State::Changed);
    let found = check_update(&p.store, no_network, &p.root, "plain-english", Scope::All).await.unwrap().unwrap();
    update(&p.store, &p.root, "plain-english", Scope::All, &found.token).unwrap();
    let row = view(&p.store, &p.root).installed.remove(0);
    assert!(!row.newer && row.state == State::On);

    let from = p.tmp.path().join("own");
    write(&from.join("SKILL.md"), &skill_md("own", "x"));
    let found = from_folder(&from).unwrap();
    install(&p.store, &p.root, Scope::Project, &Pick::Found { token: found.token, index: 0 }).unwrap();
    assert!(check_update(&p.store, no_network, &p.root, "own", Scope::Project).await.is_err());
}

#[test]
fn the_folders_for_another_engine_are_the_ones_that_are_on() {
    let p = place();
    assert!(enabled_dirs(&p.root).is_empty());
    add_for_test(&p.root, "mine", "x");
    write(&p.root.join(".texo/skills/theirs/SKILL.md"), &skill_md("theirs", "x"));
    assert_eq!(enabled_dirs(&p.root), [p.root.join(".texo").join("skills").join("mine")]);
}
