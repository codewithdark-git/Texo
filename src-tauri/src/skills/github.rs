//! Skills from a GitHub link. Only github.com, only when the user asks, and
//! without signing in. The link's branch is turned into one exact commit
//! first, and that commit is what is downloaded, shown and installed.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::time::Duration;

use flate2::read::GzDecoder;
use reqwest::header::ACCEPT;
use reqwest::{Client, Response, StatusCode};
use tar::EntryType;

use super::files::{Collector, Skill, MAX_TEXT_BYTES, SKILL_FILE};
use crate::agents::tools::net::NetCtx;
use crate::ai::http::Cancel;

/// The download as it arrives, and what it may unpack to.
const MAX_DOWNLOAD: usize = 30 * 1024 * 1024;
const MAX_UNPACKED: u64 = 200 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
/// More skills than this in one repository aren't listed.
pub const MAX_SKILLS: usize = 100;
/// A branch name can have slashes, which a link doesn't tell apart from
/// folders, so a few readings are tried.
const MAX_REF_PARTS: usize = 4;
const ASK_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

/// Where GitHub answers; tests use a local server.
#[derive(Debug, Clone)]
pub struct Hosts {
    pub api: String,
    pub download: String,
}

impl Default for Hosts {
    fn default() -> Self {
        Hosts { api: "https://api.github.com".into(), download: "https://codeload.github.com".into() }
    }
}

/// A link as typed, not looked up yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    /// `owner/name`.
    pub repo: String,
    /// What follows `/tree/` or `/blob/`: a branch, then a folder.
    rest: Vec<String>,
    /// The link was to one `SKILL.md`.
    file: bool,
}

const NOT_A_LINK: &str = "Paste a link to a repository, a folder or a SKILL.md file on github.com.";

pub fn parse_link(text: &str) -> Result<Link, String> {
    let text = text.trim();
    let bad = || NOT_A_LINK.to_string();
    let with_scheme = if text.contains("://") { text.to_string() } else { format!("https://{text}") };
    let url = reqwest::Url::parse(&with_scheme).map_err(|_| bad())?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    if url.scheme() != "https" || !matches!(host.as_str(), "github.com" | "www.github.com") || !url.username().is_empty() || url.port().is_some() {
        return Err("Texo installs skills from github.com only. The link has to start with https://github.com/.".into());
    }
    let parts: Vec<String> = url
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).map(|p| percent_decode(p)).collect::<Option<Vec<_>>>())
        .unwrap_or_default()
        .ok_or_else(bad)?;
    let ok_name = |n: &str| !n.is_empty() && n != "." && n != ".." && n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    let [owner, name, more @ ..] = parts.as_slice() else { return Err(bad()) };
    let name = name.strip_suffix(".git").unwrap_or(name);
    if !ok_name(owner) || !ok_name(name) || parts.iter().any(|p| p == "..") {
        return Err(bad());
    }
    let repo = format!("{owner}/{name}");
    let (rest, file) = match more {
        [] => (Vec::new(), false),
        [kind, rest @ ..] if kind == "tree" && !rest.is_empty() => (rest.to_vec(), false),
        [kind, rest @ .., last] if kind == "blob" && !rest.is_empty() && last.eq_ignore_ascii_case(SKILL_FILE) => (rest.to_vec(), true),
        _ => return Err(bad()),
    };
    Ok(Link { repo, rest, file })
}

/// `%20` and the like. A part that decodes to a slash or to something that
/// isn't text can't be a name.
fn percent_decode(part: &str) -> Option<String> {
    let mut out = Vec::new();
    let mut bytes = part.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let hex = [bytes.next()?, bytes.next()?];
            out.push(u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?);
        } else {
            out.push(b);
        }
    }
    String::from_utf8(out).ok().filter(|s| !s.contains(['/', '\\']) && !s.chars().any(char::is_control))
}

/// One skill in a repository or folder. The ones that can't be used are
/// listed too, with the reason.
#[derive(Debug, Clone)]
pub struct Candidate {
    /// Its folder, from the top of the repository; empty for the top.
    pub path: String,
    pub skill: Result<Skill, String>,
}

#[derive(Debug, Clone)]
pub struct Fetched {
    pub repo: String,
    /// `None`: the link named one exact commit.
    pub branch: Option<String>,
    pub commit: String,
    pub skills: Vec<Candidate>,
}

pub struct GitHub {
    hosts: Hosts,
    client: Client,
}

fn is_commit(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn offline(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "GitHub took too long to answer. Try again in a moment.".into()
    } else {
        "Texo couldn't reach github.com. Check your internet connection.".into()
    }
}

fn refused(status: StatusCode) -> String {
    match status.as_u16() {
        // Without signing in, GitHub answers 60 questions an hour.
        403 | 429 => "GitHub isn't taking more requests from this connection right now. Try again in an hour.".into(),
        code => format!("GitHub answered with error {code}. Try again later."),
    }
}

impl GitHub {
    pub fn new() -> Result<GitHub, String> {
        GitHub::at(Hosts::default())
    }

    pub fn at(hosts: Hosts) -> Result<GitHub, String> {
        let client = NetCtx::new(Cancel::default()).client().map_err(|e| e.message)?;
        Ok(GitHub { hosts, client })
    }

    async fn ask(&self, url: reqwest::Url) -> Result<Response, String> {
        // `sha`: the answer is the commit's name and nothing else.
        let req = self.client.get(url).header(ACCEPT, "application/vnd.github.sha").timeout(ASK_TIMEOUT);
        req.send().await.map_err(offline)
    }

    /// The exact commit a branch, tag or commit stands for. `None`: there is
    /// no such branch (or no such repository).
    pub async fn commit_of(&self, repo: &str, branch: &str) -> Result<Option<String>, String> {
        let mut url = reqwest::Url::parse(&self.hosts.api).map_err(|_| NOT_A_LINK)?;
        url.path_segments_mut().map_err(|_| NOT_A_LINK)?.pop_if_empty().push("repos").extend(repo.split('/')).push("commits").extend(branch.split('/'));
        let answer = self.ask(url).await?;
        match answer.status() {
            s if s.is_success() => {
                let commit = answer.text().await.map_err(offline)?.trim().to_lowercase();
                is_commit(&commit).then_some(Some(commit)).ok_or_else(|| "GitHub's answer couldn't be read. Try again later.".into())
            }
            StatusCode::NOT_FOUND | StatusCode::UNPROCESSABLE_ENTITY => Ok(None),
            // An empty repository.
            StatusCode::CONFLICT => Ok(None),
            s => Err(refused(s)),
        }
    }

    /// Looks a link up and downloads the skills it points to.
    pub async fn fetch(&self, link: &Link) -> Result<Fetched, String> {
        let mut found = None;
        if link.rest.is_empty() {
            found = self.commit_of(&link.repo, "HEAD").await?.map(|c| ("HEAD".to_string(), c, String::new()));
        }
        for n in 1..=link.rest.len().min(MAX_REF_PARTS) {
            let (branch, folder) = link.rest.split_at(n);
            if let Some(c) = self.commit_of(&link.repo, &branch.join("/")).await? {
                found = Some((branch.join("/"), c, folder.join("/")));
                break;
            }
        }
        let (branch, commit, folder) =
            found.ok_or("GitHub has nothing at that link. The repository may be private, or the branch may be gone.")?;
        let archive = self.download(&link.repo, &commit).await?;
        let skills = tokio::task::spawn_blocking(move || skills_in(&archive)).await.map_err(|_| "Something went wrong inside Texo. Try again.")??;
        let under = |path: &str| folder.is_empty() || path == folder || path.strip_prefix(&folder).is_some_and(|r| r.starts_with('/'));
        let skills: Vec<Candidate> = skills.into_iter().filter(|c| if link.file { c.path == folder } else { under(&c.path) }).take(MAX_SKILLS).collect();
        if skills.is_empty() {
            return Err("There is no SKILL.md at that link, so there is no skill to install.".into());
        }
        Ok(Fetched { repo: link.repo.clone(), branch: (branch.to_lowercase() != commit).then_some(branch), commit, skills })
    }

    /// The skill in one folder, as it is in one commit.
    pub async fn fetch_at(&self, repo: &str, commit: &str, path: &str) -> Result<Skill, String> {
        let archive = self.download(repo, commit).await?;
        let skills = tokio::task::spawn_blocking(move || skills_in(&archive)).await.map_err(|_| "Something went wrong inside Texo. Try again.")??;
        let found = skills.into_iter().find(|c| c.path == path);
        found.ok_or("The skill isn't in that repository any more. Your copy still works.")?.skill
    }

    async fn download(&self, repo: &str, commit: &str) -> Result<Vec<u8>, String> {
        let mut url = reqwest::Url::parse(&self.hosts.download).map_err(|_| NOT_A_LINK)?;
        url.path_segments_mut().map_err(|_| NOT_A_LINK)?.pop_if_empty().extend(repo.split('/')).push("tar.gz").push(commit);
        let mut answer = self.client.get(url).timeout(DOWNLOAD_TIMEOUT).send().await.map_err(offline)?;
        if !answer.status().is_success() {
            return Err(refused(answer.status()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = answer.chunk().await.map_err(offline)? {
            if bytes.len() + chunk.len() > MAX_DOWNLOAD {
                return Err("The repository is too big to download from here. Download it yourself and install the skill from the folder.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}

const DAMAGED: &str = "The download from GitHub is damaged. Try again.";

/// Goes through a `.tar.gz`, giving each entry with its path inside the
/// repository (GitHub puts everything in one `name-commit/` folder).
fn each_entry(archive: &[u8], mut f: impl FnMut(&str, &mut tar::Entry<'_, std::io::Take<GzDecoder<&[u8]>>>) -> Result<(), String>) -> Result<(), String> {
    let mut tar = tar::Archive::new(GzDecoder::new(archive).take(MAX_UNPACKED));
    let mut top: Option<String> = None;
    for (n, entry) in tar.entries().map_err(|_| DAMAGED)?.enumerate() {
        let mut entry = entry.map_err(|_| DAMAGED)?;
        if n >= MAX_ENTRIES {
            return Err("The repository has too many files.".into());
        }
        if entry.header().entry_type() == EntryType::XGlobalHeader {
            continue;
        }
        let path = String::from_utf8_lossy(&entry.path_bytes()).replace('\\', "/");
        // Real downloads never have these. One that does was made to write
        // outside its folder, so none of it is used.
        if path.starts_with('/') || path.split('/').any(|p| p == "..") {
            return Err("The download has a file that points outside its folder, so Texo won't use it.".into());
        }
        let (first, rest) = path.split_once('/').unwrap_or((&path, ""));
        if top.get_or_insert_with(|| first.to_string()) != first {
            return Err(DAMAGED.into());
        }
        let rest = rest.trim_end_matches('/').to_string();
        if !rest.is_empty() {
            f(&rest, &mut entry)?;
        }
    }
    Ok(())
}

/// The folder a file belongs to: the nearest one up that is a skill.
fn owner_of<'a>(path: &str, dirs: &'a BTreeSet<String>) -> Option<&'a String> {
    let mut dir = path;
    loop {
        dir = dir.rsplit_once('/').map_or("", |(d, _)| d);
        if let Some(d) = dirs.get(dir) {
            return Some(d);
        }
        if dir.is_empty() {
            return None;
        }
    }
}

/// Every skill in a downloaded repository. Nothing is written to the disk.
pub fn skills_in(archive: &[u8]) -> Result<Vec<Candidate>, String> {
    let mut dirs = BTreeSet::new();
    each_entry(archive, |path, entry| {
        let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
        if name.eq_ignore_ascii_case(SKILL_FILE) && entry.header().entry_type().is_file() {
            dirs.insert(dir.to_string());
        }
        Ok(())
    })?;

    let mut found: BTreeMap<&String, Result<Collector, String>> = dirs.iter().map(|d| (d, Ok(Collector::default()))).collect();
    let mut license: Option<String> = None;
    each_entry(archive, |path, entry| {
        let kind = entry.header().entry_type();
        let is_license = !path.contains('/') && matches!(path.to_lowercase().split('.').next(), Some("license" | "licence" | "copying"));
        let owner = owner_of(path, &dirs);
        if kind.is_dir() || (owner.is_none() && !is_license) {
            return Ok(());
        }
        // One byte over the limit is enough to see that text is too long.
        let mut bytes = Vec::new();
        if kind.is_file() {
            entry.take(MAX_TEXT_BYTES + 1).read_to_end(&mut bytes).map_err(|_| DAMAGED)?;
        }
        if is_license && license.is_none() {
            license = String::from_utf8(bytes.clone()).ok();
        }
        let Some((dir, slot)) = owner.and_then(|d| found.get_mut(d).map(|s| (d, s))) else { return Ok(()) };
        let Ok(files) = slot else { return Ok(()) };
        let rel = if dir.is_empty() { path } else { &path[dir.len() + 1..] };
        let added = if kind.is_file() {
            files.add(rel, &bytes, entry.header().mode().is_ok_and(|m| m & 0o111 != 0))
        } else {
            Err(format!("It has a link to another place ({}). Texo doesn't follow links.", super::cut(rel, 80)))
        };
        if let Err(e) = added {
            *slot = Err(e);
        }
        Ok(())
    })?;
    Ok(found
        .into_iter()
        .map(|(dir, files)| Candidate { path: dir.clone(), skill: files.and_then(|f| f.finish(license.as_deref())) })
        .collect())
}

#[cfg(test)]
pub(super) mod tests {
    use std::io::Write;
    use std::sync::{Arc, Mutex};

    use flate2::{write::GzEncoder, Compression};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::super::files::tests::skill_md;
    use super::*;

    /// A `.tar.gz` like GitHub's. Paths are written as they are, unsafe ones
    /// too; `->` makes a link.
    pub fn archive(files: &[(&str, &str)]) -> Vec<u8> {
        let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
        for (path, text) in files {
            let mut h = tar::Header::new_gnu();
            let link = text.strip_prefix("->");
            let full = if path.starts_with('!') { path[1..].to_string() } else { format!("repo-abc/{path}") };
            h.as_gnu_mut().unwrap().name[..full.len()].copy_from_slice(full.as_bytes());
            h.set_mode(0o644);
            let body = if link.is_some() { "" } else { text };
            h.set_size(body.len() as u64);
            if let Some(to) = link {
                h.set_entry_type(EntryType::Symlink);
                h.set_link_name(to).unwrap();
            }
            h.set_cksum();
            tar.append(&h, body.as_bytes()).unwrap();
        }
        tar.into_inner().unwrap().finish().unwrap()
    }

    /// Answers by path; keeps what was asked for.
    pub struct Server {
        pub hosts: Hosts,
        pub asked: Arc<Mutex<Vec<String>>>,
        pub answers: Arc<Mutex<Vec<(String, u16, Vec<u8>)>>>,
    }

    pub async fn server(answers: Vec<(&str, u16, Vec<u8>)>) -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let answers = Arc::new(Mutex::new(answers.into_iter().map(|(p, s, b)| (p.to_string(), s, b)).collect::<Vec<_>>()));
        let (log, book) = (asked.clone(), answers.clone());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut head = Vec::new();
                let mut buf = [0u8; 2048];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match s.read(&mut buf).await {
                        Ok(n) if n > 0 => head.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                let head = String::from_utf8_lossy(&head).to_string();
                let path = head.split_whitespace().nth(1).unwrap_or_default().to_string();
                log.lock().unwrap().push(head);
                let (status, body) = book.lock().unwrap().iter().find(|(p, ..)| *p == path).map_or((404, Vec::new()), |(_, s, b)| (*s, b.clone()));
                let _ = s.write_all(format!("HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len()).as_bytes()).await;
                let _ = s.write_all(&body).await;
                let _ = s.shutdown().await;
            }
        });
        Server { hosts: Hosts { api: format!("{base}/api"), download: format!("{base}/dl") }, asked, answers }
    }

    pub const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

    #[test]
    fn takes_repository_folder_and_file_links_on_github_only() {
        let l = |t: &str| parse_link(t).unwrap();
        assert_eq!(l("https://github.com/o/r"), Link { repo: "o/r".into(), rest: vec![], file: false });
        assert_eq!(l(" github.com/o/r.git/ ").repo, "o/r");
        assert_eq!(l("https://www.github.com/o/r?tab=readme#top").repo, "o/r");
        assert_eq!(l("https://github.com/o/r/tree/main/skills/my%20skill").rest, ["main", "skills", "my skill"]);
        let f = l("https://github.com/o/r/blob/main/skills/a/SKILL.md");
        assert!(f.file && f.rest == ["main", "skills", "a"]);
        assert_eq!(l("https://github.com/o/r/blob/main/skill.md").rest, ["main"]);
        // Read as a browser reads it: no `..` is left over.
        assert_eq!(l("https://github.com/o/r/tree/main/%2e%2e/x").rest, ["x"]);
        for bad in [
            "",
            "o/r",
            "https://github.com/o",
            "http://github.com/o/r",
            "https://gitlab.com/o/r",
            "https://github.com.evil.org/o/r",
            "https://github.com@evil.org/o/r",
            "https://user@github.com/o/r",
            "https://github.com:8443/o/r",
            "file:///c:/x",
            "https://github.com/o/r/issues/1",
            "https://github.com/o/r/tree",
            "https://github.com/o/r/blob/main/README.md",
            "https://github.com/o/r/tree/main/a%2Fb",
            "https://github.com/o/r/tree/main/%zz",
        ] {
            assert!(parse_link(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn finds_every_skill_and_gives_each_its_own_files() {
        let a = archive(&[
            ("LICENSE", "Apache License\nmore"),
            ("README.md", "hi"),
            ("SKILL.md", &skill_md("top", "Top")),
            ("skills/a/SKILL.md", &skill_md("a", "A")),
            ("skills/a/references/x.md", "X"),
            ("skills/a/run.sh", "echo"),
            ("skills/b/SKILL.md", "no block"),
        ]);
        let found = skills_in(&a).unwrap();
        assert_eq!(found.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["", "skills/a", "skills/b"]);
        let top = found[0].skill.as_ref().unwrap();
        assert_eq!(top.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["SKILL.md", "LICENSE", "README.md"]);
        let a = found[1].skill.as_ref().unwrap();
        assert_eq!((a.files.len(), a.programs.as_slice(), a.license.as_deref()), (2, &["run.sh".to_string()][..], Some("Apache License")));
        assert!(found[2].skill.is_err());
    }

    #[test]
    fn refuses_paths_out_of_the_folder_links_and_too_much() {
        let md = skill_md("a", "A");
        for bad in ["!repo-abc/../evil.md", "!/etc/evil.md", "!repo-abc/a/../../x.md", "!repo-abc\\..\\x.md"] {
            assert!(skills_in(&archive(&[("a/SKILL.md", &md), (bad, "x")])).unwrap_err().contains("outside"), "{bad}");
        }
        assert!(skills_in(&archive(&[("a/SKILL.md", &md), ("!other/x.md", "x")])).is_err());
        let linked = skills_in(&archive(&[("a/SKILL.md", &md), ("a/x.md", "->/etc/passwd"), ("b/SKILL.md", &skill_md("b", "B"))])).unwrap();
        assert!(linked[0].skill.as_ref().unwrap_err().contains("link"));
        assert!(linked[1].skill.is_ok(), "the others still work");
        // A link called SKILL.md isn't a skill.
        assert!(skills_in(&archive(&[("a/SKILL.md", "->../x")])).unwrap().is_empty());

        let big = "a".repeat(MAX_TEXT_BYTES as usize + 10);
        let found = skills_in(&archive(&[("a/SKILL.md", &md), ("a/big.md", &big)])).unwrap();
        assert!(found[0].skill.as_ref().unwrap_err().contains("5 MB"));
        let many: Vec<(String, String)> = (0..200).map(|i| (format!("a/{i}.md"), "x".to_string())).collect();
        let mut files: Vec<(&str, &str)> = many.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
        files.push(("a/SKILL.md", &md));
        assert!(skills_in(&archive(&files)).unwrap()[0].skill.as_ref().unwrap_err().contains("200 files"));
        assert!(skills_in(b"not an archive").is_err());
    }

    #[test]
    fn a_small_download_cannot_unpack_without_end() {
        let mut gz = GzEncoder::new(Vec::new(), Compression::best());
        let mut h = tar::Header::new_gnu();
        h.set_path("repo-abc/zeros.bin").unwrap();
        h.set_size(MAX_UNPACKED + 1024);
        h.set_cksum();
        gz.write_all(h.as_bytes()).unwrap();
        let zeros = vec![0u8; 1024 * 1024];
        for _ in 0..=MAX_UNPACKED / zeros.len() as u64 {
            gz.write_all(&zeros).unwrap();
        }
        assert_eq!(skills_in(&gz.finish().unwrap()).unwrap_err(), DAMAGED);
    }

    #[tokio::test]
    async fn a_link_is_pinned_to_a_commit_before_anything_is_downloaded() {
        let zip = archive(&[("skills/a/SKILL.md", &skill_md("a", "A")), ("skills/b/SKILL.md", &skill_md("b", "B")), ("skills/ab/SKILL.md", &skill_md("ab", "AB"))]);
        let s = server(vec![
            ("/api/repos/o/r/commits/HEAD", 200, SHA.into()),
            ("/api/repos/o/r/commits/feature/x", 200, SHA.into()),
            (&format!("/api/repos/o/r/commits/{SHA}"), 200, SHA.into()),
            (&format!("/dl/o/r/tar.gz/{SHA}"), 200, zip),
        ])
        .await;
        let g = GitHub::at(s.hosts.clone()).unwrap();
        let get = |l: &str| parse_link(l).unwrap();
        let all = g.fetch(&get("https://github.com/o/r")).await.unwrap();
        assert_eq!((all.commit.as_str(), all.branch.as_deref(), all.skills.len()), (SHA, Some("HEAD"), 3));
        let heads = s.asked.lock().unwrap().clone();
        assert!(heads[0].contains("/commits/HEAD") && heads[1].contains(&format!("tar.gz/{SHA}")));
        assert!(heads.iter().all(|h| !h.to_lowercase().contains("authorization") && !h.to_lowercase().contains("cookie")));

        // A branch with a slash, then a folder; `a` doesn't also take `ab`.
        let one = g.fetch(&get("https://github.com/o/r/tree/feature/x/skills/a")).await.unwrap();
        assert_eq!((one.branch.as_deref(), one.skills.len(), one.skills[0].path.as_str()), (Some("feature/x"), 1, "skills/a"));
        // A link to an exact commit has no branch to follow.
        let pinned = g.fetch(&get(&format!("https://github.com/o/r/blob/{SHA}/skills/b/SKILL.md"))).await.unwrap();
        assert_eq!((pinned.branch, pinned.skills.len()), (None, 1));

        assert!(g.fetch(&get("https://github.com/o/r/tree/HEAD/docs")).await.unwrap_err().contains("no SKILL.md"));
        assert!(g.fetch(&get("https://github.com/o/gone")).await.unwrap_err().contains("private"));
        assert_eq!(g.fetch_at("o/r", SHA, "skills/b").await.unwrap().name, "b");
        assert!(g.fetch_at("o/r", SHA, "skills/z").await.is_err());
    }

    #[tokio::test]
    async fn says_when_github_wants_a_break() {
        let s = server(vec![("/api/repos/o/r/commits/HEAD", 403, b"limit".to_vec()), ("/api/repos/o/b/commits/HEAD", 200, b"<html>".to_vec())]).await;
        let g = GitHub::at(s.hosts.clone()).unwrap();
        assert!(g.commit_of("o/r", "HEAD").await.unwrap_err().contains("in an hour"));
        assert!(g.commit_of("o/b", "HEAD").await.unwrap_err().contains("couldn't be read"));
    }

    /// The real service, read only and not signed in. Run it by hand:
    /// `cargo test --lib real_github -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "uses the network"]
    async fn real_github() {
        let g = GitHub::new().unwrap();
        let got = g.fetch(&parse_link("https://github.com/anthropics/skills").unwrap()).await.unwrap();
        println!("commit {} on {:?}, {} skills", got.commit, got.branch, got.skills.len());
        for c in &got.skills {
            match &c.skill {
                Ok(s) => println!("{}: {} ({} files kept, {} programs, {} left out, {:?})", c.path, s.name, s.files.len(), s.programs.len(), s.left_out.len(), s.license),
                Err(e) => println!("{}: {e}", c.path),
            }
        }
        assert!(got.skills.iter().any(|c| c.skill.is_ok()));
        let one = g.fetch(&parse_link("https://github.com/anthropics/skills/blob/main/skills/internal-comms/SKILL.md").unwrap()).await.unwrap();
        println!("one: {} with {:?}", one.skills[0].path, one.skills[0].skill.as_ref().unwrap().files.iter().map(|f| &f.path).collect::<Vec<_>>());
        assert_eq!(one.skills.len(), 1);

        let tmp = tempfile::tempdir().unwrap();
        let store = super::super::store::Store::new(&tmp.path().join("data"));
        let skill = one.skills[0].skill.clone().unwrap();
        let source = super::super::store::Source::Github { repo: one.repo, path: one.skills[0].path.clone(), branch: one.branch, commit: one.commit };
        store.install(tmp.path(), super::super::store::Scope::Project, &skill, source).unwrap();
        let used = super::super::in_use::read(&store, tmp.path(), &skill.name, None, 1).unwrap();
        println!("{}, outside text: {}, {} characters", used.summary(), used.outside, used.text.chars().count());
        assert!(used.outside);
    }
}
