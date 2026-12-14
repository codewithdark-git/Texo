//! Decides which document to build. A project can hold several: the paper, a
//! supplement, a poster. Compile builds the one the file in the editor
//! belongs to, so every part of Texo asks here instead of assuming the main
//! document.
//!
//! In order:
//! 1. the document the user pinned ("Always build this file");
//! 2. the file itself, when it is a complete document;
//! 3. the document its `% !TEX root = …` comment names;
//! 4. the document that pulls it in, however deep: the main document first,
//!    then the last one built, then the first by path;
//! 5. the project's main document.
//!
//! What Texo remembers about documents is in `.texo/documents.json`, beside
//! `project.json`: Texo 2.0 rewrites `project.json` without fields it doesn't
//! know, and never looks at this file.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::bibinputs::{is_inside, normalize};
use crate::error::{AppError, AppResult};
use crate::project::{self, Engine, ProjectMeta, META_DIR};
use crate::texuses::{self, path_key, Follow, Need, Sources, Uses};

const FILE_NAME: &str = "documents.json";

/// Contents of `.texo/documents.json`. Paths are project-relative with `/`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Documents {
    /// Built whatever file is open.
    pub pinned: Option<String>,
    pub last_built: Option<String>,
    /// The PDF Texo saved next to each document, so it only ever replaces its own.
    pub outputs: BTreeMap<String, String>,
}

pub fn read(root: &Path) -> Documents {
    std::fs::read(root.join(META_DIR).join(FILE_NAME)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Changes `documents.json`, writing it only when something changed.
pub fn update(root: &Path, change: impl FnOnce(&mut Documents)) -> AppResult<()> {
    let old = read(root);
    let mut new = old.clone();
    change(&mut new);
    if new != old {
        project::write_meta_file(root, FILE_NAME, serde_json::to_string_pretty(&new)?.as_bytes())?;
    }
    Ok(())
}

/// Pins a document, or unpins with `None`.
pub fn pin(root: &Path, file: Option<&str>) -> AppResult<()> {
    let pinned = match file {
        Some(f) => Some(usable(root, f).ok_or_else(|| AppError::msg("Texo can only build a .tex file in this project."))?),
        None => None,
    };
    update(root, |d| d.pinned = pinned)
}

/// Follows a renamed or moved file (or folder) so the pin stays on it.
pub fn renamed(root: &Path, from: &str, to: &str) -> AppResult<()> {
    let moved = |path: &str| match path.strip_prefix(from) {
        Some("") => Some(to.to_string()),
        Some(rest) if rest.starts_with('/') => Some(format!("{to}{rest}")),
        _ => None,
    };
    update(root, |d| {
        for slot in [&mut d.pinned, &mut d.last_built] {
            if let Some(new) = slot.as_deref().and_then(moved) {
                *slot = Some(new);
            }
        }
    })
}

fn is_latex(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("tex") || e.eq_ignore_ascii_case("ltx"))
}

/// `rel` as a file Texo may build: a LaTeX file really inside the project (a
/// linked folder could lead anywhere) and not in `.texo`.
fn usable(root: &Path, rel: &str) -> Option<String> {
    let path = crate::fsops::resolve(root, rel).ok()?;
    if !is_latex(&path) || !path.is_file() {
        return None;
    }
    let real = path.canonicalize().ok()?;
    real.starts_with(root.canonicalize().ok()?).then(|| project::to_slash(path.strip_prefix(root).unwrap_or(&path)))
}

/// The document to build for `file` (project-relative), or for the project
/// when no file is given. None when there is nothing to build.
pub fn find(root: &Path, main: Option<&str>, docs: &Documents, file: Option<&str>) -> Option<String> {
    if let Some(pinned) = docs.pinned.as_deref().and_then(|p| usable(root, p)) {
        return Some(pinned);
    }
    find_unpinned(root, main, docs, file)
}

/// [`find`] as if nothing were pinned.
pub fn find_unpinned(root: &Path, main: Option<&str>, docs: &Documents, file: Option<&str>) -> Option<String> {
    let path = file.and_then(|f| crate::fsops::resolve(root, f).ok()).filter(|p| p.is_file());
    let found = path.and_then(|path| {
        let mut search = Search { root, main, last_built: docs.last_built.as_deref(), sources: Sources::default(), files: None };
        search.document_of(&normalize(&path), &mut HashSet::new())
    });
    found.and_then(|d| usable(root, &d)).or_else(|| main.map(str::to_string))
}

struct Search<'a> {
    root: &'a Path,
    main: Option<&'a str>,
    last_built: Option<&'a str>,
    sources: Sources,
    /// Every `.tex` file in the project, listed once when first needed.
    files: Option<Vec<String>>,
}

impl Search<'_> {
    fn files(&mut self) -> Vec<String> {
        let root = self.root;
        self.files
            .get_or_insert_with(|| {
                let mut files = project::tex_files(root);
                files.sort_by_key(|f| f.to_lowercase());
                files
            })
            .clone()
    }

    fn uses(&mut self, document: &str, file: &Path) -> Uses {
        self.uses_from(document, None, file)
    }

    /// What `part` pulls in when TeX runs in the folder `home`. Figures are
    /// only looked up, which is slower, when `file` is one.
    fn uses_from(&mut self, part: &str, home: Option<&Path>, file: &Path) -> Uses {
        let root = self.root;
        let allow = |p: &Path| is_inside(root, p) && !is_inside(&root.join(META_DIR), p);
        let how = Follow { home, allow: &allow, bib_root: Some(root), figures: !is_latex(file), preamble: false };
        texuses::follow(&root.join(part), &mut self.sources, &how)
    }

    /// Whether a file starts a document: `\begin{document}`, and a
    /// `\documentclass` in it or in a preamble file it pulls in.
    fn is_document(&mut self, rel: &str) -> bool {
        let path = self.root.join(rel);
        match self.sources.read(&path) {
            Some(src) if src.has_begin => src.has_class || self.uses(rel, &path).has_class,
            _ => false,
        }
    }

    /// `path` the way the project's file list spells it.
    fn spelled(&mut self, path: &Path) -> Option<String> {
        let rel = path.strip_prefix(self.root).ok().map(project::to_slash)?;
        let key = path_key(Path::new(&rel));
        Some(self.files().into_iter().find(|f| path_key(Path::new(f)) == key).unwrap_or(rel))
    }

    /// The file `% !TEX root = name` in `from` names, if Texo may build it.
    fn magic_root(&mut self, from: &Path, name: &str) -> Option<PathBuf> {
        let name = name.replace('\\', "/");
        let folder = from.parent()?;
        [name.clone(), format!("{name}.tex")].iter().find_map(|n| {
            let path = normalize(&folder.join(n));
            let rel = path.strip_prefix(self.root).ok().map(project::to_slash)?;
            usable(self.root, &rel).map(|_| path)
        })
    }

    /// The document reached by root comments alone, from one file to the next.
    fn rooted_document(&mut self, file: &Path) -> Option<String> {
        let (mut at, mut seen) = (file.to_path_buf(), HashSet::new());
        while seen.insert(path_key(&at)) {
            let name = self.sources.read(&at)?.root.clone()?;
            at = self.magic_root(&at, &name)?;
            let rel = project::to_slash(at.strip_prefix(self.root).ok()?);
            if self.is_document(&rel) {
                return self.spelled(&at);
            }
        }
        None
    }

    /// `seen` ends chains of root comments that lead back to themselves.
    fn document_of(&mut self, path: &Path, seen: &mut HashSet<String>) -> Option<String> {
        if !seen.insert(path_key(path)) {
            return None;
        }
        if let Some(main) = self.main.filter(|m| path_key(&normalize(&self.root.join(m))) == path_key(path)) {
            return Some(main.to_string());
        }
        if is_latex(path) {
            let rel = project::to_slash(path.strip_prefix(self.root).ok()?);
            if self.is_document(&rel) {
                return self.spelled(path);
            }
            let magic = self.sources.read(path).and_then(|s| s.root.clone());
            if let Some(target) = magic.and_then(|name| self.magic_root(path, &name)) {
                if let Some(found) = self.document_of(&target, seen) {
                    return Some(found);
                }
            }
        }
        if let Some(main) = self.main {
            if self.uses(main, path).contains(path) {
                return Some(main.to_string());
            }
        }
        let files = self.files();
        let mut parents = Vec::new();
        // Chapters no document visibly includes, but whose comment says where they go.
        let mut rooted = Vec::new();
        for file in files {
            if self.is_document(&file) {
                if self.uses(&file, path).contains(path) {
                    parents.push(file);
                }
            } else if self.sources.read(&self.root.join(&file)).is_some_and(|s| s.root.is_some()) {
                rooted.push(file);
            }
        }
        if let Some(last) = self.last_built.filter(|l| parents.iter().any(|p| p == l)) {
            return Some(last.to_string());
        }
        if !parents.is_empty() {
            return Some(parents.swap_remove(0));
        }
        rooted.into_iter().find_map(|file| {
            let document = self.rooted_document(&normalize(&self.root.join(&file)))?;
            let home = self.root.join(&document).parent().map(Path::to_path_buf);
            self.uses_from(&file, home.as_deref(), path).contains(path).then_some(document)
        })
    }
}

/// The engine to build a document with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    pub engine: Engine,
    /// The document asks for this engine; another one won't do.
    pub required: bool,
}

/// Picks a document's engine:
/// 1. its own `% !TEX program = …` comment (pdflatex, xelatex or lualatex);
/// 2. packages that only work in some engines. fontspec, unicode-math and
///    polyglossia run in XeLaTeX and LuaLaTeX, so a project set to either
///    keeps its setting and otherwise XeLaTeX is used; luacode and its
///    relatives need LuaLaTeX;
/// 3. the project's setting, which therefore always holds for a document that
///    doesn't ask for anything else.
pub fn plan(root: &Path, document: &str, setting: Engine) -> Plan {
    let path = root.join(document);
    let mut sources = Sources::default();
    if let Some(engine) = sources.read(&path).and_then(|s| s.program) {
        return Plan { engine, required: true };
    }
    let allow = |p: &Path| is_inside(root, p) && !is_inside(&root.join(META_DIR), p);
    let how = Follow { home: None, allow: &allow, bib_root: None, figures: false, preamble: true };
    match texuses::follow(&path, &mut sources, &how).need {
        Need::Any => Plan { engine: setting, required: false },
        // LuaLaTeX by choice, not by need: Tectonic may stand in for it.
        Need::Unicode if setting == Engine::Lualatex => Plan { engine: setting, required: false },
        Need::Unicode | Need::Xelatex => Plan { engine: Engine::Xelatex, required: true },
        Need::Lualatex => Plan { engine: Engine::Lualatex, required: true },
    }
}

/// What the UI shows about the document a file belongs to.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub document: Option<String>,
    /// The document the user pinned, while it still exists.
    pub pinned: Option<String>,
    /// The engine it will be built with.
    pub engine: Engine,
    /// The engine is the document's choice, not the project's setting.
    pub engine_required: bool,
    /// The document the file is part of, which a pin doesn't change.
    pub part_of: Option<String>,
    pub built: Option<BuiltPdf>,
}

/// A document's PDF from an earlier build.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltPdf {
    pub path: String,
    /// When it was built, in milliseconds since 1970.
    pub at: u64,
}

pub fn target(root: &Path, meta: &ProjectMeta, file: Option<&str>) -> Target {
    let docs = read(root);
    let document = find(root, meta.main_document.as_deref(), &docs, file);
    let plan = document.as_deref().map(|d| plan(root, d, meta.engine));
    let built = document.as_deref().and_then(|d| {
        let pdf = crate::compile::built_file(root, d, "pdf");
        let at = std::fs::metadata(&pdf).and_then(|m| m.modified()).ok()?;
        let at = at.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
        Some(BuiltPdf { path: pdf.to_string_lossy().into_owned(), at })
    });
    let pinned = docs.pinned.as_deref().and_then(|p| usable(root, p));
    let part_of = match &pinned {
        Some(_) => find_unpinned(root, meta.main_document.as_deref(), &docs, file),
        None => document.clone(),
    };
    Target {
        pinned,
        part_of,
        engine: plan.map_or(meta.engine, |p| p.engine),
        engine_required: plan.is_some_and(|p| p.required),
        document,
        built,
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        dir
    }

    /// A complete document with `body`.
    fn doc(body: &str) -> String {
        format!("\\documentclass{{article}}\n\\begin{{document}}\n{body}\n\\end{{document}}\n")
    }

    fn found(dir: &tempfile::TempDir, docs: &Documents, file: &str) -> Option<String> {
        find(dir.path(), Some("main.tex"), docs, Some(file))
    }

    #[test]
    fn a_complete_file_builds_itself_and_a_chapter_its_document() {
        let dir = project(&[
            ("main.tex", &doc("\\input{chapters/one}\\includeonly{chapters/two}\\include{chapters/two}")),
            ("chapters/one.tex", "One \\input{chapters/deep/part}"),
            ("chapters/two.tex", "Two"),
            ("chapters/deep/part.tex", "Part"),
            ("poster.tex", &doc("\\import{boxes/}{left}\\subfile{boxes/right.tex}\\includegraphics{pics/star}\\bibliography{stars}")),
            ("boxes/left.tex", "\\subimport{inner/}{more}"),
            ("boxes/inner/more.tex", "More"),
            ("boxes/right.tex", "\\documentclass[../poster]{subfiles}\\begin{document}R\\end{document}"),
            ("pics/star.png", ""),
            ("stars.bib", ""),
            ("loose.tex", "Nobody includes this. % \\documentclass{article} \\begin{document}"),
            ("example.tex", "\\begin{verbatim}\n\\documentclass{article}\n\\begin{document}\n\\end{verbatim}"),
        ]);
        let docs = Documents::default();
        for (file, document) in [
            ("main.tex", "main.tex"),
            ("poster.tex", "poster.tex"),
            ("chapters/one.tex", "main.tex"),
            ("chapters/two.tex", "main.tex"),
            ("chapters/deep/part.tex", "main.tex"),
            ("boxes/left.tex", "poster.tex"),
            ("boxes/inner/more.tex", "poster.tex"),
            ("pics/star.png", "poster.tex"),
            ("stars.bib", "poster.tex"),
            // A subfile is a complete document of its own.
            ("boxes/right.tex", "boxes/right.tex"),
            // Nothing uses these, and only a comment or an example looks like a document.
            ("loose.tex", "main.tex"),
            ("example.tex", "main.tex"),
            ("gone.tex", "main.tex"),
        ] {
            assert_eq!(found(&dir, &docs, file).as_deref(), Some(document), "{file}");
        }
        assert_eq!(find(dir.path(), Some("main.tex"), &docs, None).as_deref(), Some("main.tex"));
        assert_eq!(find(dir.path(), None, &docs, Some("loose.tex")), None);
    }

    #[test]
    fn a_class_in_a_preamble_file_still_makes_a_document() {
        let dir = project(&[
            ("main.tex", &doc("")),
            ("talk.tex", "\\input{setup}\\begin{document}Hi\\end{document}"),
            ("setup.tex", "\\documentclass{beamer}"),
        ]);
        assert_eq!(found(&dir, &Documents::default(), "talk.tex").as_deref(), Some("talk.tex"));
        assert_eq!(found(&dir, &Documents::default(), "setup.tex").as_deref(), Some("talk.tex"));
    }

    #[test]
    fn files_that_include_each_other_end() {
        let dir = project(&[
            ("main.tex", &doc("")),
            ("book.tex", &doc("\\input{a}")),
            ("a.tex", "\\input{b}\\input{a}"),
            ("b.tex", "\\input{a}\\input{book}"),
            ("x.tex", "% !TEX root = y.tex\n"),
            ("y.tex", "% !TEX root = x.tex\n"),
        ]);
        assert_eq!(found(&dir, &Documents::default(), "b.tex").as_deref(), Some("book.tex"));
        assert_eq!(found(&dir, &Documents::default(), "x.tex").as_deref(), Some("main.tex"));
    }

    #[test]
    fn several_parents_prefer_main_then_the_last_built_then_the_first() {
        let with_shared = doc("\\input{shared}");
        let dir = project(&[("main.tex", &doc("")), ("b.tex", &with_shared), ("a.tex", &with_shared), ("c.tex", &with_shared), ("shared.tex", "S")]);
        let mut docs = Documents::default();
        assert_eq!(found(&dir, &docs, "shared.tex").as_deref(), Some("a.tex"));
        docs.last_built = Some("c.tex".into());
        assert_eq!(found(&dir, &docs, "shared.tex").as_deref(), Some("c.tex"));
        fs::write(dir.path().join("main.tex"), &with_shared).unwrap();
        assert_eq!(found(&dir, &docs, "shared.tex").as_deref(), Some("main.tex"));
    }

    #[test]
    fn a_pin_wins_until_its_file_is_gone() {
        let dir = project(&[("main.tex", &doc("")), ("poster.tex", &doc("")), ("fig.png", "")]);
        pin(dir.path(), Some("poster.tex")).unwrap();
        assert_eq!(found(&dir, &read(dir.path()), "main.tex").as_deref(), Some("poster.tex"));
        for bad in ["fig.png", "../poster.tex", ".texo/x.tex", "gone.tex"] {
            assert!(pin(dir.path(), Some(bad)).is_err(), "{bad}");
        }
        // A rename keeps it, also of a folder.
        fs::create_dir(dir.path().join("posters")).unwrap();
        fs::rename(dir.path().join("poster.tex"), dir.path().join("posters/p.tex")).unwrap();
        renamed(dir.path(), "poster.tex", "posters/p.tex").unwrap();
        assert_eq!(read(dir.path()).pinned.as_deref(), Some("posters/p.tex"));
        fs::rename(dir.path().join("posters"), dir.path().join("boards")).unwrap();
        renamed(dir.path(), "posters", "boards").unwrap();
        assert_eq!(found(&dir, &read(dir.path()), "main.tex").as_deref(), Some("boards/p.tex"));
        fs::remove_file(dir.path().join("boards/p.tex")).unwrap();
        assert_eq!(found(&dir, &read(dir.path()), "main.tex").as_deref(), Some("main.tex"));
        pin(dir.path(), None).unwrap();
        assert_eq!(read(dir.path()).pinned, None);
    }

    #[test]
    fn a_root_comment_names_the_document_but_never_one_outside() {
        let dir = project(&[
            ("p/main.tex", &doc("")),
            ("p/thesis.tex", &doc("\\input{\\chapterdir/one}")),
            ("p/ch/one.tex", "% !TeX root = ../thesis\nOne \\input{ch/note}"),
            ("p/ch/note.tex", "Note"),
            ("p/ch/chain.tex", "% !TEX root = one.tex\n"),
            ("p/ch/out.tex", "% !TEX root = ../../outside.tex\n"),
            ("p/ch/hidden.tex", "% !TEX root = ../.texo/x.tex\n"),
            ("p/ch/other.tex", "% !TEX root = ../run.bat\n"),
            ("p/.texo/x.tex", &doc("")),
            ("p/run.bat", ""),
            ("outside.tex", &doc("")),
        ]);
        let root = dir.path().join("p");
        let of = |file: &str| find(&root, Some("main.tex"), &Documents::default(), Some(file));
        for file in ["ch/one.tex", "ch/chain.tex", "ch/note.tex"] {
            assert_eq!(of(file).as_deref(), Some("thesis.tex"), "{file}");
        }
        for file in ["ch/out.tex", "ch/hidden.tex", "ch/other.tex"] {
            assert_eq!(of(file).as_deref(), Some("main.tex"), "{file}");
        }
        assert_eq!(of("../outside.tex").as_deref(), Some("main.tex"));
    }

    #[test]
    fn the_engine_follows_the_document_then_the_project() {
        let dir = project(&[
            ("plain.tex", &doc("")),
            ("magic.tex", &format!("% !TEX TS-program = lualatex\n{}", doc(""))),
            ("fonts.tex", "\\documentclass{article}\\input{style/setup}\\begin{document}x\\end{document}"),
            ("style/setup.tex", "\\usepackage{mine}"),
            ("mine.sty", "\\RequirePackage{fontspec}"),
            ("lua.tex", "\\documentclass{article}\\usepackage{luacode}\\begin{document}x\\end{document}"),
            ("part.tex", "\\documentclass[fonts]{subfiles}\\begin{document}x\\end{document}"),
            ("evil.tex", &format!("% !TEX program = ../evil.exe\n{}", doc(""))),
        ]);
        let engine = |file: &str, setting: Engine| {
            let p = plan(dir.path(), file, setting);
            (p.engine, p.required)
        };
        use Engine::*;
        for setting in [Pdflatex, Xelatex, Lualatex] {
            assert_eq!(engine("plain.tex", setting), (setting, false));
            assert_eq!(engine("evil.tex", setting), (setting, false));
            assert_eq!(engine("magic.tex", setting), (Lualatex, true));
            assert_eq!(engine("lua.tex", setting), (Lualatex, true));
        }
        for file in ["fonts.tex", "part.tex"] {
            assert_eq!(engine(file, Pdflatex), (Xelatex, true), "{file}");
            assert_eq!(engine(file, Lualatex), (Lualatex, false), "{file}");
        }
    }
}
