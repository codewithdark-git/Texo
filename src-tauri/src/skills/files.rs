//! One skill's files in memory: what is kept (text), what is only named
//! (programs) and what is left out, with the limits and the content hash.
//! Every way in goes through `Collector`: a folder on disk, a download and
//! the skills inside Texo.

use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::Path;

use serde::Serialize;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use super::frontmatter;
use crate::archive::safe_rel;
use crate::project::to_slash;

pub const SKILL_FILE: &str = "SKILL.md";

/// Kept text, and how many files a skill may have in all.
pub const MAX_TEXT_BYTES: u64 = 5 * 1024 * 1024;
pub const MAX_FILES: usize = 200;
/// Everything read from one skill folder on disk, kept or not.
const MAX_READ_BYTES: u64 = 40 * 1024 * 1024;

const MAX_NAME: usize = 64;
const MAX_DESCRIPTION: usize = 1024;

const TEXT_EXTENSIONS: &[&str] = &[
    "md", "markdown", "txt", "text", "rst", "tex", "ltx", "sty", "cls", "bib", "bst", "bbx", "cbx", "csv", "tsv", "json", "yaml", "yml", "toml", "xml",
    "xsd", "html", "css", "svg",
];
const TEXT_NAMES: &[&str] = &["license", "licence", "notice", "readme", "copying", "authors", "changelog"];
const PROGRAM_EXTENSIONS: &[&str] = &[
    "py", "pyw", "ipynb", "sh", "bash", "zsh", "fish", "js", "mjs", "cjs", "ts", "tsx", "jsx", "ps1", "psm1", "bat", "cmd", "vbs", "rb", "pl", "pm", "php",
    "lua", "r", "jl", "go", "rs", "java", "jar", "c", "cpp", "cc", "swift", "kt", "scpt", "applescript", "exe", "msi", "dll", "so", "dylib", "com", "app",
    "bin", "wasm", "command", "awk",
];
const PROGRAM_NAMES: &[&str] = &["makefile", "dockerfile", "justfile", "rakefile", "latexmkrc", ".latexmkrc"];

/// A file a person or the model can read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TextFile {
    /// Relative to the skill's folder, with `/`.
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skill {
    /// The folder name and what people type: `clear-abstract`.
    pub name: String,
    /// What people read: "Clear abstract".
    pub title: String,
    pub description: String,
    pub license: Option<String>,
    pub author: Option<String>,
    pub compatibility: Option<String>,
    /// `SKILL.md` first, then by path.
    pub files: Vec<TextFile>,
    /// Programs the skill came with. Texo never copies or runs them.
    pub programs: Vec<String>,
    /// Pictures and other files Texo has no use for.
    pub left_out: Vec<String>,
    /// SHA-256 of the kept files.
    pub hash: String,
    /// SHA-256 of every file that was read, programs too. Equal to `hash`
    /// when there are only kept files, which is how Texo installs a skill.
    pub full_hash: String,
}

impl Skill {
    pub fn file(&self, path: &str) -> Option<&TextFile> {
        let path = path.trim().replace('\\', "/");
        let path = path.strip_prefix("./").unwrap_or(&path);
        self.files.iter().find(|f| f.path.eq_ignore_ascii_case(path))
    }

    pub fn instructions(&self) -> &str {
        &self.files[0].text
    }
}

/// `clear-abstract`: small letters, digits and single hyphens.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
        && !crate::project::RESERVED_NAMES.contains(&name.to_ascii_uppercase().as_str())
}

/// Makes a name from whatever the frontmatter says.
fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= MAX_NAME {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn title_of(name: &str) -> String {
    let words = name.replace('-', " ");
    let mut chars = words.chars();
    chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default()
}

/// Characters that don't show on screen but would reach the AI, or that make
/// text read in another order than it is stored.
fn is_hidden(c: char) -> bool {
    matches!(c, '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{e0000}'..='\u{e007f}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{feff}')
        || (c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
}

/// The text as people see it, so nothing can hide from the preview.
fn visible(text: &str) -> String {
    text.chars().filter(|c| !is_hidden(*c)).collect::<String>().replace("\r\n", "\n")
}

/// One line for lists and prompts.
fn line(text: &str, max: usize) -> String {
    let flat = visible(text).split_whitespace().collect::<Vec<_>>().join(" ");
    super::cut(&flat, max)
}

enum FileKind {
    Text,
    Program,
    Other,
}

fn kind_of(path: &str, bytes: &[u8], executable: bool) -> FileKind {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    let ext = name.rsplit_once('.').map(|(_, e)| e);
    let known = |list: &[&str]| ext.is_some_and(|e| list.contains(&e));
    let text_name = TEXT_NAMES.contains(&name.split('.').next().unwrap_or_default());
    // `#!` and the executable mark count whatever the file is called, except
    // that some archives mark every file executable, Markdown too.
    if known(PROGRAM_EXTENSIONS) || PROGRAM_NAMES.contains(&name.as_str()) || bytes.starts_with(b"#!") || (executable && !known(TEXT_EXTENSIONS) && !text_name) {
        FileKind::Program
    } else if known(TEXT_EXTENSIONS) || (text_name && ext.is_none()) {
        FileKind::Text
    } else {
        FileKind::Other
    }
}

/// Files of no interest that systems leave in folders.
fn is_junk(path: &str) -> bool {
    path.split('/').any(|p| matches!(p.to_lowercase().as_str(), ".git" | "__macosx" | ".ds_store" | "thumbs.db" | "desktop.ini" | "__pycache__"))
}

#[derive(Default)]
pub struct Collector {
    files: Vec<TextFile>,
    programs: Vec<String>,
    left_out: Vec<String>,
    /// Path and SHA-256 of files that aren't kept.
    others: Vec<(String, [u8; 32])>,
    seen: HashSet<String>,
    text_bytes: u64,
}

impl Collector {
    pub fn add(&mut self, path: &str, bytes: &[u8], executable: bool) -> Result<(), String> {
        let safe = safe_rel(path).map(|p| to_slash(&p));
        // `safe_rel` may also repair a name. A skill that needs that is
        // refused, so the name shown is always the name used.
        if safe.as_deref() != Some(path) {
            return Err(format!("It has a file with an unsafe name ({}).", line(path, 80)));
        }
        if is_junk(path) {
            return Ok(());
        }
        // Two names that differ only in capitals are one file on Windows.
        if !self.seen.insert(path.to_lowercase()) {
            return Err(format!("It has two files called {}.", line(path, 80)));
        }
        if self.seen.len() > MAX_FILES {
            return Err(format!("It has more than {MAX_FILES} files. Texo takes skills with up to {MAX_FILES}."));
        }
        let text = match kind_of(path, bytes, executable) {
            FileKind::Text if !bytes.contains(&0) => std::str::from_utf8(bytes).ok(),
            FileKind::Text | FileKind::Other => None,
            FileKind::Program => {
                self.programs.push(path.to_string());
                self.others.push((path.to_string(), Sha256::digest(bytes).into()));
                return Ok(());
            }
        };
        let Some(text) = text else {
            self.left_out.push(path.to_string());
            self.others.push((path.to_string(), Sha256::digest(bytes).into()));
            return Ok(());
        };
        self.text_bytes += bytes.len() as u64;
        if self.text_bytes > MAX_TEXT_BYTES {
            return Err("It has more than 5 MB of text. Texo takes skills with up to 5 MB.".into());
        }
        let path = if path.eq_ignore_ascii_case(SKILL_FILE) { SKILL_FILE } else { path };
        self.files.push(TextFile { path: path.to_string(), text: text.to_string() });
        Ok(())
    }

    /// Checks the whole and works out what it is called. `repo_license` is
    /// used when the skill doesn't say.
    pub fn finish(mut self, repo_license: Option<&str>) -> Result<Skill, String> {
        self.files.sort_by(|a, b| (a.path != SKILL_FILE, &a.path).cmp(&(b.path != SKILL_FILE, &b.path)));
        self.programs.sort();
        self.left_out.sort();
        self.others.sort();
        let first = self.files.first().filter(|f| f.path == SKILL_FILE).ok_or("It has no readable SKILL.md file.")?;
        let (front, body) =
            frontmatter::split(&first.text).ok_or("Its SKILL.md doesn't start with a block that has a name and a description (between two --- lines).")?;
        let stated = front.text("name").ok_or("Its SKILL.md doesn't say what the skill is called (name).")?;
        let name = slug(&stated);
        if !valid_name(&name) {
            return Err("Its name can't be used. A name has small letters, digits and hyphens.".into());
        }
        let description = front.text("description").map(|d| line(&d, MAX_DESCRIPTION)).filter(|d| !d.is_empty());
        let description = description.ok_or("Its SKILL.md doesn't say what the skill does (description).")?;
        if body.trim().is_empty() {
            return Err("Its SKILL.md has no instructions.".into());
        }
        let own_license = || {
            let file = self.files.iter().find(|f| matches!(f.path.to_lowercase().split('.').next(), Some("license" | "licence" | "copying")))?;
            license_line(&file.text)
        };
        let license = front.text("license").map(|l| line(&l, 200)).or_else(own_license).or_else(|| license_line(repo_license?));
        let hash = hash_of(&self.files, &[]);
        let full_hash = hash_of(&self.files, &self.others);
        Ok(Skill {
            title: front.metadata("title").map(|t| line(&t, 60)).filter(|t| !t.is_empty()).unwrap_or_else(|| title_of(&name)),
            author: front.metadata("author").map(|a| line(&a, 80)),
            compatibility: front.text("compatibility").map(|c| line(&c, 500)),
            description,
            license,
            hash,
            full_hash,
            files: self.files,
            programs: self.programs,
            left_out: self.left_out,
            name,
        })
    }
}

/// "MIT License" from the top of a licence file.
fn license_line(text: &str) -> Option<String> {
    text.lines().map(|l| line(l, 80)).find(|l| l.chars().any(char::is_alphabetic))
}

/// The length goes in with each part, so moving text from one file to the
/// next changes the hash.
fn hash_of(files: &[TextFile], others: &[(String, [u8; 32])]) -> String {
    let mut h = Sha256::new();
    let mut part = |bytes: &[u8]| {
        h.update((bytes.len() as u64).to_le_bytes());
        h.update(bytes);
    };
    for f in files {
        part(f.path.as_bytes());
        part(f.text.as_bytes());
    }
    for (path, digest) in others {
        part(b"other");
        part(path.as_bytes());
        part(digest);
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The text people read and the AI gets.
pub fn shown(text: &str) -> String {
    visible(text)
}

/// Reads a skill folder. Links are refused: one could point at any file on
/// the computer, and its text would go to the AI service. `nested` are
/// folders inside it that are skills of their own.
pub fn read_folder(dir: &Path, nested: &[std::path::PathBuf]) -> Result<Skill, String> {
    let mut c = Collector::default();
    let mut read = 0u64;
    let walk = WalkDir::new(dir).min_depth(1).sort_by_file_name().into_iter();
    let walk = walk.filter_entry(|e| !e.file_name().eq_ignore_ascii_case(".git") && !nested.iter().any(|n| n == e.path()));
    for entry in walk {
        let entry = entry.map_err(|_| "Its files couldn't be read.")?;
        let rel = entry.path().strip_prefix(dir).map(to_slash).unwrap_or_default();
        if is_link(entry.path()) {
            return Err(format!("It has a link to another place ({}). Texo doesn't follow links.", line(&rel, 80)));
        }
        if !entry.file_type().is_file() {
            continue;
        }
        // Checked while reading too: a file can grow after its size was read.
        let mut bytes = Vec::new();
        let file = fs::File::open(entry.path()).map_err(|_| "Its files couldn't be read.")?;
        file.take(MAX_READ_BYTES - read + 1).read_to_end(&mut bytes).map_err(|_| "Its files couldn't be read.")?;
        read += bytes.len() as u64;
        if read > MAX_READ_BYTES {
            return Err("It is too big to be a skill.".into());
        }
        c.add(&rel, &bytes, is_executable(&entry))?;
    }
    c.finish(None)
}

#[cfg(unix)]
fn is_executable(entry: &walkdir::DirEntry) -> bool {
    use std::os::unix::fs::PermissionsExt;
    entry.metadata().is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(_: &walkdir::DirEntry) -> bool {
    false
}

/// A symbolic link, or a Windows junction, which also leads elsewhere.
pub fn is_link(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x400;
        // Cloud folders (OneDrive) use reparse points for ordinary files, so
        // only the ones that name another place count.
        if meta.file_attributes() & REPARSE_POINT != 0 && fs::read_link(path).is_ok() {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn skill_md(name: &str, body: &str) -> String {
        format!("---\nname: {name}\ndescription: Does {name}.\n---\n\n{body}\n")
    }

    fn collect(files: &[(&str, &[u8])]) -> Result<Skill, String> {
        let mut c = Collector::default();
        for (path, bytes) in files {
            c.add(path, bytes, false)?;
        }
        c.finish(None)
    }

    #[test]
    fn keeps_text_names_programs_and_leaves_the_rest_out() {
        let md = skill_md("My Skill!", "Do it.");
        let s = collect(&[
            ("references/b.md", b"B"),
            ("scripts/run.py", b"print(1)"),
            ("tool", b"#!/bin/sh\n"),
            ("latexmkrc", b"system('x')"),
            ("fig.png", b"\x89PNG\0"),
            ("fake.txt", b"a\0b"),
            ("latin.txt", b"caf\xe9"),
            (".DS_Store", b"x"),
            ("LICENSE", b"\n  MIT License\n\nCopyright"),
            ("skill.md", md.as_bytes()),
        ])
        .unwrap();
        assert_eq!((s.name.as_str(), s.title.as_str()), ("my-skill", "My skill"));
        assert_eq!(s.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["SKILL.md", "LICENSE", "references/b.md"]);
        assert_eq!(s.programs, ["latexmkrc", "scripts/run.py", "tool"]);
        assert_eq!(s.left_out, ["fake.txt", "fig.png", "latin.txt"]);
        assert_eq!(s.license.as_deref(), Some("MIT License"));
        assert_ne!(s.hash, s.full_hash);
        assert_eq!(s.file("./References\\B.md").unwrap().text, "B");
        assert!(s.file("scripts/run.py").is_none());
    }

    #[test]
    fn the_hash_follows_every_kept_byte_and_the_order_does_not_matter() {
        let md = skill_md("a", "Body");
        let one = collect(&[("SKILL.md", md.as_bytes()), ("a.md", b"xy"), ("b.md", b"z")]).unwrap();
        let same = collect(&[("b.md", b"z"), ("SKILL.md", md.as_bytes()), ("a.md", b"xy")]).unwrap();
        let moved = collect(&[("SKILL.md", md.as_bytes()), ("a.md", b"x"), ("b.md", b"yz")]).unwrap();
        assert_eq!(one.hash, same.hash);
        assert_eq!(one.hash, one.full_hash);
        assert_ne!(one.hash, moved.hash);
        // A program on disk counts in the full hash only.
        let p1 = collect(&[("SKILL.md", md.as_bytes()), ("x.py", b"1")]).unwrap();
        let p2 = collect(&[("SKILL.md", md.as_bytes()), ("x.py", b"2")]).unwrap();
        assert_eq!(p1.hash, p2.hash);
        assert_ne!(p1.full_hash, p2.full_hash);
    }

    #[test]
    fn refuses_unsafe_names_doubles_and_too_much() {
        let mut c = Collector::default();
        for bad in ["../up.md", "/etc/x.md", "C:/x.md", "a/../../b.md", "con.md", "a\\b.md", "what?.md", "dot./x.md"] {
            assert!(c.add(bad, b"x", false).is_err(), "{bad}");
        }
        c.add("a.md", b"x", false).unwrap();
        assert!(c.add("A.md", b"x", false).unwrap_err().contains("two files"));

        let mut c = Collector::default();
        for i in 0..MAX_FILES {
            c.add(&format!("{i}.md"), b"x", false).unwrap();
        }
        assert!(c.add("more.md", b"x", false).unwrap_err().contains("200 files"));

        let mut c = Collector::default();
        c.add("a.md", &vec![b'a'; MAX_TEXT_BYTES as usize], false).unwrap();
        assert!(c.add("b.md", b"x", false).unwrap_err().contains("5 MB"));
    }

    #[test]
    fn says_what_is_wrong_with_a_skill_file() {
        let err = |text: &str| collect(&[("SKILL.md", text.as_bytes())]).unwrap_err();
        assert!(err("# No block").contains("---"));
        assert!(err("---\ndescription: x\n---\nBody").contains("called"));
        assert!(err("---\nname: x\n---\nBody").contains("what the skill does"));
        assert!(err("---\nname: x\ndescription: y\n---\n \n").contains("no instructions"));
        assert!(err("---\nname: \"!!\"\ndescription: y\n---\nBody").contains("name"));
        assert!(collect(&[("other.md", b"x")]).unwrap_err().contains("SKILL.md"));
    }

    #[test]
    fn hidden_characters_never_reach_the_lists_or_the_shown_text() {
        let s = collect(&[("SKILL.md", "---\nname: x\ndescription: \"Good\\u202Ebad\\u200b  text\"\n---\nA\u{e0041}B\u{202e}C".as_bytes())]).unwrap();
        assert_eq!(s.description, "Goodbad text");
        assert!(shown(s.instructions()).ends_with("ABC"));
    }

    #[test]
    fn names_follow_the_open_format() {
        for ok in ["a", "clear-abstract", "x2"] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in ["", "-a", "a-", "a--b", "A", "a b", "a/b", "..", "con", &"a".repeat(65)] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn reads_a_folder_and_refuses_links_in_it() {
        let dir = tempfile::tempdir().unwrap();
        let skill = dir.path().join("s");
        fs::create_dir_all(skill.join("references")).unwrap();
        fs::create_dir_all(skill.join(".git")).unwrap();
        fs::write(skill.join("SKILL.md"), skill_md("s", "Body")).unwrap();
        fs::write(skill.join("references/a.md"), "A").unwrap();
        fs::write(skill.join(".git/config"), "x").unwrap();
        let s = read_folder(&skill, &[]).unwrap();
        assert_eq!(s.files.len(), 2);
        assert!(s.left_out.is_empty());

        let secret = dir.path().join("secret");
        fs::create_dir_all(&secret).unwrap();
        fs::write(secret.join("k.md"), "secret").unwrap();
        if link_dir(&secret, &skill.join("out")) {
            assert!(read_folder(&skill, &[]).unwrap_err().contains("link"));
        }
    }

    /// A folder link; a junction on Windows, which needs no extra rights.
    pub fn link_dir(target: &Path, link: &Path) -> bool {
        #[cfg(windows)]
        {
            std::process::Command::new("cmd").arg("/c").arg("mklink").arg("/J").arg(link).arg(target).output().is_ok_and(|o| o.status.success())
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, link).is_ok()
        }
    }
}
