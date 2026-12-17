//! Makes a project from a single `.tex` file in a folder full of other
//! things (Desktop, Downloads, Documents): the file and what it uses are
//! copied into a new project folder, and nothing else. The originals are
//! never changed, and a copied paper is not trusted, like an imported one.
//!
//! What gets copied is named by the file, which may have come from anywhere,
//! so only kinds of files a paper uses are taken, never through an absolute
//! path and never through a link that leads somewhere else.

use std::fs;
use std::path::{Path, PathBuf};

use crate::bibinputs::{is_inside, normalize};
use crate::error::{AppError, AppResult};
use crate::project::{self, ProjectSummary, META_DIR};
use crate::texuses::{self, path_key, Follow, Sources};

const MAX_FILES: usize = 500;
const MAX_BYTES: u64 = 300 * 1024 * 1024;

/// Text, figures, data and listings. Build settings (`latexmkrc`) and programs aren't here.
const KINDS: &[&str] = &[
    "tex", "ltx", "sty", "cls", "bst", "bib", "bbl", "bbx", "cbx", "lbx", "def", "cfg", "clo", "fd", "tikz", "pgf", "pgfplots",
    "pdf", "png", "jpg", "jpeg", "eps", "ps", "svg", "txt", "csv", "tsv", "dat", "json", "xml", "yaml", "yml", "md", "py", "r", "m", "c", "h",
    "cpp", "java", "jl",
];

/// Whether `path`, which a document in `home` names, may be copied.
fn may_copy(home: &Path, path: &Path) -> bool {
    let kind = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !KINDS.contains(&kind.as_str()) || path.components().any(|c| c.as_os_str().eq_ignore_ascii_case(META_DIR)) {
        return false;
    }
    let shared = shared_folder(home, path);
    let (Ok(real), Ok(real_shared), Ok(rest)) = (path.canonicalize(), shared.canonicalize(), path.strip_prefix(&shared)) else { return false };
    if is_inside(home, path) {
        return real.starts_with(&real_shared);
    }
    // Outside the document's folder the name has to say exactly where it is.
    path_key(&real) == path_key(&real_shared.join(rest))
}

/// The deepest folder that holds both the folder `a` and the file `b`.
fn shared_folder(a: &Path, b: &Path) -> PathBuf {
    let folder = b.parent().unwrap_or(b);
    let same = |x: &std::path::Component, y: &std::path::Component| path_key(Path::new(x)) == path_key(Path::new(y));
    folder.components().zip(a.components()).take_while(|(x, y)| same(x, y)).map(|(x, _)| x).collect()
}

/// Copies `file` and what it uses into a new project in `projects`.
pub fn copy(file: &Path, projects: &Path) -> AppResult<ProjectSummary> {
    let file = normalize(file);
    let home = file.parent().map(Path::to_path_buf).unwrap_or_default();
    let allow = |p: &Path| may_copy(&home, p);
    let how = Follow { home: None, allow: &allow, bib_root: None, figures: true, preamble: true };
    let uses = texuses::follow(&file, &mut Sources::default(), &how);
    let mut files = uses.files;
    // Papers are often passed on with the finished bibliography instead of the .bib.
    let bbl = file.with_extension("bbl");
    if bbl.is_file() && may_copy(&home, &bbl) {
        files.push(bbl);
    }
    let bytes: u64 = files.iter().filter_map(|f| fs::metadata(f).ok()).map(|m| m.len()).sum();
    if uses.cut_short || files.len() > MAX_FILES || bytes > MAX_BYTES {
        return Err(AppError::msg(
            "This file uses too many other files to copy (over 500 files or 300 MB). Make a folder for the paper, move everything it needs into it, and open that folder.",
        ));
    }

    // `../figures/a.png` keeps working: the folder both are in becomes the project.
    let base = files.iter().fold(home, |base, f| shared_folder(&base, f));
    let name = file.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    fs::create_dir_all(projects)?;
    let target = project::unique_dir(projects, &name);
    let copy_all = || -> AppResult<()> {
        for from in &files {
            let dest = target.join(from.strip_prefix(&base).map_err(|e| AppError::msg(e.to_string()))?);
            fs::create_dir_all(dest.parent().unwrap_or(&target))?;
            fs::copy(from, &dest)?;
        }
        Ok(())
    };
    if let Err(e) = copy_all() {
        // Only ever the folder this call just created.
        let _ = fs::remove_dir_all(&target);
        return Err(match e {
            AppError::Io(io) => project::explain_io(io, false),
            other => other,
        });
    }
    let main = project::to_slash(file.strip_prefix(&base).unwrap_or(&file));
    let mut opened = project::open(&target, Some(&main), false)?;
    if !uses.refused.is_empty() {
        let shown: Vec<&str> = uses.refused.iter().take(5).map(String::as_str).collect();
        let more = if uses.refused.len() > shown.len() { " and more" } else { "" };
        opened.notices.push(format!(
            "Texo didn't copy {}{more}, because of where it is or what kind of file it is. Add it to the project yourself if the paper needs it.",
            shown.join(", ")
        ));
    }
    Ok(opened)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, name: &str, text: &str) {
        let path = dir.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn names(dir: &str) -> Vec<String> {
        project::list_files(Path::new(dir)).into_iter().filter(|f| !f.is_dir).map(|f| f.path).collect()
    }

    #[test]
    fn copies_a_paper_with_only_the_files_it_uses() {
        let tmp = tempfile::tempdir().unwrap();
        let desk = tmp.path().join("Desktop");
        let paper = "\\documentclass{river}\\usepackage{local/extra,amsmath}\\graphicspath{{pics/}}\n\\begin{document}\n\
                     \\input{parts/one}\\includegraphics[width=2cm]{map}\\bibliographystyle{mine}\\bibliography{refs}\n\\end{document}\n";
        write(&desk, "river.tex", paper);
        write(&desk, "river.cls", "\\LoadClass{article}");
        write(&desk, "river.bbl", "");
        write(&desk, "local/extra.sty", "\\RequirePackage{deeper}");
        write(&desk, "deeper.sty", "");
        write(&desk, "mine.bst", "");
        write(&desk, "parts/one.tex", "\\input{parts/two}\\lstinputlisting{code/run.py}");
        write(&desk, "parts/two.tex", "");
        write(&desk, "code/run.py", "");
        write(&desk, "pics/map.png", "png");
        write(&desk, "refs.bib", "");
        // Not the paper's.
        write(&desk, "letter.tex", "private");
        write(&desk, "pics/holiday.jpg", "private");
        write(&desk, ".latexmkrc", "system('x')");

        let projects = tmp.path().join("Projects");
        let made = copy(&desk.join("river.tex"), &projects).unwrap();
        assert_eq!(
            names(&made.path),
            ["code/run.py", "deeper.sty", "local/extra.sty", "mine.bst", "parts/one.tex", "parts/two.tex", "pics/map.png", "refs.bib", "river.bbl", "river.cls", "river.tex"]
        );
        assert_eq!((made.name.as_str(), made.main_document.as_deref()), ("river", Some("river.tex")));
        assert!(made.notices.is_empty(), "{:?}", made.notices);
        // The original is as it was, without a .texo folder beside it.
        assert_eq!(fs::read_to_string(desk.join("river.tex")).unwrap(), paper);
        assert!(!desk.join(META_DIR).exists());
        // A second copy doesn't touch the first.
        assert_ne!(copy(&desk.join("river.tex"), &projects).unwrap().path, made.path);
    }

    #[test]
    fn keeps_names_that_point_beside_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), "Desktop/note.tex", "\\documentclass{article}\\begin{document}\\input{../shared/intro}\\end{document}");
        write(tmp.path(), "shared/intro.tex", "Hi");
        write(tmp.path(), "shared/other.tex", "private");
        let made = copy(&tmp.path().join("Desktop/note.tex"), &tmp.path().join("Projects")).unwrap();
        assert_eq!(names(&made.path), ["Desktop/note.tex", "shared/intro.tex"]);
        assert_eq!(made.main_document.as_deref(), Some("Desktop/note.tex"));
    }

    #[test]
    fn never_takes_absolute_paths_programs_or_texo_files() {
        let tmp = tempfile::tempdir().unwrap();
        let secret = tmp.path().join("secret.tex");
        fs::write(&secret, "private").unwrap();
        let absolute = secret.to_string_lossy().replace('\\', "/");
        write(
            tmp.path(),
            "Desktop/bad.tex",
            &format!("\\documentclass{{article}}\\begin{{document}}\\input{{{absolute}}}\\input{{run.bat}}\\input{{latexmkrc}}\\input{{.texo/x}}\\input{{id_rsa}}\\end{{document}}"),
        );
        for name in ["run.bat", "latexmkrc", ".texo/x.tex", "id_rsa"] {
            write(&tmp.path().join("Desktop"), name, "private");
        }
        let made = copy(&tmp.path().join("Desktop/bad.tex"), &tmp.path().join("Projects")).unwrap();
        assert_eq!(names(&made.path), ["bad.tex"]);
        assert!(made.notices.iter().any(|n| n.contains("run.bat") && n.contains("didn't copy")), "{:?}", made.notices);
    }

    #[test]
    fn refuses_links_that_lead_away() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), "away/private.tex", "private");
        write(tmp.path(), "Desktop/link.tex", "\\documentclass{article}\\begin{document}\\input{door/private}\\input{../side/private}\\end{document}");
        let links = [tmp.path().join("Desktop").join("door"), tmp.path().join("side")];
        for link in &links {
            #[cfg(windows)]
            {
                // A junction needs no special rights, unlike a symbolic link.
                let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(tmp.path().join("away")).output().unwrap();
                assert!(made.status.success());
            }
            #[cfg(unix)]
            std::os::unix::fs::symlink(tmp.path().join("away"), link).unwrap();
        }
        let made = copy(&tmp.path().join("Desktop/link.tex"), &tmp.path().join("Projects")).unwrap();
        assert_eq!(names(&made.path), ["link.tex"]);
    }

    #[test]
    fn stops_at_too_many_files() {
        let tmp = tempfile::tempdir().unwrap();
        let mut body = String::from("\\documentclass{article}\\begin{document}");
        for i in 0..=MAX_FILES {
            write(tmp.path(), &format!("Desktop/p{i}.tex"), "");
            body.push_str(&format!("\\input{{p{i}}}"));
        }
        write(tmp.path(), "Desktop/big.tex", &body);
        assert!(copy(&tmp.path().join("Desktop/big.tex"), &tmp.path().join("Projects")).unwrap_err().to_string().contains("too many"));
        assert!(!tmp.path().join("Projects/big").exists());
    }
}
