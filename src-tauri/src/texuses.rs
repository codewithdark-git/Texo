//! Reads what a `.tex` file says about itself (does it start a document, which
//! engine does it need, its `% !TEX` comments) and follows the files it uses:
//! chapters, figures, bibliographies and local packages.
//!
//! [`crate::document`] uses this to find the document a file belongs to, and
//! [`crate::lonetex`] to copy a single paper with everything it needs. Nothing
//! here runs TeX, so names built from macros (`\input{\dir/intro}`) can't be
//! followed.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;

use crate::bibinputs::{normalize, read_text};
use crate::project::Engine;

/// Most files followed from one document, so a huge or self-including project
/// can't stall anything.
pub const MAX_FOLLOWED: usize = 2000;
/// `% !TEX` comments count only near the top, as in other editors.
const MAGIC_LINES: usize = 40;

/// Environments whose text TeX doesn't run, so `\documentclass` in them is only an example.
const VERBATIM: [&str; 12] = [
    "verbatim", "Verbatim", "BVerbatim", "LVerbatim", "SaveVerbatim", "VerbatimOut", "lstlisting", "minted", "comment",
    "filecontents", "tcblisting", "alltt",
];

const FIGURE_ENDINGS: [&str; 9] = ["", ".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg", ".PDF", ".PNG"];

/// The engine a document can't do without.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Need {
    #[default]
    Any,
    /// XeLaTeX or LuaLaTeX (fontspec and friends).
    Unicode,
    Xelatex,
    Lualatex,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Tex,
    /// The main file a `subfiles` chapter takes its preamble from. The chapter
    /// needs it, but the main file's other chapters aren't part of it.
    Preamble,
    Package,
    Class,
    BibStyle,
    Bib,
    Figure,
    /// Data and listings: `\lstinputlisting{…}`, `\addplot table {…}`.
    Data,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Pull {
    kind: Kind,
    name: String,
    /// `\import{dir}{file}`: the folder.
    folder: Option<String>,
    /// Looked up from the including file's folder first (`\subimport`, `\subfile`).
    near: bool,
}

/// What one file's text says.
#[derive(Debug, Default)]
pub struct Source {
    pub has_class: bool,
    pub has_begin: bool,
    /// `% !TEX root = …`, as written.
    pub root: Option<String>,
    /// `% !TEX program = …`, when it names an engine Texo knows. Anything else
    /// is ignored: the comment picks from a fixed list and is never run.
    pub program: Option<Engine>,
    need: Need,
    pulls: Vec<Pull>,
    figure_folders: Vec<String>,
}

/// `text` without comments, verbatim environments and `\verb`.
fn visible(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut skipping: Option<String> = None;
    for line in text.lines() {
        let mut rest = line;
        'line: loop {
            if let Some(end) = &skipping {
                match rest.find(end.as_str()) {
                    Some(at) => {
                        rest = &rest[at + end.len()..];
                        skipping = None;
                    }
                    None => break 'line,
                }
            }
            let mut i = 0;
            while i < rest.len() {
                let tail = &rest[i..];
                let c = tail.chars().next().unwrap_or(' ');
                if c == '%' {
                    break 'line;
                }
                if c != '\\' {
                    out.push(c);
                    i += c.len_utf8();
                    continue;
                }
                let name = command_name(tail);
                if name.is_empty() {
                    // `\%`, `\\`: the next character is taken as it is.
                    let len = 1 + tail[1..].chars().next().map_or(0, char::len_utf8);
                    out.push_str(&tail[..len]);
                    i += len;
                    continue;
                }
                let after = &tail[1 + name.len()..];
                if matches!(name, "verb" | "lstinline" | "Verb") {
                    let body = after.strip_prefix('*').unwrap_or(after);
                    let body = if name == "verb" { body } else { optional(body).1 };
                    let open = body.chars().next();
                    if let Some(open) = open.filter(|c| !c.is_whitespace()) {
                        let close = if open == '{' { '}' } else { open };
                        let inner = &body[open.len_utf8()..];
                        let used = inner.find(close).map_or(inner.len(), |e| e + close.len_utf8());
                        i = rest.len() - (inner.len() - used);
                        continue;
                    }
                }
                if name == "begin" {
                    if let Some((env, after)) = braced(after) {
                        if VERBATIM.contains(&env.trim_end_matches('*')) {
                            skipping = Some(format!("\\end{{{env}}}"));
                            rest = after;
                            continue 'line;
                        }
                    }
                }
                out.push('\\');
                out.push_str(name);
                i += 1 + name.len();
            }
            break;
        }
        out.push('\n');
    }
    out
}

/// The letters after the backslash `s` starts with.
fn command_name(s: &str) -> &str {
    let rest = &s[1..];
    let end = rest.find(|c: char| !c.is_ascii_alphabetic() && c != '@').unwrap_or(rest.len());
    &rest[..end]
}

/// The `[…]` at the start of `s`, if any, and what follows.
fn optional(s: &str) -> (Option<&str>, &str) {
    let t = s.trim_start();
    if !t.starts_with('[') {
        return (None, s);
    }
    let mut depth = 0;
    for (i, c) in t.char_indices().skip(1) {
        match c {
            '{' => depth += 1,
            '}' => depth -= 1,
            ']' if depth <= 0 => return (Some(&t[1..i]), &t[i + 1..]),
            _ => {}
        }
    }
    (None, s)
}

/// The `{…}` at the start of `s`, if any, and what follows.
fn braced(s: &str) -> Option<(&str, &str)> {
    let rest = s.trim_start().strip_prefix('{')?;
    let mut depth = 1;
    for (i, c) in rest.char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some((&rest[..i], &rest[i + 1..]));
                }
            }
            _ => {}
        }
    }
    None
}

/// A file name Texo can look up: not a macro, a macro argument or a web address.
fn plain_name(name: &str) -> Option<String> {
    let name = name.trim().trim_matches('"').trim();
    let odd = name.is_empty() || name.contains(['\\', '#', '{', '}', '\n']) || name.contains("://");
    (!odd).then(|| name.to_string())
}

fn package_need(name: &str) -> Need {
    match name {
        "fontspec" | "unicode-math" | "polyglossia" | "xltxtra" | "xunicode" => Need::Unicode,
        "mathspec" | "xeCJK" | "bidi" => Need::Xelatex,
        "luacode" | "luatexbase" | "luaotfload" | "luamplib" | "lua-ul" | "luacolor" | "luatexja" | "luatexja-fontspec" => Need::Lualatex,
        _ => Need::Any,
    }
}

/// The engine a `% !TEX program` value names.
fn known_engine(value: &str) -> Option<Engine> {
    match value.to_ascii_lowercase().as_str() {
        "pdflatex" => Some(Engine::Pdflatex),
        "xelatex" => Some(Engine::Xelatex),
        "lualatex" => Some(Engine::Lualatex),
        _ => None,
    }
}

/// Reads `% !TEX key = value` comments (any case, `TS-` prefix allowed).
fn read_magic(text: &str, out: &mut Source) {
    for line in text.trim_start_matches('\u{feff}').lines().take(MAGIC_LINES) {
        let line = line.trim();
        let Some(rest) = line.strip_prefix('%') else { continue };
        let Some(rest) = rest.trim_start_matches('%').trim_start().strip_prefix('!') else { continue };
        let rest = rest.trim_start();
        if !rest.get(..3).is_some_and(|t| t.eq_ignore_ascii_case("tex")) {
            continue;
        }
        let Some((key, value)) = rest[3..].split_once('=') else { continue };
        let key = key.trim().to_ascii_lowercase();
        let value = value.trim().trim_matches('"').trim();
        match key.as_str() {
            "root" if out.root.is_none() && !value.is_empty() => out.root = Some(value.to_string()),
            "program" | "ts-program" if out.program.is_none() => out.program = known_engine(value),
            _ => {}
        }
    }
}

pub fn parse(text: &str) -> Source {
    let mut src = Source::default();
    read_magic(text, &mut src);
    let text = visible(text);
    // A file that checks which engine runs it works with more than one.
    let mut adapts = text.contains("sys_if_engine");
    let mut need = Need::Any;
    let mut rest = text.as_str();
    while let Some(at) = rest.find('\\') {
        let tail = &rest[at..];
        let name = command_name(tail);
        if name.is_empty() {
            let len = 1 + tail[1..].chars().next().map_or(0, char::len_utf8);
            rest = &tail[len..];
            continue;
        }
        let after = &tail[1 + name.len()..];
        rest = after;
        let star = after.strip_prefix('*').unwrap_or(after);
        let (option, args) = optional(star);
        let mut pull = |kind: Kind, name: &str, folder: Option<String>, near: bool| {
            if let Some(name) = plain_name(name) {
                src.pulls.push(Pull { kind, name, folder, near });
            }
        };
        match name {
            "documentclass" | "documentstyle" => {
                src.has_class = true;
                let Some((class, _)) = braced(args) else { continue };
                if class.trim() == "subfiles" {
                    pull(Kind::Preamble, option.unwrap_or_default(), None, true);
                }
                pull(Kind::Class, class, None, false);
            }
            "LoadClass" | "LoadClassWithOptions" => {
                if let Some((class, _)) = braced(args) {
                    pull(Kind::Class, class, None, false);
                }
            }
            "begin" if braced(after).is_some_and(|(env, _)| env == "document") => src.has_begin = true,
            // TeX stops reading here.
            "end" if braced(after).is_some_and(|(env, _)| env == "document") => break,
            "usepackage" | "RequirePackage" | "RequirePackageWithOptions" => {
                let Some((list, _)) = braced(args) else { continue };
                for package in list.split(',').map(str::trim) {
                    need = need.max(package_need(package));
                    pull(Kind::Package, package, None, false);
                }
            }
            "RequireLuaTeX" | "directlua" | "luaexec" | "luadirect" => need = Need::Lualatex,
            "RequireXeTeX" => need = need.max(Need::Xelatex),
            "RequireTUTeX" => need = need.max(Need::Unicode),
            "ifxetex" | "ifXeTeX" | "ifluatex" | "ifLuaTeX" | "ifpdftex" | "ifPDFTeX" | "iftutex" | "ifTUTeX" => adapts = true,
            "input" => match braced(after) {
                Some((name, _)) => pull(Kind::Tex, name, None, false),
                // Plain TeX's `\input intro` ends at the next space.
                None if after.starts_with(' ') => pull(Kind::Tex, after.split_whitespace().next().unwrap_or_default(), None, false),
                None => {}
            },
            "include" | "InputIfFileExists" | "includestandalone" => {
                if let Some((name, _)) = braced(args) {
                    pull(Kind::Tex, name, None, false);
                }
            }
            "subfile" | "subfileinclude" => {
                if let Some((name, _)) = braced(args) {
                    pull(Kind::Tex, name, None, true);
                }
            }
            "import" | "inputfrom" | "includefrom" | "subimport" | "subinputfrom" | "subincludefrom" => {
                let Some((folder, more)) = braced(star) else { continue };
                let Some((name, _)) = braced(more) else { continue };
                let folder = if folder.trim().is_empty() { Some(".".to_string()) } else { plain_name(folder) };
                if folder.is_some() {
                    pull(Kind::Tex, name, folder, name_is_sub(tail));
                }
            }
            "bibliography" | "nobibliography" => {
                let Some((list, _)) = braced(args) else { continue };
                list.split(',').for_each(|b| pull(Kind::Bib, b, None, false));
            }
            "addbibresource" | "addglobalbib" | "addsectionbib" => {
                if let Some((bib, _)) = braced(args) {
                    pull(Kind::Bib, bib, None, false);
                }
            }
            "bibliographystyle" => {
                if let Some((style, _)) = braced(args) {
                    pull(Kind::BibStyle, style, None, false);
                }
            }
            "includegraphics" | "includesvg" | "includepdf" | "pgfimage" => {
                // `\includegraphics[..][..]{x}` is the old form.
                if let Some((figure, _)) = braced(optional(args).1) {
                    pull(Kind::Figure, figure, None, false);
                }
            }
            "graphicspath" | "svgpath" => {
                let Some((mut list, _)) = braced(after) else { continue };
                while let Some((folder, more)) = braced(list) {
                    src.figure_folders.extend(plain_name(folder));
                    list = more;
                }
            }
            "lstinputlisting" | "verbatiminput" | "VerbatimInput" | "pgfplotstableread" | "csvreader" | "csvautotabular" => {
                if let Some((file, _)) = braced(args) {
                    pull(Kind::Data, file, None, false);
                }
            }
            "inputminted" | "DTLloaddb" => {
                if let Some((file, _)) = braced(args).and_then(|(_, more)| braced(more)) {
                    pull(Kind::Data, file, None, false);
                }
            }
            "addplot" => {
                let plot = &after[..after.find(';').unwrap_or(after.len())];
                if let Some(at) = plot.find("table") {
                    if let Some((file, _)) = braced(optional(&plot[at + "table".len()..]).1) {
                        pull(Kind::Data, file, None, false);
                    }
                }
            }
            _ => {}
        }
    }
    src.need = if adapts { Need::Any } else { need };
    src
}

/// `\subimport` and its relatives look from the including file's folder.
fn name_is_sub(command: &str) -> bool {
    command_name(command).starts_with("sub")
}

/// A path as a map key: Windows file names ignore case.
pub fn path_key(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// Parsed files, read once each while several documents are followed.
#[derive(Default)]
pub struct Sources(HashMap<String, Option<Rc<Source>>>);

impl Sources {
    pub fn read(&mut self, path: &Path) -> Option<Rc<Source>> {
        self.0.entry(path_key(path)).or_insert_with(|| read_text(path).map(|t| Rc::new(parse(&t)))).clone()
    }
}

/// How far to follow a document.
pub struct Follow<'a> {
    /// The folder TeX runs in, when it isn't the file's own.
    pub home: Option<&'a Path>,
    /// Decides whether a file that exists may be used at all.
    pub allow: &'a dyn Fn(&Path) -> bool,
    /// BibTeX also looks for databases here (the project folder).
    pub bib_root: Option<&'a Path>,
    /// Look up figures and data files too.
    pub figures: bool,
    /// Follow a `subfiles` chapter to the main file it takes its preamble from.
    pub preamble: bool,
}

/// The files a document uses.
#[derive(Debug, Default)]
pub struct Uses {
    /// Absolute, without `..`; the document itself first.
    pub files: Vec<PathBuf>,
    pub need: Need,
    /// Some file of the document has `\documentclass`.
    pub has_class: bool,
    /// Files that exist but that [`Follow::allow`] turned down, as the document names them.
    pub refused: Vec<String>,
    /// More than [`MAX_FOLLOWED`] files: the rest is missing here.
    pub cut_short: bool,
}

impl Uses {
    pub fn contains(&self, path: &Path) -> bool {
        let key = path_key(path);
        self.files.iter().any(|f| path_key(f) == key)
    }
}

struct Walk<'a, 'b> {
    follow: &'a Follow<'b>,
    uses: Uses,
    seen: HashSet<String>,
}

impl Walk<'_, '_> {
    /// The first of `names` that exists in `folders`, if it may be used.
    fn find(&mut self, folders: &[PathBuf], names: &[String]) -> Option<PathBuf> {
        for folder in folders {
            for name in names {
                let absolute = Path::new(name).is_absolute() || name.starts_with(['/', '~']);
                if absolute {
                    if Path::new(name).is_file() && !self.uses.refused.contains(name) {
                        self.uses.refused.push(name.clone());
                    }
                    continue;
                }
                let path = normalize(&folder.join(name));
                if !path.is_file() {
                    continue;
                }
                if (self.follow.allow)(&path) {
                    return Some(path);
                }
                if !self.uses.refused.contains(name) {
                    self.uses.refused.push(name.clone());
                }
                return None;
            }
        }
        None
    }

    /// Adds a file; false when it was there already or there is no room.
    fn add(&mut self, path: &Path) -> bool {
        if self.seen.contains(&path_key(path)) {
            return false;
        }
        if self.uses.files.len() >= MAX_FOLLOWED {
            self.uses.cut_short = true;
            return false;
        }
        self.seen.insert(path_key(path));
        self.uses.files.push(path.to_path_buf());
        true
    }
}

fn with_ending(name: &str, ending: &str) -> Vec<String> {
    if name.to_ascii_lowercase().ends_with(ending) {
        vec![name.to_string()]
    } else {
        vec![format!("{name}{ending}"), name.to_string()]
    }
}

/// Follows `document` (absolute) through everything it uses.
///
/// TeX runs in the document's folder and looks names up from there; `\subfile`,
/// `\subimport` and files they brought in look next to themselves first.
pub fn follow(document: &Path, sources: &mut Sources, how: &Follow) -> Uses {
    let document = normalize(document);
    let home = how.home.or(document.parent()).map(Path::to_path_buf).unwrap_or_default();
    let mut walk = Walk { follow: how, uses: Uses::default(), seen: HashSet::new() };
    walk.add(&document);
    let mut figure_folders: Vec<PathBuf> = Vec::new();
    let mut figures: Vec<(PathBuf, String)> = Vec::new();
    // (file, whether names in it are looked up beside it first, whether it is part of the text)
    let mut queue = vec![(document, false, true)];
    while let Some((file, near, in_text)) = queue.pop() {
        let Some(src) = sources.read(&file) else { continue };
        let here = file.parent().map(Path::to_path_buf).unwrap_or_default();
        let dirs = |near: bool| if near { [here.clone(), home.clone()] } else { [home.clone(), here.clone()] };
        walk.uses.need = walk.uses.need.max(src.need);
        walk.uses.has_class |= in_text && src.has_class;
        figure_folders.extend(src.figure_folders.iter().map(|f| home.join(f)));
        let mut next = Vec::new();
        for pull in &src.pulls {
            let near = near || pull.near;
            match pull.kind {
                Kind::Tex | Kind::Preamble => {
                    if pull.kind == Kind::Preamble && !how.preamble {
                        continue;
                    }
                    let mut folders = dirs(near).to_vec();
                    if let Some(sub) = &pull.folder {
                        folders.iter_mut().for_each(|f| *f = f.join(sub));
                    }
                    let Some(found) = walk.find(&folders, &with_ending(&pull.name, ".tex")) else { continue };
                    if walk.add(&found) {
                        next.push((found, near || pull.folder.is_some(), in_text && pull.kind == Kind::Tex));
                    }
                }
                Kind::Package | Kind::Class | Kind::BibStyle => {
                    let ending = match pull.kind {
                        Kind::Package => ".sty",
                        Kind::Class => ".cls",
                        _ => ".bst",
                    };
                    // A distribution's own packages aren't here, and that's fine.
                    let Some(found) = walk.find(&dirs(near), &[format!("{}{ending}", pull.name)]) else { continue };
                    if walk.add(&found) && pull.kind != Kind::BibStyle {
                        next.push((found, near, false));
                    }
                }
                Kind::Bib => {
                    let mut folders = dirs(near).to_vec();
                    folders.extend(how.bib_root.map(Path::to_path_buf));
                    if let Some(found) = walk.find(&folders, &with_ending(&pull.name, ".bib")) {
                        walk.add(&found);
                    }
                }
                Kind::Figure | Kind::Data if how.figures => figures.push((here.clone(), pull.name.clone())),
                Kind::Figure | Kind::Data => {}
            }
        }
        // Reversed so the stack goes through the files in document order.
        queue.extend(next.into_iter().rev());
    }
    // Last, since \graphicspath counts wherever it is.
    for (here, name) in figures {
        let mut folders = vec![home.clone(), here];
        folders.extend(figure_folders.iter().cloned());
        let names: Vec<String> = FIGURE_ENDINGS.iter().map(|e| format!("{name}{e}")).collect();
        if let Some(found) = walk.find(&folders, &names) {
            walk.add(&found);
        }
    }
    walk.uses
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn examples_in_comments_and_verbatim_do_not_count() {
        let src = parse("% \\documentclass{article}\n\\begin{verbatim}\n\\documentclass{book}\n\\begin{document}\n\\end{verbatim}\nText \\verb|\\input{no}| 50\\% \\input{yes}\\\\% \\input{gone}\n");
        assert!(!src.has_class && !src.has_begin);
        assert_eq!(src.pulls.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["yes"]);
        let src = parse("\\documentclass[11pt]{article} % x\n\\begin{document}\n\\end{document}");
        assert!(src.has_class && src.has_begin);
        // Nothing after the end counts, and a listing on one line doesn't swallow the rest.
        assert!(parse("\\end{document}\n\\input{late}").pulls.is_empty());
        assert!(parse("\\begin{comment}\\input{a}\\end{comment}\\input{b}").pulls.len() == 1);
    }

    #[test]
    fn reads_every_way_to_pull_a_file_in() {
        let src = parse(
            "\\input{a}\\input b \n\\include{c}\\includeonly{zzz}\\subfile{d}\\import{e/}{f}\\subimport*{g}{h}\n\
             \\includegraphics[width=1in]{fig}\\input{\\macro/x}\\addplot table[x=a] {data.csv};\\input{\"with space\"}",
        );
        let names: Vec<&str> = src.pulls.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["a", "b", "c", "d", "f", "h", "fig", "data.csv", "with space"]);
        assert_eq!(src.pulls[4].folder.as_deref(), Some("e/"));
        assert!(src.pulls[5].near && !src.pulls[4].near);
    }

    #[test]
    fn magic_comments_pick_known_engines_only() {
        let src = parse("% !TEX root = ../main.tex\n%!TeX TS-program = XeLaTeX\n\\section{A}");
        assert_eq!(src.root.as_deref(), Some("../main.tex"));
        assert_eq!(src.program, Some(Engine::Xelatex));
        for bad in ["calc.exe", "xelatex -shell-escape", "C:/tools/lualatex", "./lualatex"] {
            assert_eq!(parse(&format!("% !TEX program = {bad}\n")).program, None, "{bad}");
        }
        assert_eq!(parse(&format!("{}% !TEX program = xelatex\n", "\n".repeat(60))).program, None);
    }

    #[test]
    fn knows_which_packages_need_which_engine() {
        let need = |t: &str| parse(t).need;
        assert_eq!(need("\\usepackage{amsmath,graphicx}"), Need::Any);
        assert_eq!(need("\\usepackage[no-math]{fontspec}"), Need::Unicode);
        assert_eq!(need("\\usepackage{fontspec, luacode}"), Need::Lualatex);
        assert_eq!(need("\\usepackage{xeCJK}"), Need::Xelatex);
        // Written for any engine: the project's setting stays.
        assert_eq!(need("\\ifxetex\\usepackage{fontspec}\\else\\usepackage[utf8]{inputenc}\\fi"), Need::Any);
        assert_eq!(need("% \\usepackage{fontspec}"), Need::Any);
    }
}
