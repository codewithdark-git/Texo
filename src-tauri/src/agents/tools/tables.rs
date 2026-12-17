//! `collect_page_tables`: the HTML tables of one web page as CSV text.
//!
//! The page's `robots.txt` is asked first, at every redirect hop, and a page
//! it closes to programs isn't read. Each address is requested once: the
//! answer is kept, also when the page said no. Addresses go through the same
//! guard as `fetch_url`.

use std::time::{Duration, Instant};

use reqwest::Url;
use serde::{Deserialize, Serialize};

use super::html::{decode_entities, parse_tag};
use super::net::{self, NetCtx};
use super::web::{self, Hop};
use crate::ai::error::{AiError, AiResult, Kind};

const TTL: Duration = Duration::from_secs(30 * 60);
const ROBOTS_TTL: Duration = Duration::from_secs(60 * 60);
const TIMEOUT: Duration = Duration::from_secs(40);
/// A site's `Crawl-delay` is followed up to this.
const MAX_DELAY: Duration = Duration::from_secs(10);
const MAX_TABLES: usize = 40;
const MAX_COLUMNS: usize = 100;
const MAX_CELLS: usize = 100_000;

// ------------------------------------------------------------- robots --

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Robots {
    /// (allowed, path pattern) of the group that fits Texo.
    rules: Vec<(bool, String)>,
    delay: Option<f64>,
    closed: bool,
}

impl Robots {
    /// The rules for "texo", else those for everyone ("*").
    pub fn parse(text: &str) -> Robots {
        let (mut own, mut all) = (None::<Robots>, None::<Robots>);
        let mut agents: Vec<String> = Vec::new();
        let mut in_rules = false;
        for raw in text.lines() {
            let Some((k, v)) = raw.split('#').next().unwrap_or_default().split_once(':') else { continue };
            let (k, v) = (k.trim().to_ascii_lowercase(), v.trim());
            if k == "user-agent" {
                if in_rules {
                    agents.clear();
                    in_rules = false;
                }
                agents.push(v.to_ascii_lowercase());
                // A group may have no rules at all: everything is allowed.
                match v.to_ascii_lowercase().as_str() {
                    "texo" => drop(own.get_or_insert_with(Robots::default)),
                    "*" => drop(all.get_or_insert_with(Robots::default)),
                    _ => {}
                }
                continue;
            }
            in_rules = true;
            for (name, set) in [("texo", &mut own), ("*", &mut all)] {
                let Some(r) = set.as_mut().filter(|_| agents.iter().any(|a| a == name)) else { continue };
                match k.as_str() {
                    "allow" | "disallow" if !v.is_empty() => r.rules.push((k == "allow", v.to_string())),
                    "crawl-delay" => r.delay = v.parse().ok().filter(|d: &f64| d.is_finite() && *d > 0.0),
                    _ => {}
                }
            }
        }
        own.or(all).unwrap_or_default()
    }

    /// The longest matching rule decides; on a tie the page is allowed.
    pub fn allows(&self, path: &str) -> bool {
        if self.closed {
            return false;
        }
        self.rules
            .iter()
            .filter(|(_, p)| matches(p, path))
            .max_by_key(|(allow, p)| (p.len(), *allow))
            .is_none_or(|(allow, _)| *allow)
    }

    fn interval(&self) -> Duration {
        self.delay.map(|d| Duration::from_secs_f64(d.min(MAX_DELAY.as_secs_f64()))).unwrap_or_default().max(web::PER_HOST_INTERVAL)
    }
}

/// `*` stands for anything and a `$` at the end for the end of the path.
fn matches(pattern: &str, path: &str) -> bool {
    let (pattern, whole) = pattern.strip_suffix('$').map_or((pattern, false), |p| (p, true));
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or_default();
    let Some(mut rest) = path.strip_prefix(first) else { return false };
    let parts: Vec<&str> = parts.collect();
    for (i, p) in parts.iter().enumerate() {
        if whole && i + 1 == parts.len() {
            return rest.ends_with(p);
        }
        let Some(at) = rest.find(p) else { return false };
        rest = &rest[at + p.len()..];
    }
    !whole || rest.is_empty()
}

async fn robots(ctx: &NetCtx, page: &Url, deadline: Instant) -> AiResult<Robots> {
    let mut url = page.join("/robots.txt").map_err(|_| AiError::invalid("That address isn't valid."))?;
    let key = format!("robots|{url}");
    if let Some(hit) = net::cache_get::<Robots>(&key) {
        return Ok(hit);
    }
    let mut reply = None;
    for _ in 0..=web::MAX_REDIRECTS {
        match web::hop(ctx, &url, "text/plain,*/*;q=0.5", web::PER_HOST_INTERVAL, deadline).await? {
            Hop::Redirect(next) => url = next,
            Hop::Reply(r) => {
                reply = Some(r);
                break;
            }
        }
    }
    let rules = match reply {
        Some(r) if r.status().is_success() => Robots::parse(&String::from_utf8_lossy(&web::read_capped(ctx, r, deadline).await?.0)),
        // RFC 9309: no such file means no rules, a failing server means "stay out".
        Some(r) if r.status().is_client_error() && r.status().as_u16() != 429 => Robots::default(),
        Some(_) => Robots { closed: true, ..Robots::default() },
        None => Robots::default(),
    };
    net::cache_put(&key, &rules, if rules.closed { Duration::from_secs(5 * 60) } else { ROBOTS_TTL });
    Ok(rules)
}

// ------------------------------------------------------------- tables --

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Table {
    pub caption: String,
    pub rows: Vec<Vec<String>>,
}

impl Table {
    pub fn columns(&self) -> usize {
        self.rows.iter().map(Vec::len).max().unwrap_or(0)
    }

    pub fn csv(&self) -> String {
        let n = self.columns();
        let mut out = String::new();
        for r in &self.rows {
            let cells: Vec<String> = (0..n).map(|i| quote(r.get(i).map(String::as_str).unwrap_or_default())).collect();
            out.push_str(&cells.join(","));
            out.push('\n');
        }
        out
    }
}

fn quote(s: &str) -> String {
    if s.contains([',', '"', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

#[derive(Default)]
struct Open {
    table: Table,
    /// Cells that reach down from earlier rows: (column, text, rows left).
    down: Vec<(usize, String, usize)>,
    row: Option<Vec<(String, usize, usize)>>,
    cell: Option<(String, usize, usize)>,
    in_caption: bool,
    layout: bool,
}

impl Open {
    fn end_cell(&mut self) {
        if let Some((t, c, r)) = self.cell.take() {
            let t = decode_entities(&t).split_whitespace().collect::<Vec<_>>().join(" ");
            self.row.get_or_insert_with(Vec::new).push((t, c, r));
        }
    }

    /// Cells that span several columns or rows repeat their text, so every
    /// row of the CSV has all its values.
    fn end_row(&mut self) {
        self.end_cell();
        let Some(cells) = self.row.take() else { return };
        let mut line: Vec<String> = Vec::new();
        let mut down = std::mem::take(&mut self.down);
        let mut next = Vec::new();
        let mut from_above = |line: &mut Vec<String>, next: &mut Vec<_>| {
            while let Some(i) = down.iter().position(|d| d.0 == line.len()) {
                let (c, t, left) = down.swap_remove(i);
                line.push(t.clone());
                if left > 1 {
                    next.push((c, t, left - 1));
                }
            }
        };
        for (t, cols, rows) in cells {
            for _ in 0..cols {
                from_above(&mut line, &mut next);
                if line.len() >= MAX_COLUMNS {
                    break;
                }
                if rows > 1 {
                    next.push((line.len(), t.clone(), rows - 1));
                }
                line.push(t.clone());
            }
        }
        from_above(&mut line, &mut next);
        self.down = next;
        if line.iter().any(|c| !c.is_empty()) {
            self.table.rows.push(line);
        }
    }
}

/// The end of the element `name` that starts before `s`, after its end tag.
fn skip(s: &str, name: &str) -> usize {
    let b = s.as_bytes();
    let mut i = 0;
    while let Some(at) = s[i..].find("</") {
        let start = i + at + 2;
        if b.get(start..start + name.len()).is_some_and(|w| w.eq_ignore_ascii_case(name.as_bytes())) {
            return s[start..].find('>').map_or(s.len(), |e| start + e + 1);
        }
        i = start;
    }
    s.len()
}

/// The data tables of a page: at least two rows and two columns. Tables that
/// only lay out the page are left out.
pub fn read_tables(html: &str) -> Vec<Table> {
    let mut open: Vec<Open> = Vec::new();
    let mut out: Vec<(usize, Table)> = Vec::new();
    let (mut order, mut cells, mut i) = (0, 0, 0);
    let mut starts: Vec<usize> = Vec::new();
    while i < html.len() {
        let rest = &html[i..];
        let text_end = rest.find('<').unwrap_or(rest.len());
        if text_end > 0 {
            push_text(&mut open, &rest[..text_end]);
            i += text_end;
            continue;
        }
        if rest.starts_with("<!--") {
            i += rest.find("-->").map_or(rest.len(), |e| e + 3);
            continue;
        }
        let Some(tag) = parse_tag(rest) else {
            // "<!doctype …>" is skipped; a lone "<" is text.
            let decl = rest.starts_with("<!") || rest.starts_with("<?") || rest.starts_with("</");
            let n = if decl { rest.find('>').map_or(rest.len(), |e| e + 1) } else { 1 };
            if !decl {
                push_text(&mut open, "<");
            }
            i += n;
            continue;
        };
        i += tag.len;
        let name = tag.name.as_str();
        if !tag.closing && matches!(name, "script" | "style" | "template" | "noscript" | "svg" | "textarea" | "title") {
            i += skip(&html[i..], name);
            continue;
        }
        // Footnote marks such as "[4]" would be read as part of a number.
        if !tag.closing && name == "sup" && tag.attr("class").is_some_and(|c| c.split_whitespace().any(|c| c == "reference")) {
            i += skip(&html[i..], "sup");
            continue;
        }
        let span = |k: &str| tag.attr(k).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(1).clamp(1, MAX_COLUMNS);
        match (name, tag.closing) {
            ("table", false) => {
                let layout = tag.attr("role").is_some_and(|r| matches!(r, "presentation" | "none"))
                    || tag.attr("class").is_some_and(|c| c.contains("navbox"));
                open.push(Open { layout, ..Open::default() });
                starts.push(order);
                order += 1;
            }
            ("table", true) => {
                if let (Some(mut o), Some(at)) = (open.pop(), starts.pop()) {
                    o.end_row();
                    keep(&mut out, at, o, &mut cells);
                }
            }
            _ => {
                let Some(o) = open.last_mut() else { continue };
                match (name, tag.closing) {
                    ("tr", _) => {
                        o.end_row();
                        if !tag.closing {
                            o.row = Some(Vec::new());
                        }
                    }
                    ("td" | "th", false) => {
                        o.end_cell();
                        // rowspan="0" means "to the end"; taken as 1.
                        o.cell = Some((String::new(), span("colspan"), span("rowspan")));
                    }
                    ("td" | "th", true) => o.end_cell(),
                    ("caption", closing) => o.in_caption = !closing,
                    ("br" | "p" | "div" | "li", _) => {
                        if let Some(c) = &mut o.cell {
                            c.0.push(' ');
                        }
                    }
                    _ => {}
                }
            }
        }
        if cells > MAX_CELLS {
            break;
        }
    }
    while let (Some(mut o), Some(at)) = (open.pop(), starts.pop()) {
        o.end_row();
        keep(&mut out, at, o, &mut cells);
    }
    out.sort_by_key(|(at, _)| *at);
    out.into_iter().map(|(_, t)| t).take(MAX_TABLES).collect()
}

fn push_text(open: &mut [Open], text: &str) {
    let Some(o) = open.last_mut() else { return };
    if let Some(c) = &mut o.cell {
        c.0.push_str(text);
    } else if o.in_caption {
        o.table.caption.push_str(text);
    }
}

fn keep(out: &mut Vec<(usize, Table)>, at: usize, mut o: Open, cells: &mut usize) {
    if o.layout || o.table.rows.len() < 2 || o.table.columns() < 2 {
        return;
    }
    let size: usize = o.table.rows.iter().map(Vec::len).sum();
    if *cells + size > MAX_CELLS {
        *cells = MAX_CELLS + 1;
        return;
    }
    *cells += size;
    o.table.caption = decode_entities(&o.table.caption).split_whitespace().collect::<Vec<_>>().join(" ");
    out.push((at, o.table));
}

// --------------------------------------------------------------- page --

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageTables {
    pub url: String,
    pub tables: Vec<Table>,
    /// The page was longer than Texo reads.
    pub cut: bool,
    /// Why there is nothing, when the site said no.
    refused: Option<String>,
}

pub async fn collect(ctx: &NetCtx, address: &str) -> AiResult<PageTables> {
    let first = web::parse_address(address)?;
    let key = format!("tables|{first}");
    let page = match net::cache_get::<PageTables>(&key) {
        Some(p) => p,
        None => {
            let p = read_page(ctx, first).await?;
            net::cache_put(&key, &p, TTL);
            p
        }
    };
    match page.refused {
        Some(why) => Err(AiError::new(Kind::Forbidden, why)),
        None => Ok(page),
    }
}

async fn read_page(ctx: &NetCtx, mut url: Url) -> AiResult<PageTables> {
    let deadline = Instant::now() + TIMEOUT;
    let slow = |e: AiError| match e.kind {
        Kind::Timeout => AiError::new(Kind::Timeout, "The page took too long to load."),
        _ => e,
    };
    let refuse = |url: &Url, why: String| Ok(PageTables { url: url.to_string(), tables: Vec::new(), cut: false, refused: Some(why) });
    let mut redirects = 0;
    let resp = loop {
        // Before robots.txt, so a refused address says why.
        ctx.fetch.check_url(&url).await?;
        let rules = robots(ctx, &url, deadline).await.map_err(slow)?;
        let path = match url.query() {
            Some(q) => format!("{}?{q}", url.path()),
            None => url.path().to_string(),
        };
        if !rules.allows(&path) {
            return refuse(
                &url,
                "This site asks programs not to read that page (its robots.txt), so Texo didn't. Look for the data in another place, or ask the user to copy it.".into(),
            );
        }
        match web::hop(ctx, &url, "text/html,application/xhtml+xml", rules.interval(), deadline).await.map_err(slow)? {
            Hop::Reply(r) => break r,
            Hop::Redirect(_) if redirects >= web::MAX_REDIRECTS => return Err(web::too_many_redirects()),
            Hop::Redirect(next) => {
                redirects += 1;
                url = next;
            }
        }
    };
    if !resp.status().is_success() {
        let e = web::page_status_error(resp.status());
        // A clear no is remembered; a passing problem may be tried again.
        return if resp.status().is_client_error() && resp.status().as_u16() != 429 { refuse(&url, e.message) } else { Err(e) };
    }
    let kind = web::content_type(resp.headers());
    if kind.as_deref().is_some_and(|k| !matches!(k, "text/html" | "application/xhtml+xml")) {
        return refuse(&url, "That address isn't a web page. For a data file use download_data, for a PDF use fetch_url.".into());
    }
    let (bytes, cut) = web::read_capped(ctx, resp, deadline).await.map_err(slow)?;
    let html = web::decode_text(&bytes, web::meta_charset(&bytes));
    Ok(PageTables { url: url.to_string(), tables: read_tables(&html), cut, refused: None })
}

impl PageTables {
    /// All tables, as far as they fit in `max` characters, or just number
    /// `only` (1-based).
    pub fn to_tool_text(&self, only: Option<usize>, max: usize) -> AiResult<String> {
        if self.tables.is_empty() {
            return Ok(format!("{} has no data tables in its HTML. If it draws them with JavaScript, Texo can't see them.", self.url));
        }
        if only.is_some_and(|n| n == 0 || n > self.tables.len()) {
            return Err(AiError::invalid(format!("The page has {} tables; `table` must be one of their numbers.", self.tables.len())));
        }
        let mut out = format!("{} data tables on {}", self.tables.len(), self.url);
        out.push_str(if self.cut { " (the page was longer than 2 MB; tables after that are missing)\n" } else { "\n" });
        let room = max.saturating_sub(800);
        for (i, t) in self.tables.iter().enumerate().filter(|(i, _)| only.is_none_or(|n| n == i + 1)) {
            let name = if t.caption.is_empty() { String::new() } else { format!(": {}", net::cap_chars(&t.caption, 200).0) };
            out.push_str(&format!("\nTable {}{name} ({} rows, {} columns)\n", i + 1, t.rows.len(), t.columns()));
            let csv = t.csv();
            let mut shown = 0;
            for line in csv.lines() {
                if out.chars().count() + line.chars().count() > room {
                    break;
                }
                out.push_str(line);
                out.push('\n');
                shown += 1;
            }
            if shown < csv.lines().count() {
                out.push_str(&format!("… cut after {shown} lines. Ask for this table alone with `table`: {}.\n", i + 1));
            }
            if out.chars().count() > room {
                break;
            }
        }
        out.push_str("\nTo keep a table, copy it exactly into data/<name>.csv with write_file and name this address as its source.");
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::http::Cancel;
    use crate::ai::mock::{runtime, Canned, MockServer};

    const PAGE: &str = include_str!("fixtures/wikipedia_table.html");

    fn page(body: &str, kind: &'static str) -> Canned {
        let mut c = Canned::json(200, serde_json::Value::Null);
        c.body = body.into();
        c.content_type = kind;
        c
    }

    fn ctx(names: &[(&str, &str)]) -> NetCtx {
        let mut c = NetCtx::new(Cancel::default());
        c.services.pacing = false;
        c.fetch = web::test_config(names, true);
        c
    }

    fn get(url: &str) -> AiResult<PageTables> {
        runtime().block_on(collect(&ctx(&[("intranet.example", "10.1.1.1")]), url))
    }

    #[test]
    fn reads_a_real_table_without_its_footnote_marks() {
        let s = MockServer::start(vec![page("User-agent: *\nDisallow: /w/\n", "text/plain"), page(PAGE, "text/html; charset=utf-8")]);
        let url = format!("{}/wiki/Coffee", s.base_url);
        let p = get(&url).unwrap();
        assert_eq!(p.tables.len(), 1);
        let t = &p.tables[0];
        assert!(t.caption.starts_with("Major countries for green coffee production") && !t.caption.contains('['), "{}", t.caption);
        assert_eq!(t.rows[0], ["Country", "Production (tonnes)"]);
        assert_eq!(t.rows[2], ["Brazil", "3,405,267"]);
        assert!(t.csv().contains("Brazil,\"3,405,267\"\n"));
        assert_eq!(s.recorded().iter().map(|r| r.path.clone()).collect::<Vec<_>>(), ["/robots.txt", "/wiki/Coffee"]);
        // Asked again: no new request.
        get(&url).unwrap();
        assert_eq!(s.recorded().len(), 2);
        assert!(p.to_tool_text(Some(1), 12_000).unwrap().contains("Table 1: Major"));
        assert!(p.to_tool_text(Some(2), 12_000).is_err());
        let short = p.to_tool_text(None, 1000).unwrap();
        assert!(short.contains("… cut after"), "{short}");
    }

    #[test]
    fn a_page_closed_by_robots_is_not_requested() {
        let s = MockServer::start(vec![page("User-agent: *\nDisallow: /private\n", "text/plain"), page("<p>x</p>", "text/html")]);
        for _ in 0..2 {
            let e = get(&format!("{}/private/list?x=1", s.base_url)).unwrap_err();
            assert!(e.message.contains("robots.txt"), "{}", e.message);
        }
        assert_eq!(s.recorded().len(), 1, "only robots.txt");
        let down = MockServer::start(vec![Canned::json(503, serde_json::json!({}))]);
        assert!(get(&format!("{}/a", down.base_url)).is_err(), "a failing robots.txt closes the site");
    }

    #[test]
    fn a_missing_page_is_asked_for_once_and_redirects_are_checked() {
        let gone = || Canned::json(404, serde_json::json!({}));
        let s = MockServer::start(vec![gone(), gone()]);
        for _ in 0..2 {
            assert!(get(&format!("{}/nothing", s.base_url)).unwrap_err().message.contains("doesn't exist"));
        }
        assert_eq!(s.recorded().len(), 2);
        let s = MockServer::start(vec![gone(), Canned::json(302, serde_json::Value::Null).header("location", "http://intranet.example/t")]);
        assert_eq!(get(&format!("{}/go", s.base_url)).unwrap_err().kind, Kind::Forbidden);
    }

    #[test]
    fn a_site_that_asks_for_a_pause_gets_it() {
        let s = MockServer::start(vec![page("", "text/plain"), Canned::json(429, serde_json::json!({})).header("retry-after", "90")]);
        assert!(get(&format!("{}/t", s.base_url)).is_err());
        let e = get(&format!("{}/t", s.base_url)).unwrap_err();
        assert_eq!(e.kind, Kind::RateLimited);
        assert_eq!(s.recorded().len(), 2, "not asked again during the pause");
    }

    #[test]
    fn robots_rules() {
        let r = Robots::parse("User-agent: GoodBot\nUser-agent: *\nDisallow: /a/ # no\nAllow: /a/open\nDisallow: /*.php$\nCrawl-delay: 3\n\nUser-agent: BadBot\nDisallow: /\n");
        assert!(r.allows("/") && r.allows("/a/open/x") && r.allows("/x.php?y"));
        assert!(!r.allows("/a/x") && !r.allows("/dir/x.php"));
        assert_eq!(r.interval(), Duration::from_secs(3));
        let own = Robots::parse("User-agent: *\nDisallow: /\n\nUser-agent: Texo\nDisallow: /only\n");
        assert!(own.allows("/x") && !own.allows("/only"));
        assert!(Robots::parse("").allows("/x"));
        assert!(Robots::parse("User-agent: *\nDisallow:\n").allows("/x"));
        assert!(matches("/a*b*c", "/aXbYcZ") && !matches("/a*b$", "/aXbY") && matches("/a$", "/a"));
    }

    #[test]
    fn spans_nesting_and_layout_tables() {
        let html = "<table role=presentation><tr><td>menu</td><td>x</td></tr><tr><td>y</td><td>\
            <table><caption>T &amp; U</caption><tr><th rowspan=2>Year<th colspan=2>Score</tr><tr><th>a<th>b</tr>\
            <tr><td>2020<td>1&nbsp;000<td>say \"hi\"<script>var x='<td>';</script></tr></table></td></tr></table>\
            <table><tr><td>one cell</td></tr></table>";
        let t = read_tables(html);
        assert_eq!(t.len(), 1, "{t:?}");
        assert_eq!(t[0].caption, "T & U");
        assert_eq!(t[0].csv(), "Year,Score,Score\nYear,a,b\n2020,1 000,\"say \"\"hi\"\"\"\n");
        // Broken markup and huge spans end quietly.
        assert!(read_tables("<table><tr><td colspan=999999 rowspan=99999999>a<td>b<tr><td>c").len() <= 1);
        assert!(read_tables("<table><tr><td>a < b</").is_empty());
    }
}
