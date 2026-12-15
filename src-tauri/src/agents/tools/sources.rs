//! The open services the agents can ask without an account or a key: their
//! addresses, the user's switch for each (Settings > Papers and web), and
//! `search_sources`, which searches Wikipedia, GitHub, Stack Exchange and
//! Hacker News through their own documented search APIs. No search engine's
//! result pages are read.
//!
//! Documentation:
//! - Wikipedia: <https://www.mediawiki.org/wiki/API:Search>
//! - GitHub: <https://docs.github.com/en/rest/search/search> (10 searches a
//!   minute without a key)
//! - Stack Exchange: <https://api.stackexchange.com/docs/excerpt-search>
//!   (300 requests a day without a key)
//! - Hacker News: <https://hn.algolia.com/api>

use std::collections::BTreeMap;
use std::time::Duration;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::net::{self, NetCtx};
use super::polite::{self, Report};
use super::{html, web::SearchHit};
use crate::ai::error::{AiError, AiResult};

/// Addresses of the open services. Tests point them at a local mock server.
#[derive(Debug, Clone)]
pub struct OpenServices {
    pub huggingface: String,
    pub hf_viewer: String,
    pub zenodo: String,
    pub openml: String,
    pub datacite: String,
    pub figshare: String,
    pub wikipedia: String,
    pub github: String,
    pub stackexchange: String,
    pub hackernews: String,
}

impl Default for OpenServices {
    fn default() -> Self {
        OpenServices {
            huggingface: "https://huggingface.co".into(),
            hf_viewer: "https://datasets-server.huggingface.co".into(),
            zenodo: "https://zenodo.org/api".into(),
            openml: "https://www.openml.org/api/v1/json".into(),
            datacite: "https://api.datacite.org".into(),
            figshare: "https://api.figshare.com/v2".into(),
            wikipedia: "https://en.wikipedia.org/w/api.php".into(),
            github: "https://api.github.com".into(),
            stackexchange: "https://api.stackexchange.com/2.3".into(),
            hackernews: "https://hn.algolia.com/api/v1".into(),
        }
    }
}

/// Which open services the agents may ask. All on by default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct OpenSet {
    pub huggingface: bool,
    pub zenodo: bool,
    pub openml: bool,
    pub datacite: bool,
    pub figshare: bool,
    pub wikipedia: bool,
    pub github: bool,
    pub stackexchange: bool,
    pub hackernews: bool,
}

impl Default for OpenSet {
    fn default() -> Self {
        OpenSet {
            huggingface: true,
            zenodo: true,
            openml: true,
            datacite: true,
            figshare: true,
            wikipedia: true,
            github: true,
            stackexchange: true,
            hackernews: true,
        }
    }
}

impl OpenSet {
    fn slot(&mut self, name: &str) -> Option<&mut bool> {
        Some(match name {
            "huggingface" => &mut self.huggingface,
            "zenodo" => &mut self.zenodo,
            "openml" => &mut self.openml,
            "datacite" => &mut self.datacite,
            "figshare" => &mut self.figshare,
            "wikipedia" => &mut self.wikipedia,
            "github" => &mut self.github,
            "stackexchange" => &mut self.stackexchange,
            "hackernews" => &mut self.hackernews,
            _ => return None,
        })
    }

    pub fn has(mut self, name: &str) -> bool {
        self.slot(name).is_some_and(|on| *on)
    }

    /// Turns the named services on or off; the others stay as they are.
    pub fn apply(&mut self, patch: &BTreeMap<String, bool>) -> AiResult<()> {
        let mut next = *self;
        for (name, on) in patch {
            *next.slot(name).ok_or_else(|| AiError::invalid("Texo doesn't know that source."))? = *on;
        }
        *self = next;
        Ok(())
    }

    pub fn any_dataset(self) -> bool {
        DATASET_SOURCES.iter().any(|s| self.has(s))
    }

    pub fn any_place(self) -> bool {
        PLACES.iter().any(|s| self.has(s))
    }
}

pub const DATASET_SOURCES: &[&str] = &["huggingface", "zenodo", "openml", "datacite", "figshare"];
pub const PLACES: &[&str] = &["wikipedia", "github", "stackexchange", "hackernews"];

/// The name people know a source by.
pub fn label(name: &str) -> &'static str {
    match name {
        "huggingface" => "Hugging Face",
        "zenodo" => "Zenodo",
        "openml" => "OpenML",
        "datacite" => "DataCite",
        "figshare" => "Figshare",
        "wikipedia" => "Wikipedia",
        "github" => "GitHub",
        "stackexchange" => "Stack Exchange",
        "hackernews" => "Hacker News",
        _ => "Unknown source",
    }
}

/// The source names asked for, as Texo writes them ("Hugging Face" →
/// "huggingface"), without the ones the user turned off. Those become
/// notes. An unknown name is an error the model can fix.
pub fn pick(asked: Option<&[String]>, known: &'static [&'static str], on: OpenSet) -> AiResult<(Vec<&'static str>, Vec<String>)> {
    let wanted: Vec<&'static str> = match asked {
        None => known.to_vec(),
        Some(list) => {
            let mut out = Vec::new();
            for raw in list {
                let name: String = raw.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
                let name = match name.as_str() {
                    "hf" | "huggingfacehub" => "huggingface",
                    "stackoverflow" => "stackexchange",
                    "hn" => "hackernews",
                    n => n,
                };
                let Some(k) = known.iter().find(|k| **k == name) else {
                    return Err(AiError::invalid(format!("There is no source \"{}\". Use: {}.", net::cap_chars(raw, 40).0, known.join(", "))));
                };
                if !out.contains(k) {
                    out.push(*k);
                }
            }
            out
        }
    };
    let (on_now, off): (Vec<_>, Vec<_>) = wanted.into_iter().partition(|s| on.has(s));
    if on_now.is_empty() {
        return Err(AiError::invalid("The user turned these sources off in Settings > Papers and web, so they can't be asked."));
    }
    // Only worth a word when the model asked for it by name.
    let notes = if asked.is_some() { off.into_iter().map(|s| format!("{} is turned off in Settings.", label(s))).collect() } else { Vec::new() };
    Ok((on_now, notes))
}

// ------------------------------------------------------- search_sources --

const GAP: Duration = Duration::from_millis(700);
/// GitHub allows ten searches a minute without a key.
const GITHUB_GAP: Duration = Duration::from_secs(6);
const TTL: Duration = Duration::from_secs(30 * 60);
const MAX_SNIPPET: usize = 300;
pub const MAX_PER_PLACE: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlaceHits {
    pub place: String,
    pub hits: Vec<SearchHit>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SourcesResult {
    pub query: String,
    pub places: Vec<PlaceHits>,
    pub problems: Vec<String>,
}

impl SourcesResult {
    pub fn count(&self) -> usize {
        self.places.iter().map(|p| p.hits.len()).sum()
    }

    pub fn to_tool_text(&self) -> String {
        let mut out = format!("Results for \"{}\".\n", self.query);
        for p in self.places.iter().filter(|p| !p.hits.is_empty()) {
            out.push_str(&format!("\n{}:\n", p.place));
            for (i, h) in p.hits.iter().enumerate() {
                out.push_str(&format!("{}. {}\n   {}\n", i + 1, h.title, h.url));
                if !h.snippet.is_empty() {
                    out.push_str(&format!("   {}\n", h.snippet));
                }
            }
        }
        let counts: Vec<(String, usize)> = self.places.iter().map(|p| (p.place.clone(), p.hits.len())).collect();
        out.push('\n');
        out.push_str(&polite::sources_line(&counts, &self.problems));
        if self.count() == 0 {
            out.push_str("\nNothing found. Try fewer or other words.");
        } else {
            out.push_str("\nUse fetch_url to read a page before you rely on it.");
        }
        out
    }
}

/// Searches the named places at once. One failing never fails the others.
pub async fn search_sources(ctx: &NetCtx, query: &str, asked: Option<&[String]>, site: Option<&str>, limit: usize, report: Report<'_>) -> AiResult<SourcesResult> {
    let query = clean_query(query)?;
    let (places, mut problems) = pick(asked, PLACES, ctx.open)?;
    let site = stack_site(site)?;
    let n = limit.clamp(1, MAX_PER_PLACE);
    let has = |p: &str| places.contains(&p);
    let (w, g, s, h) = tokio::join!(
        polite::one(has("wikipedia"), label("wikipedia"), report, wikipedia(ctx, &query, n, report)),
        polite::one(has("github"), label("github"), report, github(ctx, &query, n, report)),
        polite::one(has("stackexchange"), label("stackexchange"), report, stackexchange(ctx, &query, &site, n, report)),
        polite::one(has("hackernews"), label("hackernews"), report, hackernews(ctx, &query, n, report)),
    );
    let mut out = Vec::new();
    let mut failed = 0;
    for r in [w?, g?, s?, h?].into_iter().flatten() {
        failed += usize::from(r.problem.is_some());
        problems.extend(r.problem.map(|p| format!("{}: {p}", r.label)));
        out.push(PlaceHits { place: r.label.to_string(), hits: r.items });
    }
    if failed == out.len() {
        return Err(AiError::new(crate::ai::error::Kind::Network, format!("None of the sources answered. {}", problems.join(" "))));
    }
    Ok(SourcesResult { query, places: out, problems })
}

pub fn clean_query(q: &str) -> AiResult<String> {
    let q = q.split_whitespace().collect::<Vec<_>>().join(" ");
    if q.is_empty() || q.chars().count() > 250 {
        return Err(AiError::invalid("Give a short search query (a few words)."));
    }
    Ok(q)
}

/// The Stack Exchange site to search; questions about LaTeX by default.
fn stack_site(site: Option<&str>) -> AiResult<String> {
    let s = site.unwrap_or("tex").trim().to_lowercase();
    let s = s.trim_end_matches(".stackexchange.com").trim_end_matches(".com");
    if s.is_empty() || s.len() > 40 || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return Err(AiError::invalid("`site` must be the name of a Stack Exchange site, such as tex, stats or stackoverflow."));
    }
    Ok(s.to_string())
}

/// Where a question of that site is read.
fn stack_link(site: &str, id: u64) -> String {
    let host = match site {
        "stackoverflow" | "superuser" | "serverfault" | "askubuntu" | "stackapps" => format!("{site}.com"),
        s if s.contains('.') => s.to_string(),
        s => format!("{s}.stackexchange.com"),
    };
    format!("https://{host}/q/{id}")
}

fn text(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// HTML from a service as one line of plain text.
pub fn plain(s: &str, max: usize) -> String {
    let t = if s.contains('<') { html::html_to_text(s).text } else { html::decode_entities(s) };
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let (cut, more) = net::cap_chars(&t, max);
    if more {
        format!("{cut}…")
    } else {
        cut
    }
}

fn web_link(u: &str) -> Option<String> {
    Url::parse(u).ok().filter(|u| matches!(u.scheme(), "http" | "https")).map(|u| u.to_string())
}

/// Asks with a cache in front.
async fn cached(
    ctx: &NetCtx,
    url: Url,
    name: &'static str,
    gap: Duration,
    report: Report<'_>,
    read: impl Fn(&Value) -> Vec<SearchHit> + Send + Sync,
) -> AiResult<Vec<SearchHit>> {
    let key = format!("open|{url}");
    if let Some(hit) = net::cache_get::<Vec<SearchHit>>(&key) {
        return Ok(hit);
    }
    let found = polite::json(ctx, ctx.client()?.get(url), label(name), gap, report).await?.map(|v| read(&v)).unwrap_or_default();
    net::cache_put(&key, &found, TTL);
    Ok(found)
}

fn items<'v>(v: &'v Value, k: &str) -> impl Iterator<Item = &'v Value> {
    v.get(k).and_then(Value::as_array).into_iter().flatten()
}

async fn wikipedia(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<SearchHit>> {
    let limit = n.to_string();
    let url = net::with_query(
        &ctx.services.open.wikipedia,
        &[("action", "query"), ("list", "search"), ("srsearch", q), ("srlimit", &limit), ("format", "json"), ("formatversion", "2")],
    )?;
    cached(ctx, url, "wikipedia", GAP, report, move |v| {
        let Some(query) = v.get("query") else { return Vec::new() };
        items(query, "search")
            .filter_map(|r| {
                let title = text(r, "title");
                let mut page = Url::parse("https://en.wikipedia.org/wiki/").ok()?;
                page.path_segments_mut().ok()?.pop_if_empty().push(&title.replace(' ', "_"));
                (!title.is_empty()).then(|| SearchHit { title, url: page.to_string(), snippet: plain(&text(r, "snippet"), MAX_SNIPPET) })
            })
            .take(n)
            .collect()
    })
    .await
}

async fn github(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<SearchHit>> {
    let limit = n.to_string();
    let url = net::with_query(&format!("{}/search/repositories", ctx.services.open.github), &[("q", q), ("per_page", &limit)])?;
    cached(ctx, url, "github", GITHUB_GAP, report, move |v| {
        items(v, "items")
            .filter_map(|r| {
                let mut facts = Vec::new();
                if let Some(s) = r.get("stargazers_count").and_then(Value::as_u64) {
                    facts.push(format!("{s} stars"));
                }
                facts.extend(Some(text(r, "language")).filter(|l| !l.is_empty()));
                if let Some(l) = r.get("license").and_then(|l| l.get("spdx_id")).and_then(Value::as_str).filter(|l| *l != "NOASSERTION") {
                    facts.push(format!("licence {l}"));
                }
                let pushed: String = text(r, "pushed_at").chars().take(10).collect();
                if !pushed.is_empty() {
                    facts.push(format!("last change {pushed}"));
                }
                let about = plain(&text(r, "description"), MAX_SNIPPET);
                let about = if about.is_empty() { facts.join(", ") } else { format!("{about} ({})", facts.join(", ")) };
                Some(SearchHit { title: text(r, "full_name"), url: web_link(&text(r, "html_url"))?, snippet: about })
            })
            .take(n)
            .collect()
    })
    .await
}

async fn stackexchange(ctx: &NetCtx, q: &str, site: &str, n: usize, report: Report<'_>) -> AiResult<Vec<SearchHit>> {
    let limit = n.to_string();
    let url = net::with_query(
        &format!("{}/search/excerpts", ctx.services.open.stackexchange),
        &[("q", q), ("site", site), ("order", "desc"), ("sort", "relevance"), ("pagesize", &limit)],
    )?;
    let site = site.to_string();
    cached(ctx, url, "stackexchange", GAP, report, move |v| {
        let mut seen = Vec::new();
        items(v, "items")
            .filter_map(|r| {
                let id = r.get("question_id").and_then(Value::as_u64)?;
                // A question and its answers are separate results.
                if seen.contains(&id) {
                    return None;
                }
                seen.push(id);
                let score = r.get("question_score").or_else(|| r.get("score")).and_then(Value::as_i64).unwrap_or(0);
                let solved = if r.get("has_accepted_answer").and_then(Value::as_bool) == Some(true) { ", has an accepted answer" } else { "" };
                Some(SearchHit {
                    title: plain(&text(r, "title"), 200),
                    url: stack_link(&site, id),
                    snippet: format!("{} (score {score}{solved})", plain(&text(r, "excerpt"), MAX_SNIPPET)),
                })
            })
            .take(n)
            .collect()
    })
    .await
}

async fn hackernews(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<SearchHit>> {
    let limit = n.to_string();
    let url = net::with_query(&format!("{}/search", ctx.services.open.hackernews), &[("query", q), ("tags", "story"), ("hitsPerPage", &limit)])?;
    cached(ctx, url, "hackernews", GAP, report, move |v| {
        items(v, "hits")
            .filter_map(|r| {
                let id = text(r, "objectID");
                if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
                    return None;
                }
                let talk = format!("https://news.ycombinator.com/item?id={id}");
                let count = |k: &str| r.get(k).and_then(Value::as_u64).unwrap_or(0);
                let day: String = text(r, "created_at").chars().take(10).collect();
                let about = format!("{} points, {} comments, {day}. Discussion: {talk}", count("points"), count("num_comments"));
                Some(SearchHit { title: plain(&text(r, "title"), 200), url: web_link(&text(r, "url")).unwrap_or(talk), snippet: about })
            })
            .take(n)
            .collect()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::tools::polite::silent;
    use crate::agents::types::{SourceChip, SourceState};
    use crate::ai::error::Kind;
    use crate::ai::http::Cancel;
    use crate::ai::mock::{runtime, Canned, MockServer};
    use serde_json::json;
    use std::sync::Mutex;

    const WIKIPEDIA: &str = include_str!("fixtures/wikipedia_search.json");
    const GITHUB: &str = include_str!("fixtures/github_repositories.json");
    const STACK: &str = include_str!("fixtures/stackexchange_excerpts.json");
    const HN: &str = include_str!("fixtures/hackernews_search.json");

    fn fixture(t: &str) -> Canned {
        Canned::json(200, serde_json::from_str(t).unwrap())
    }

    fn ctx() -> NetCtx {
        let mut c = NetCtx::new(Cancel::default());
        c.services.pacing = false;
        c
    }

    #[test]
    fn searches_all_four_and_survives_one_failing() {
        let wiki = MockServer::start(vec![fixture(WIKIPEDIA)]);
        let gh = MockServer::start(vec![fixture(GITHUB)]);
        let se = MockServer::start(vec![fixture(STACK)]);
        let hn = MockServer::start(vec![Canned::json(500, json!({}))]);
        let mut c = ctx();
        c.services.open.wikipedia = format!("{}/w/api.php", wiki.base_url);
        c.services.open.github = gh.base_url.clone();
        c.services.open.stackexchange = format!("{}/2.3", se.base_url);
        c.services.open.hackernews = hn.base_url.clone();
        let chips: Mutex<Vec<SourceChip>> = Mutex::default();
        let report = |s: SourceChip| chips.lock().unwrap().push(s);
        let r = runtime().block_on(search_sources(&c, "  booktabs   column ", None, None, 5, &report)).unwrap();
        assert_eq!(r.query, "booktabs column");
        let of = |p: &str| &r.places.iter().find(|x| x.place == p).unwrap().hits;
        assert_eq!(of("Wikipedia")[0].url, "https://en.wikipedia.org/wiki/Diffusion_model");
        assert!(of("Wikipedia")[0].snippet.starts_with("diffusion models, also known as"), "{:?}", of("Wikipedia")[0]);
        assert_eq!(of("GitHub")[0].title, "overleaf/overleaf");
        assert!(of("GitHub")[0].snippet.contains("stars"), "{:?}", of("GitHub")[0]);
        assert_eq!(of("Stack Exchange")[0].url, "https://tex.stackexchange.com/q/739497");
        assert!(!of("Stack Exchange")[0].snippet.contains('<'), "{:?}", of("Stack Exchange")[0]);
        assert!(of("Hacker News").is_empty());
        let t = r.to_tool_text();
        assert!(t.contains("Note: Hacker News: Hacker News is having trouble"), "{t}");
        assert!(t.contains("fetch_url"));
        // Requests: the documented parameters, and nothing about the user.
        assert!(wiki.recorded()[0].path.contains("list=search&srsearch=booktabs+column&srlimit=5"));
        assert!(gh.recorded()[0].path.starts_with("/search/repositories?q=booktabs+column&per_page=5"));
        assert!(se.recorded()[0].path.starts_with("/2.3/search/excerpts?q=booktabs+column&site=tex"));
        let agent = wiki.recorded()[0].header("user-agent").unwrap().to_string();
        assert!(agent.starts_with("Texo/") && !agent.contains('@'));
        let chips = chips.into_inner().unwrap();
        assert!(chips.iter().any(|c| c.source == "Hacker News" && c.state == SourceState::Degraded));
        assert!(chips.iter().any(|c| c.source == "GitHub" && c.state == SourceState::Ok));
    }

    #[test]
    fn hacker_news_hits_fall_back_to_the_discussion() {
        let hn = MockServer::start(vec![fixture(HN)]);
        let mut c = ctx();
        c.services.open.hackernews = hn.base_url.clone();
        let asked = ["Hacker News".to_string()];
        let r = runtime().block_on(search_sources(&c, "latex replacement", Some(&asked), None, 5, &silent)).unwrap();
        assert_eq!(r.places.len(), 1);
        let h = &r.places[0].hits;
        assert_eq!(h[0].url, "https://lwn.net/Articles/1037577/");
        assert!(h[0].snippet.contains("https://news.ycombinator.com/item?id=45393842"));
        // Asked again: from the cache.
        runtime().block_on(search_sources(&c, "latex replacement", Some(&asked), None, 5, &silent)).unwrap();
        assert_eq!(hn.recorded().len(), 1);
    }

    #[test]
    fn switched_off_sources_are_never_asked() {
        let mut c = ctx();
        c.open.apply(&BTreeMap::from([("wikipedia".to_string(), false)])).unwrap();
        assert!(!c.open.wikipedia && c.open.github);
        let only = ["wikipedia".to_string()];
        let e = runtime().block_on(search_sources(&c, "x", Some(&only), None, 3, &silent)).unwrap_err();
        assert!(e.message.contains("turned these sources off"), "{}", e.message);
        let (on, notes) = pick(Some(&["wikipedia".into(), "GitHub".into()]), PLACES, c.open).unwrap();
        assert_eq!(on, ["github"]);
        assert_eq!(notes, ["Wikipedia is turned off in Settings."]);
        let (_, quiet) = pick(None, PLACES, c.open).unwrap();
        assert!(quiet.is_empty());
        let e = pick(Some(&["google".into()]), PLACES, c.open).unwrap_err();
        assert_eq!(e.kind, Kind::InvalidInput);
        assert!(e.message.contains("wikipedia, github"));
        assert!(OpenSet::default().apply(&BTreeMap::from([("google".to_string(), true)])).is_err());
    }

    #[test]
    fn stack_exchange_sites() {
        assert_eq!(stack_site(None).unwrap(), "tex");
        assert_eq!(stack_site(Some("stats.stackexchange.com")).unwrap(), "stats");
        assert_eq!(stack_site(Some("stackoverflow.com")).unwrap(), "stackoverflow");
        assert!(stack_site(Some("a/b?c")).is_err());
        assert_eq!(stack_link("stackoverflow", 5), "https://stackoverflow.com/q/5");
        assert_eq!(stack_link("mathoverflow.net", 5), "https://mathoverflow.net/q/5");
    }
}
