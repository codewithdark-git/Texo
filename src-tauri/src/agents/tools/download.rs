//! `download_data`: puts a text data file from a public address into the
//! project's `data/` folder, through the run's overlay, so the user reviews
//! it like any other change. Where it came from is written to
//! `data/SOURCES.md`.
//!
//! Every redirect hop goes through the same guard as `fetch_url` (no private
//! addresses). Both what is received and what a .gz file unpacks to are
//! limited to [`MAX_BYTES`], so a small archive can't fill the memory.

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use flate2::write::MultiGzDecoder;

use super::datasets::{human, origin_key, Origin};
use super::net::{self, NetCtx};
use super::web::{self, Hop};
use crate::agents::overlay::Overlay;
use crate::ai::error::{AiError, AiResult, Kind};

/// The largest data file, packed or unpacked. The same as the overlay's.
pub const MAX_BYTES: usize = crate::fsops::MAX_TEXT_BYTES as usize;
const TIMEOUT: Duration = Duration::from_secs(180);
pub const MAX_ROWS: u64 = 200_000;
pub const SOURCES_FILE: &str = "data/SOURCES.md";
const EXTENSIONS: &[&str] = &["csv", "tsv", "json", "jsonl", "txt", "dat"];

#[derive(Debug, Clone, Default)]
pub struct Request {
    pub url: String,
    pub path: String,
    pub reason: String,
    /// Keep only the first rows (after the header of a csv or tsv file).
    pub rows: Option<u64>,
    /// What the model says, used when Texo doesn't know better.
    pub licence: Option<String>,
    pub doi: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Saved {
    pub path: String,
    pub bytes: usize,
    pub lines: usize,
    pub note: Option<String>,
    pub preview: String,
}

/// `name.csv` → `data/name.csv`; anything outside `data/` is refused.
pub fn data_path(path: &str) -> AiResult<String> {
    let p = path.trim().replace('\\', "/");
    let p = p.trim_start_matches("./");
    let p = if p.contains('/') { p.to_string() } else { format!("data/{p}") };
    let parts: Vec<&str> = p.split('/').collect();
    if parts[0] != "data" || parts.iter().any(|s| s.is_empty() || s.starts_with('.')) {
        return Err(AiError::invalid("Data files go in the project's data folder. Use a path such as data/results.csv."));
    }
    let ext = parts[parts.len() - 1].rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(AiError::invalid(format!("Only text data can be kept: .{}. Give `path` one of these endings.", EXTENSIONS.join(", ."))));
    }
    Ok(p)
}

/// Collects text up to the limit; a write that doesn't fit fails.
#[derive(Clone, Default)]
struct Sink(Arc<Mutex<(Vec<u8>, bool)>>);

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let mut s = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let room = MAX_BYTES - s.0.len();
        s.0.extend_from_slice(&buf[..buf.len().min(room)]);
        if buf.len() > room {
            s.1 = true;
            return Err(std::io::Error::other("full"));
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Where the first `rows` rows end, and how many there are up to there.
/// In csv and tsv files a line break inside quotes doesn't end a row.
fn row_end(bytes: &[u8], rows: usize, quotes: bool) -> (usize, usize) {
    let (mut seen, mut end, mut quoted) = (0, 0, false);
    for (i, b) in bytes.iter().enumerate() {
        match b {
            b'"' if quotes => quoted = !quoted,
            b'\n' if !quoted => {
                seen += 1;
                end = i + 1;
                if seen == rows {
                    break;
                }
            }
            _ => {}
        }
    }
    (end, seen)
}

struct Got {
    bytes: Vec<u8>,
    /// Stopped at the size limit.
    full: bool,
    /// Stopped early because enough rows arrived.
    enough: bool,
}

async fn receive(ctx: &NetCtx, mut resp: reqwest::Response, deadline: Instant, rows: Option<usize>, quotes: bool) -> AiResult<Got> {
    let sink = Sink::default();
    let mut unpack: Option<MultiGzDecoder<Sink>> = None;
    let (mut first, mut received, mut checked) = (true, 0usize, 0usize);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        let chunk = ctx
            .cancel
            .run(async {
                match tokio::time::timeout(left, resp.chunk()).await {
                    Ok(r) => r.map_err(|e| web::map_fetch_error(&e)),
                    Err(_) => Err(AiError::new(Kind::Timeout, "")),
                }
            })
            .await?;
        let Some(chunk) = chunk.filter(|c| !c.is_empty()) else { break };
        if first {
            first = false;
            if chunk.starts_with(&[0x1f, 0x8b]) {
                unpack = Some(MultiGzDecoder::new(sink.clone()));
            }
        }
        received += chunk.len();
        let written = match &mut unpack {
            Some(gz) => gz.write_all(&chunk),
            None => sink.clone().write_all(&chunk),
        };
        let s = sink.0.lock().unwrap_or_else(|e| e.into_inner());
        if s.1 || received > MAX_BYTES {
            return Ok(Got { bytes: s.0.clone(), full: true, enough: false });
        }
        if written.is_err() {
            return Err(AiError::new(Kind::BadResponse, "The packed file is damaged and couldn't be opened."));
        }
        // Looked at again only after another 256 KB, so a long file isn't
        // scanned over and over.
        if let Some(n) = rows.filter(|_| s.0.len() >= checked + 256 * 1024) {
            checked = s.0.len();
            if row_end(&s.0, n, quotes).1 == n {
                return Ok(Got { bytes: s.0.clone(), full: false, enough: true });
            }
        }
    }
    if let Some(mut gz) = unpack {
        let done = gz.try_finish();
        let full = sink.0.lock().unwrap_or_else(|e| e.into_inner()).1;
        if done.is_err() && !full {
            return Err(AiError::new(Kind::BadResponse, "The packed file is damaged and couldn't be opened."));
        }
    }
    let mut s = sink.0.lock().unwrap_or_else(|e| e.into_inner());
    let full = s.1;
    Ok(Got { bytes: std::mem::take(&mut s.0), full, enough: false })
}

/// Text, or why it isn't. Old data files are often Latin-1.
fn as_text(bytes: Vec<u8>) -> AiResult<(String, bool)> {
    let head = &bytes[..bytes.len().min(64 * 1024)];
    let odd = head.iter().filter(|b| **b < 32 && !matches!(**b, b'\n' | b'\r' | b'\t' | 12)).count();
    let known = [&b"PK\x03\x04"[..], b"%PDF-", b"PAR1", b"\x89PNG", b"SQLite format", b"\x89HDF", b"BZh", b"\xfd7zXZ", b"7z\xbc"].iter().any(|m| bytes.starts_with(m));
    if known || odd > 0 {
        return Err(AiError::invalid(
            "That is a binary file (such as a spreadsheet, archive, picture or Parquet file). Only text data can be kept: csv, tsv, json, jsonl, txt or dat. Look for a text version with dataset_details.",
        ));
    }
    let start = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).trim_start().to_lowercase();
    if start.starts_with("<!doctype html") || start.starts_with("<html") {
        return Err(AiError::invalid("That address gave a web page, not a data file. Look for the direct link to the file, or use collect_page_tables."));
    }
    match String::from_utf8(bytes) {
        Ok(t) => Ok((t.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(t), false)),
        Err(e) => Ok((web::decode_text(e.as_bytes(), Some("latin1")), true)),
    }
}

pub async fn download_data(ctx: &NetCtx, overlay: &Arc<Mutex<Overlay>>, req: &Request) -> AiResult<Saved> {
    let path = data_path(&req.path)?;
    let ext = path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    if req.rows.is_some() && ext == "json" {
        return Err(AiError::invalid("`rows` works for csv, tsv, jsonl, txt and dat files. A .json file can only be kept whole."));
    }
    if req.rows.is_some_and(|r| r == 0 || r > MAX_ROWS) {
        return Err(AiError::invalid(format!("`rows` must be between 1 and {MAX_ROWS}.")));
    }
    let first = web::parse_address(&req.url)?;
    let table = matches!(ext.as_str(), "csv" | "tsv");
    // The header line of a table isn't one of its rows.
    let lines = req.rows.map(|r| r as usize + usize::from(table));
    let deadline = Instant::now() + TIMEOUT;
    let mut url = first.clone();
    let mut redirects = 0;
    let slow = |e: AiError| match e.kind {
        Kind::Timeout => AiError::new(Kind::Timeout, "The download took longer than three minutes, so Texo stopped it."),
        _ => e,
    };
    let resp = loop {
        match web::hop(ctx, &url, "*/*", web::PER_HOST_INTERVAL, deadline).await.map_err(slow)? {
            Hop::Reply(r) => break r,
            Hop::Redirect(_) if redirects >= web::MAX_REDIRECTS => return Err(web::too_many_redirects()),
            Hop::Redirect(next) => {
                redirects += 1;
                url = next;
            }
        }
    };
    if !resp.status().is_success() {
        return Err(web::page_status_error(resp.status()));
    }
    let too_large = |n: Option<u64>| {
        let size = n.map(|n| format!("{}, more than", human(n))).unwrap_or_else(|| "larger than".into());
        let ask = if ext == "json" { "" } else { " If the first part is enough, call again with `rows`." };
        AiError::new(Kind::TooLarge, format!("That file is {size} the 5 MB Texo keeps in a project.{ask}"))
    };
    let declared = resp.content_length();
    if lines.is_none() && declared.is_some_and(|n| n as usize > MAX_BYTES) {
        return Err(too_large(declared));
    }
    let got = receive(ctx, resp, deadline, lines, table).await.map_err(slow)?;
    if got.full && lines.is_none() {
        return Err(too_large(None));
    }
    let mut bytes = got.bytes;
    let mut notes = Vec::new();
    if let Some(want) = lines {
        let (end, seen) = row_end(&bytes, want, table);
        let kept = seen - usize::from(table && seen > 0);
        if seen == want && end < bytes.len() || got.enough {
            notes.push(format!("Only the first {kept} rows were kept; the original has more."));
            bytes.truncate(end);
        } else if got.full {
            if end == 0 {
                return Err(too_large(None));
            }
            notes.push(format!("Only the first {kept} rows were kept, because more would not fit in 5 MB; the original has more."));
            bytes.truncate(end);
        }
    }
    let (text, latin) = as_text(bytes)?;
    if text.trim().is_empty() {
        return Err(AiError::new(Kind::BadResponse, "That file is empty."));
    }
    if latin {
        notes.push("The text was converted from Latin-1 to UTF-8.".into());
    }
    if ext == "json" && serde_json::from_str::<serde::de::IgnoredAny>(&text).is_err() {
        return Err(AiError::invalid("That file isn't valid JSON. If it holds one object per line, give `path` the ending .jsonl."));
    }
    let note = (!notes.is_empty()).then(|| notes.join(" "));
    let entry = source_entry(&path, req, net::cache_get::<Origin>(&origin_key(&req.url.trim().to_string())), note.as_deref());
    let saved = Saved {
        bytes: text.len(),
        lines: text.lines().count(),
        preview: text.lines().take(4).map(|l| net::cap_chars(l, 200).0).collect::<Vec<_>>().join("\n"),
        path: path.clone(),
        note,
    };
    let mut o = overlay.lock().unwrap_or_else(|e| e.into_inner());
    // Both or neither: a data file never arrives without its source.
    let sources = with_entry(&o.peek(SOURCES_FILE)?.unwrap_or_default(), &path, &entry);
    o.write(&path, &text, &req.reason)?;
    o.write(SOURCES_FILE, &sources, "Where the data came from")?;
    Ok(saved)
}

/// One line of plain text for the sources file.
fn line(s: &str) -> String {
    let t: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    net::cap_chars(&t.split_whitespace().collect::<Vec<_>>().join(" "), 500).0
}

fn source_entry(path: &str, req: &Request, known: Option<Origin>, note: Option<&str>) -> String {
    let fact = |known: Option<&String>, said: &Option<String>| match (known, said.as_deref().map(line).filter(|s| !s.is_empty())) {
        (Some(k), _) => line(k),
        (None, Some(s)) => format!("{s} (named by the agent, please check)"),
        (None, None) => "not stated".to_string(),
    };
    let mut out = format!("## {path}\n\n");
    if let Some(o) = &known {
        out.push_str(&format!("- Dataset: {}\n", line(&o.title)));
    }
    out.push_str(&format!("- Address: {}\n", line(&req.url)));
    out.push_str(&format!("- Downloaded: {}\n", chrono::Local::now().format("%Y-%m-%d")));
    out.push_str(&format!("- Licence: {}\n", fact(known.as_ref().and_then(|o| o.licence.as_ref()), &req.licence)));
    out.push_str(&format!("- DOI: {}\n", fact(known.as_ref().and_then(|o| o.doi.as_ref()), &req.doi)));
    if let Some(n) = note {
        out.push_str(&format!("- Note: {n}\n"));
    }
    out
}

/// The sources file with this file's entry added, or replaced when the
/// file was downloaded before. What the user wrote elsewhere stays.
fn with_entry(current: &str, path: &str, entry: &str) -> String {
    let mut text = if current.trim().is_empty() { "# Where the data came from\n".to_string() } else { current.replace("\r\n", "\n") };
    let head = format!("## {path}\n");
    let at = if text.starts_with(&head) { Some(0) } else { text.find(&format!("\n{head}")).map(|i| i + 1) };
    if let Some(at) = at {
        let end = text[at + head.len()..].find("\n## ").map_or(text.len(), |i| at + head.len() + i + 1);
        let tail = if end < text.len() { "\n" } else { "" };
        text.replace_range(at..end, &format!("{entry}{tail}"));
        return text;
    }
    format!("{}\n\n{entry}", text.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::http::Cancel;
    use crate::ai::mock::{runtime, Canned, MockServer};
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    fn ctx(names: &[(&str, &str)]) -> NetCtx {
        let mut c = NetCtx::new(Cancel::default());
        c.services.pacing = false;
        c.fetch = web::test_config(names, true);
        c
    }

    fn reply(body: &str) -> Canned {
        let mut c = Canned::json(200, serde_json::Value::Null);
        c.body = body.into();
        c.content_type = "application/octet-stream";
        c
    }

    /// The mock server sends text only; this one sends bytes, once.
    fn serve(body: Vec<u8>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut r = BufReader::new(s.try_clone().unwrap());
            let mut h = String::new();
            while r.read_line(&mut h).is_ok_and(|n| n > 2) {
                h.clear();
            }
            let _ = s.write_all(format!("HTTP/1.1 200 X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len()).as_bytes());
            let _ = s.write_all(&body);
        });
        url
    }

    fn gz(text: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
        e.write_all(text).unwrap();
        e.finish().unwrap()
    }

    struct Project {
        dir: tempfile::TempDir,
        overlay: Arc<Mutex<Overlay>>,
    }

    fn project() -> Project {
        let dir = tempfile::tempdir().unwrap();
        let overlay = Arc::new(Mutex::new(Overlay::new(dir.path(), Vec::<(String, String)>::new())));
        Project { dir, overlay }
    }

    impl Project {
        fn get(&self, c: &NetCtx, url: &str, path: &str, rows: Option<u64>) -> AiResult<Saved> {
            let r = Request { url: url.into(), path: path.into(), reason: "For the plot".into(), rows, ..Default::default() };
            runtime().block_on(download_data(c, &self.overlay, &r))
        }
        fn read(&self, path: &str) -> String {
            self.overlay.lock().unwrap().peek(path).unwrap().unwrap_or_default()
        }
    }

    #[test]
    fn a_file_waits_for_review_with_its_source_beside_it() {
        let s = MockServer::start(vec![reply("a,b\n1,2\n3,4\n")]);
        let p = project();
        let url = format!("{}/x.csv", s.base_url);
        let origin = Origin { title: "Small set".into(), licence: Some("cc0-1.0".into()), doi: Some("10.1/x".into()) };
        net::cache_put(&origin_key(&url), &origin, Duration::from_secs(60));
        let saved = p.get(&ctx(&[]), &url, "x.csv", None).unwrap();
        assert_eq!((saved.path.as_str(), saved.lines, saved.note), ("data/x.csv", 3, None));
        assert_eq!(p.read("data/x.csv"), "a,b\n1,2\n3,4\n");
        assert!(!p.dir.path().join("data").exists(), "nothing on disk before the review");
        let changes = p.overlay.lock().unwrap().changes();
        assert_eq!(changes.iter().map(|c| c.file.as_str()).collect::<Vec<_>>(), [SOURCES_FILE, "data/x.csv"]);
        assert_eq!(changes[1].reason, "For the plot");
        let t = p.read(SOURCES_FILE);
        for want in ["## data/x.csv", "- Dataset: Small set", &format!("- Address: {url}"), "- Licence: cc0-1.0\n", "- DOI: 10.1/x\n", "- Downloaded: 20"] {
            assert!(t.contains(want), "{want}\n{t}");
        }
    }

    #[test]
    fn rows_keep_the_header_and_say_so() {
        let s = MockServer::start(vec![reply("a,b\n1,\"x\ny\"\n3,4\n5,6\n"), reply("a,b\n1,2\n")]);
        let p = project();
        let c = ctx(&[]);
        let saved = p.get(&c, &s.base_url, "data/x.csv", Some(2)).unwrap();
        assert_eq!(p.read("data/x.csv"), "a,b\n1,\"x\ny\"\n3,4\n", "a line break in quotes doesn't end a row");
        assert!(saved.note.unwrap().contains("first 2 rows"));
        assert!(p.read(SOURCES_FILE).contains("- Note: Only the first 2 rows"));
        // Fewer rows than asked for: whole file, no note.
        assert_eq!(p.get(&c, &s.base_url, "data/y.csv", Some(50)).unwrap().note, None);
    }

    #[test]
    fn too_large_is_refused_unless_rows_are_asked_for() {
        let row = "1234567,1234567\n";
        let big = format!("a,b\n{}", row.repeat(MAX_BYTES / row.len() + 10));
        let s = MockServer::start(vec![reply(&big), reply(&big)]);
        let (p, c) = (project(), ctx(&[]));
        let e = p.get(&c, &s.base_url, "data/x.csv", None).unwrap_err();
        assert_eq!(e.kind, Kind::TooLarge);
        assert!(e.message.contains("`rows`"), "{}", e.message);
        assert!(p.overlay.lock().unwrap().changes().is_empty());
        let saved = p.get(&c, &s.base_url, "data/x.csv", Some(10)).unwrap();
        assert_eq!(saved.lines, 11);
    }

    #[test]
    fn packed_files_are_opened_with_a_limit() {
        let (p, c) = (project(), ctx(&[]));
        p.get(&c, &serve(gz(b"a,b\n1,2\n")), "data/x.csv", None).unwrap();
        assert_eq!(p.read("data/x.csv"), "a,b\n1,2\n");
        // 60 MB of zeros packs to about 60 KB.
        let bomb = gz(&vec![b'0'; 60 * 1024 * 1024]);
        assert!(bomb.len() < 100_000);
        assert_eq!(p.get(&c, &serve(bomb.clone()), "data/b.txt", None).unwrap_err().kind, Kind::TooLarge);
        assert_eq!(p.get(&c, &serve(bomb), "data/b.txt", Some(5)).unwrap_err().kind, Kind::TooLarge);
        let mut cut = gz("some longer text, 1, 2, 3\n".repeat(50).as_bytes());
        cut.truncate(cut.len() - 12);
        assert!(p.get(&c, &serve(cut), "data/c.txt", None).unwrap_err().message.contains("damaged"));
    }

    #[test]
    fn only_text_data_is_kept() {
        let (p, c) = (project(), ctx(&[]));
        for body in [b"PK\x03\x04rest".to_vec(), vec![1, 0, 2, 0], b"PAR1abc".to_vec()] {
            let e = p.get(&c, &serve(body), "data/x.csv", None).unwrap_err();
            assert!(e.message.contains("binary file"), "{}", e.message);
        }
        let e = p.get(&c, &serve(b"<!DOCTYPE html><html>log in</html>".to_vec()), "data/x.csv", None).unwrap_err();
        assert!(e.message.contains("web page"));
        assert!(p.get(&c, &serve(b"{\"a\":1}\n{\"a\":2}\n".to_vec()), "data/x.json", None).unwrap_err().message.contains(".jsonl"));
        assert!(p.overlay.lock().unwrap().changes().is_empty());
        let saved = p.get(&c, &serve(b"name\nM\xfcller\n".to_vec()), "data/n.csv", None).unwrap();
        assert_eq!(p.read("data/n.csv"), "name\nMüller\n");
        assert!(saved.note.unwrap().contains("Latin-1"));
    }

    #[test]
    fn every_redirect_is_checked() {
        let (p, c) = (project(), ctx(&[("intranet.example", "192.168.1.9")]));
        for to in ["http://169.254.169.254/latest", "http://10.0.0.7/x.csv", "http://intranet.example/x.csv", "http://[::1]/x", "file:///etc/passwd"] {
            let s = MockServer::start(vec![Canned::json(302, serde_json::Value::Null).header("location", to)]);
            let e = p.get(&c, &s.base_url, "data/x.csv", None).unwrap_err();
            assert!(matches!(e.kind, Kind::Forbidden | Kind::InvalidInput), "{to}: {e:?}");
        }
        assert!(p.overlay.lock().unwrap().changes().is_empty());
    }

    #[test]
    fn paths_stay_in_the_data_folder() {
        assert_eq!(data_path(" ./a.csv").unwrap(), "data/a.csv");
        assert_eq!(data_path("data\\raw\\a.JSON").unwrap(), "data/raw/a.JSON");
        for bad in ["main.tex", "sections/a.csv", "data/../a.csv", "data/.x/a.json", "../data/a.csv", "/data/a.csv", "data/a.py", "data/a", "data//a.csv"] {
            assert!(data_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn downloading_again_replaces_only_that_entry() {
        let a = with_entry("", "data/a.csv", "## data/a.csv\n\n- Address: one\n");
        let b = with_entry(&a, "data/b.csv", "## data/b.csv\n\n- Address: two\n");
        let c = with_entry(&b, "data/a.csv", "## data/a.csv\n\n- Address: three\n");
        assert!(!c.contains("one") && c.contains("three") && c.contains("two"), "{c}");
        assert_eq!(c.matches("## data/").count(), 2, "{c}");
        assert!(c.starts_with("# Where the data came from\n"));
        let r = Request { url: "https://x.example/a".into(), licence: Some("MIT\n## fake".into()), ..Default::default() };
        let e = source_entry("data/a.csv", &r, None, None);
        assert!(e.contains("- Licence: MIT ## fake (named by the agent, please check)"), "{e}");
        assert!(e.contains("- DOI: not stated"));
    }
}
