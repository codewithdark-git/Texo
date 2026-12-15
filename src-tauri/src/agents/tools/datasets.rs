//! `search_datasets` and `dataset_details`: open research data from Hugging
//! Face, Zenodo, OpenML, DataCite and Figshare. None needs an account or a
//! key. The sources are asked at the same time, and one that fails becomes a
//! note instead of failing the search.
//!
//! Two limits of the services themselves: OpenML's documented API finds
//! datasets by their exact name only, and Figshare can't sort by how well an
//! item fits, so Texo searches its titles and asks for the most viewed.

use std::collections::HashSet;
use std::time::Duration;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::bibtex;
use super::literature;
use super::net::{self, NetCtx};
use super::polite::{self, Report};
use super::sources::{clean_query, label, pick, plain, DATASET_SOURCES};
use crate::ai::error::{AiError, AiResult, Kind};

const TTL: Duration = Duration::from_secs(30 * 60);
const GAP: Duration = Duration::from_millis(700);
/// Zenodo allows 30 searches a minute, Figshare asks for one a second.
const ZENODO_GAP: Duration = Duration::from_secs(2);
const FIGSHARE_GAP: Duration = Duration::from_secs(1);
pub const MAX_DATASETS: usize = 20;
/// At most this many datasets in a step's `data`, for the task page.
const MAX_STEP_DATASETS: usize = 10;
const MAX_DESCRIPTION: usize = 260;
const MAX_FILES: usize = 40;
const MAX_COLUMNS: usize = 60;
const SAMPLE_ROWS: usize = 5;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dataset {
    pub title: String,
    /// The source's name for `dataset_details`, e.g. "huggingface".
    pub source: String,
    pub source_label: String,
    pub id: String,
    pub doi: Option<String>,
    pub url: String,
    pub licence: Option<String>,
    pub size: Option<String>,
    pub year: Option<i32>,
    pub description: String,
    pub downloads: Option<u64>,
    /// Other sources that list the same dataset.
    #[serde(default)]
    pub also_in: Vec<String>,
    /// Another DOI of the same dataset (all versions together).
    #[serde(default, skip_serializing)]
    pub other_doi: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DatasetSearch {
    pub query: String,
    pub items: Vec<Dataset>,
    /// (source, how many it gave) for every source asked.
    pub counts: Vec<(String, usize)>,
    pub problems: Vec<String>,
}

fn facts(d: &Dataset) -> String {
    let mut f = vec![format!("source: {}, id: {}", d.source, d.id)];
    f.extend(d.year.map(|y| format!("year: {y}")));
    f.push(format!("licence: {}", d.licence.as_deref().unwrap_or("not stated")));
    f.extend(d.size.as_ref().map(|s| format!("size: {s}")));
    f.extend(d.downloads.map(|n| format!("downloads: {n}")));
    f.extend(d.doi.as_ref().map(|s| format!("DOI: {s}")));
    f.join(", ")
}

impl DatasetSearch {
    pub fn to_tool_text(&self) -> String {
        let mut out = format!("Datasets for \"{}\":\n", self.query);
        for (i, d) in self.items.iter().enumerate() {
            out.push_str(&format!("\n{}. {}\n   {}\n   {}\n", i + 1, d.title, facts(d), d.url));
            if !d.description.is_empty() {
                out.push_str(&format!("   {}\n", d.description));
            }
            if !d.also_in.is_empty() {
                out.push_str(&format!("   Also in {}.\n", d.also_in.join(", ")));
            }
        }
        out.push('\n');
        out.push_str(&polite::sources_line(&self.counts, &self.problems));
        out.push_str(if self.items.is_empty() {
            "\nNothing found. Try fewer or other words."
        } else {
            "\nUse dataset_details with a source and id to see files, columns and how to cite it."
        });
        out
    }
}

/// The datasets of a step, for the task page.
pub fn step_data(items: &[Dataset]) -> Value {
    json!({ "datasets": items.iter().take(MAX_STEP_DATASETS).collect::<Vec<_>>() })
}

// ------------------------------------------------------------- reading --

fn text(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| match x {
        Value::String(s) => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    })
    .filter(|s| !s.is_empty())
}

fn list<'v>(v: &'v Value, k: &str) -> &'v [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
}

fn year(s: Option<String>) -> Option<i32> {
    s?.get(..4)?.parse().ok().filter(|y| (1500..=2200).contains(y))
}

fn doi_of(s: Option<String>) -> Option<String> {
    s.map(|d| bibtex::clean_doi(&d)).filter(|d| d.starts_with("10."))
}

pub fn human(n: u64) -> String {
    match n {
        0..=1023 => format!("{n} B"),
        1024..=1_048_575 => format!("{:.1} KB", n as f64 / 1024.0),
        1_048_576..=1_073_741_823 => format!("{:.1} MB", n as f64 / 1_048_576.0),
        _ => format!("{:.1} GB", n as f64 / 1_073_741_824.0),
    }
}

fn base(source: &str, id: String, title: String, url: String) -> Dataset {
    Dataset { title: plain(&title, 300), source: source.into(), source_label: label(source).into(), id, url, ..Dataset::default() }
}

fn read_hf(v: &Value) -> Option<Dataset> {
    let id = text(v, "id")?;
    let tags: Vec<&str> = list(v, "tags").iter().filter_map(Value::as_str).collect();
    let tag = |p: &str| tags.iter().find_map(|t| t.strip_prefix(p)).map(str::to_string);
    let mut d = base("huggingface", id.clone(), id.clone(), format!("https://huggingface.co/datasets/{id}"));
    d.doi = doi_of(tag("doi:"));
    d.licence = tag("license:");
    d.size = tag("size_categories:").map(|s| format!("{s} rows"));
    d.year = year(text(v, "createdAt"));
    d.downloads = v.get("downloads").and_then(Value::as_u64);
    d.description = plain(&text(v, "description").unwrap_or_default(), MAX_DESCRIPTION);
    Some(d)
}

fn read_zenodo(v: &Value) -> Option<Dataset> {
    let id = text(v, "id")?;
    let m = v.get("metadata")?;
    let mut d = base("zenodo", id.clone(), text(m, "title")?, format!("https://zenodo.org/records/{id}"));
    d.doi = doi_of(text(v, "doi").or_else(|| text(m, "doi")));
    d.other_doi = doi_of(text(v, "conceptdoi"));
    d.licence = m.get("license").and_then(|l| text(l, "id"));
    let total: u64 = list(v, "files").iter().filter_map(|f| f.get("size").and_then(Value::as_u64)).sum();
    d.size = (total > 0).then(|| human(total));
    d.year = year(text(m, "publication_date"));
    d.downloads = v.get("stats").and_then(|s| s.get("downloads")).and_then(Value::as_u64);
    d.description = plain(&text(m, "description").unwrap_or_default(), MAX_DESCRIPTION);
    Some(d)
}

fn read_openml(v: &Value) -> Option<Dataset> {
    let id = text(v, "did")?;
    let mut d = base("openml", id.clone(), text(v, "name")?, format!("https://www.openml.org/d/{id}"));
    let quality = |name: &str| {
        let q = list(v, "quality").iter().find(|q| q.get("name").and_then(Value::as_str) == Some(name))?;
        text(q, "value")?.parse::<f64>().ok().map(|n| n as u64)
    };
    d.size = match (quality("NumberOfInstances"), quality("NumberOfFeatures")) {
        (Some(r), Some(c)) => Some(format!("{r} rows, {c} columns")),
        (Some(r), None) => Some(format!("{r} rows")),
        _ => None,
    };
    Some(d)
}

fn read_datacite(v: &Value) -> Option<Dataset> {
    let a = v.get("attributes")?;
    let doi = doi_of(text(a, "doi").or_else(|| text(v, "id")))?;
    let title = list(a, "titles").iter().find_map(|t| text(t, "title"))?;
    let mut d = base("datacite", doi.clone(), title, format!("https://doi.org/{doi}"));
    d.doi = Some(doi);
    d.licence = list(a, "rightsList").iter().find_map(|r| text(r, "rightsIdentifier").or_else(|| text(r, "rights")));
    d.size = list(a, "sizes").iter().find_map(Value::as_str).map(str::to_string);
    d.year = a.get("publicationYear").and_then(Value::as_i64).and_then(|y| i32::try_from(y).ok());
    // DataCite counts downloads for few repositories; 0 means "not counted".
    d.downloads = a.get("downloadCount").and_then(Value::as_u64).filter(|n| *n > 0);
    let about = list(a, "descriptions").iter().find_map(|x| text(x, "description")).unwrap_or_default();
    d.description = plain(&about, MAX_DESCRIPTION);
    Some(d)
}

fn read_figshare(v: &Value) -> Option<Dataset> {
    let id = text(v, "id")?;
    let url = text(v, "url_public_html").filter(|u| u.starts_with("https://")).unwrap_or_else(|| format!("https://figshare.com/articles/dataset/_/{id}"));
    let mut d = base("figshare", id, text(v, "title")?, url);
    d.doi = doi_of(text(v, "doi"));
    d.year = year(text(v, "published_date"));
    d.licence = v.get("license").and_then(|l| text(l, "name"));
    d.size = v.get("size").and_then(Value::as_u64).filter(|n| *n > 0).map(human);
    let about = text(v, "description").or_else(|| text(v, "resource_title").map(|t| format!("Belongs to: {t}")));
    d.description = plain(&about.unwrap_or_default(), MAX_DESCRIPTION);
    Some(d)
}

// -------------------------------------------------------------- search --

fn words(s: &str) -> Vec<String> {
    s.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() > 1).map(str::to_string).collect()
}

/// The share of the query's words found in `t`. A word inside a longer one
/// ("iris" in "Irish") counts half.
fn share(query: &[String], t: &str) -> f64 {
    if query.is_empty() {
        return 1.0;
    }
    let has = words(t);
    let fit = |w: &String| {
        if has.contains(w) {
            1.0
        } else if has.iter().any(|h| h.contains(w.as_str())) {
            0.5
        } else {
            0.0
        }
    };
    query.iter().map(fit).sum::<f64>() / query.len() as f64
}

async fn ask(ctx: &NetCtx, req: reqwest::RequestBuilder, name: &str, gap: Duration, report: Report<'_>) -> AiResult<Option<Value>> {
    polite::json(ctx, req, label(name), gap, report).await
}

async fn search_hf(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<Dataset>> {
    // Its search also matches parts of words, most downloaded first: more are
    // asked for, so the better fits are among them.
    let limit = n.max(20).to_string();
    let url = net::with_query(
        &format!("{}/api/datasets", ctx.services.open.huggingface),
        &[("search", q), ("limit", &limit), ("sort", "downloads"), ("direction", "-1"), ("full", "true")],
    )?;
    let v = ask(ctx, ctx.client()?.get(url), "huggingface", GAP, report).await?;
    Ok(v.iter().filter_map(Value::as_array).flatten().filter_map(read_hf).collect())
}

async fn search_zenodo(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<Dataset>> {
    let size = n.min(25).to_string();
    let url = net::with_query(&format!("{}/records", ctx.services.open.zenodo), &[("q", q), ("type", "dataset"), ("size", &size)])?;
    let v = ask(ctx, ctx.client()?.get(url), "zenodo", ZENODO_GAP, report).await?;
    Ok(v.as_ref().and_then(|v| v.get("hits")).map(|h| list(h, "hits").iter().filter_map(read_zenodo).collect()).unwrap_or_default())
}

/// OpenML looks names up exactly, so "air quality" is tried as it is
/// usually written in a name: air-quality and air_quality.
fn openml_names(q: &str) -> Vec<String> {
    let w: Vec<String> = q
        .split_whitespace()
        .map(|w| w.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect())
        .filter(|w: &String| !w.is_empty())
        .collect();
    match w.len() {
        0 => Vec::new(),
        1 => w,
        _ => vec![w.join("-"), w.join("_")],
    }
}

async fn search_openml(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<Dataset>> {
    let mut out: Vec<Dataset> = Vec::new();
    for name in openml_names(q) {
        let url = format!("{}/data/list/data_name/{name}/limit/{}", ctx.services.open.openml, n.min(5));
        let v = ask(ctx, ctx.client()?.get(url), "openml", GAP, report).await?;
        out.extend(v.as_ref().and_then(|v| v.get("data")).into_iter().flat_map(|d| list(d, "dataset")).filter_map(read_openml));
        if !out.is_empty() {
            break;
        }
    }
    Ok(out)
}

async fn search_datacite(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<Dataset>> {
    let size = n.to_string();
    let url = net::with_query(
        &format!("{}/dois", ctx.services.open.datacite),
        &[("query", q), ("resource-type-id", "dataset"), ("page[size]", &size), ("sort", "relevance"), ("disable-facets", "true")],
    )?;
    let v = ask(ctx, ctx.client()?.get(url), "datacite", GAP, report).await?;
    Ok(v.as_ref().map(|v| list(v, "data").iter().filter_map(read_datacite).collect()).unwrap_or_default())
}

async fn search_figshare(ctx: &NetCtx, q: &str, n: usize, report: Report<'_>) -> AiResult<Vec<Dataset>> {
    let w = words(q);
    let titles: Vec<String> = w.iter().map(|w| format!(":title: {w}")).collect();
    let body = json!({"search_for": titles.join(" AND "), "item_type": 3, "page_size": 30, "order": "views", "order_direction": "desc"});
    let req = ctx.client()?.post(format!("{}/articles/search", ctx.services.open.figshare)).json(&body);
    let v = ask(ctx, req, "figshare", FIGSHARE_GAP, report).await?;
    Ok(v.iter()
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(read_figshare)
        .filter(|d| share(&w, &format!("{} {}", d.title, d.description)) >= 0.5)
        .take(n)
        .collect())
}

/// Puts the sources' lists together: the same dataset once (by DOI, or by
/// a long identical title), best match of the words first, and the sources
/// taking turns among equals.
pub fn merge(query: &str, lists: Vec<Vec<Dataset>>, limit: usize) -> Vec<Dataset> {
    let w = words(query);
    let mut all: Vec<(i64, usize, usize, Dataset)> = Vec::new();
    for (s, items) in lists.into_iter().enumerate() {
        for (rank, d) in items.into_iter().enumerate() {
            let fit = share(&w, &d.title) * 2.0 + share(&w, &d.description);
            all.push((-(fit * 4.0).round() as i64, rank, s, d));
        }
    }
    all.sort_by_key(|(fit, rank, s, _)| (*fit, *rank, *s));
    let mut out: Vec<Dataset> = Vec::new();
    for (_, _, _, d) in all {
        let dois = |x: &Dataset| -> HashSet<String> { [&x.doi, &x.other_doi].into_iter().flatten().map(|d| d.to_lowercase()).collect() };
        let same = |x: &Dataset| {
            let title = d.title.to_lowercase();
            !dois(x).is_disjoint(&dois(&d)) || (x.source != d.source && title.chars().count() > 25 && title == x.title.to_lowercase())
        };
        let Some(kept) = out.iter_mut().find(|x| same(x)) else {
            out.push(d);
            continue;
        };
        // DataCite only points at the repository that holds the files.
        let (mut keep, other) = if kept.source == "datacite" && d.source != "datacite" { (d, kept.clone()) } else { (kept.clone(), d) };
        for l in std::iter::once(&other.source_label).chain(&other.also_in) {
            if *l != keep.source_label && !keep.also_in.contains(l) {
                keep.also_in.push(l.clone());
            }
        }
        keep.licence = keep.licence.or(other.licence);
        keep.doi = keep.doi.or(other.doi);
        keep.year = keep.year.or(other.year);
        keep.size = keep.size.or(other.size);
        if keep.description.is_empty() {
            keep.description = other.description;
        }
        *kept = keep;
    }
    out.truncate(limit);
    out
}

pub async fn search_datasets(ctx: &NetCtx, query: &str, asked: Option<&[String]>, limit: usize, report: Report<'_>) -> AiResult<DatasetSearch> {
    let query = clean_query(query)?;
    let (sources, mut problems) = pick(asked, DATASET_SOURCES, ctx.open)?;
    let limit = limit.clamp(1, MAX_DATASETS);
    let has = |s: &str| sources.contains(&s);
    let (h, z, o, d, f) = tokio::join!(
        polite::one(has("huggingface"), label("huggingface"), report, search_hf(ctx, &query, limit, report)),
        polite::one(has("zenodo"), label("zenodo"), report, search_zenodo(ctx, &query, limit, report)),
        polite::one(has("openml"), label("openml"), report, search_openml(ctx, &query, limit, report)),
        polite::one(has("datacite"), label("datacite"), report, search_datacite(ctx, &query, limit, report)),
        polite::one(has("figshare"), label("figshare"), report, search_figshare(ctx, &query, limit, report)),
    );
    let (mut counts, mut lists, mut failed) = (Vec::new(), Vec::new(), 0);
    for r in [h?, z?, o?, d?, f?].into_iter().flatten() {
        failed += usize::from(r.problem.is_some());
        problems.extend(r.problem.map(|p| format!("{}: {p}", r.label)));
        counts.push((r.label.to_string(), r.items.len()));
        lists.push(r.items);
    }
    if failed == lists.len() {
        return Err(AiError::new(Kind::Network, format!("None of the dataset sources answered. {}", problems.join(" "))));
    }
    Ok(DatasetSearch { items: merge(&query, lists, limit), query, counts, problems })
}

// ------------------------------------------------------------- details --

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DataFile {
    pub name: String,
    pub size: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DatasetDetails {
    pub dataset: Dataset,
    pub creators: Vec<String>,
    pub files: Vec<DataFile>,
    /// (name, type)
    pub columns: Vec<(String, String)>,
    /// The first rows, in the columns' order.
    pub rows: Vec<Vec<String>>,
    pub bibtex: Option<String>,
    pub notes: Vec<String>,
}

/// What `download_data` writes next to a file, remembered per address when
/// the details of its dataset were read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Origin {
    pub title: String,
    pub licence: Option<String>,
    pub doi: Option<String>,
}

pub fn origin_key(url: &str) -> String {
    format!("data-origin|{url}")
}

fn extension(name: &str) -> String {
    let lower = name.to_lowercase();
    let stem = lower.strip_suffix(".gz").unwrap_or(&lower);
    match stem.rsplit_once('.') {
        Some((_, e)) if e.len() <= 8 => format!("{e}{}", if stem.len() < lower.len() { ".gz" } else { "" }),
        _ => "no extension".into(),
    }
}

impl DatasetDetails {
    pub fn to_tool_text(&self) -> String {
        let d = &self.dataset;
        let mut out = format!("{}\n{}\n{}\n", d.title, facts(d), d.url);
        if !self.creators.is_empty() {
            out.push_str(&format!("By: {}\n", self.creators.join("; ")));
        }
        if !d.description.is_empty() {
            out.push_str(&format!("\n{}\n", d.description));
        }
        for n in &self.notes {
            out.push_str(&format!("Note: {n}\n"));
        }
        if !self.files.is_empty() {
            out.push_str(&format!("\nFiles ({}):\n", self.files.len()));
            for f in self.files.iter().take(MAX_FILES) {
                let size = f.size.map(human).unwrap_or_else(|| "size unknown".into());
                out.push_str(&format!("- {} ({}, {size}) {}\n", f.name, extension(&f.name), f.url));
            }
            if self.files.len() > MAX_FILES {
                out.push_str(&format!("… {} more files\n", self.files.len() - MAX_FILES));
            }
        }
        if !self.columns.is_empty() {
            let shown: Vec<String> = self.columns.iter().take(MAX_COLUMNS).map(|(n, t)| format!("{n} ({t})")).collect();
            out.push_str(&format!("\nColumns ({}): {}\n", self.columns.len(), shown.join(", ")));
        }
        if !self.rows.is_empty() {
            out.push_str(&format!("\nFirst {} rows:\n", self.rows.len()));
            for r in &self.rows {
                out.push_str(&format!("{}\n", r.iter().take(MAX_COLUMNS).cloned().collect::<Vec<_>>().join(" | ")));
            }
        }
        if let Some(b) = &self.bibtex {
            out.push_str(&format!("\nBibTeX:\n{b}\n"));
        }
        out
    }
}

fn not_found(source: &str, id: &str) -> AiError {
    AiError::new(Kind::NotFound, format!("{} has no dataset \"{}\". Use the id from search_datasets.", label(source), net::cap_chars(id, 80).0))
}

/// The number in "5251825", "10.5281/zenodo.5251825" or a page address.
fn number_id(id: &str) -> Option<String> {
    let tail = id.trim().trim_end_matches('/').rsplit('/').next()?;
    let n = tail.split(|c: char| !c.is_ascii_digit()).max_by_key(|n| n.len())?;
    (!n.is_empty() && n.len() <= 12).then(|| n.to_string())
}

/// `name` or `owner/name`, as Hugging Face writes it.
fn hf_id(id: &str) -> Option<String> {
    let id = id.trim().trim_start_matches("https://huggingface.co/datasets/").trim_matches('/');
    let parts: Vec<&str> = id.split('/').collect();
    let ok = |p: &&str| !p.is_empty() && !p.starts_with('.') && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    (parts.len() <= 2 && parts.iter().all(ok)).then(|| id.to_string())
}

fn cell(v: &Value) -> String {
    let t = match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    };
    plain(&t, 60)
}

pub async fn dataset_details(ctx: &NetCtx, source: &str, id: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let (picked, _) = pick(Some(&[source.to_string()]), DATASET_SOURCES, ctx.open)?;
    let source = picked[0];
    let bad = || not_found(source, id);
    let id = match source {
        "huggingface" => hf_id(id).ok_or_else(bad)?,
        "datacite" => doi_of(Some(id.to_string())).ok_or_else(bad)?,
        _ => number_id(id).ok_or_else(bad)?,
    };
    let key = format!("dataset|{source}|{id}|{}", ctx.services.open.zenodo);
    if let Some(hit) = net::cache_get::<DatasetDetails>(&key) {
        return Ok(hit);
    }
    let mut d = match source {
        "huggingface" => hf_details(ctx, &id, report).await?,
        "zenodo" => zenodo_details(ctx, &id, report).await?,
        "openml" => openml_details(ctx, &id, report).await?,
        "datacite" => datacite_details(ctx, &id, report).await?,
        _ => figshare_details(ctx, &id, report).await?,
    };
    d.bibtex = Some(cite(ctx, &mut d).await?);
    let origin = Origin { title: d.dataset.title.clone(), licence: d.dataset.licence.clone(), doi: d.dataset.doi.clone() };
    for f in d.files.iter().take(MAX_FILES) {
        net::cache_put(&origin_key(&f.url), &origin, Duration::from_secs(6 * 60 * 60));
    }
    net::cache_put(&key, &d, TTL);
    Ok(d)
}

/// The registered BibTeX for a DOI, else an entry from the source's record.
async fn cite(ctx: &NetCtx, d: &mut DatasetDetails) -> AiResult<String> {
    if let Some(doi) = &d.dataset.doi {
        match literature::get_bibtex(ctx, doi).await {
            Ok(b) => return Ok(b.bibtex),
            Err(e) if e.kind == Kind::Cancelled => return Err(e),
            Err(_) => d.notes.push("doi.org didn't send BibTeX, so the entry below is written from the dataset's own page.".into()),
        }
    }
    Ok(own_bibtex(d))
}

fn own_bibtex(d: &DatasetDetails) -> String {
    let clean = |s: &str| s.chars().filter(|c| !matches!(c, '{' | '}' | '\\')).collect::<String>().replace('&', "\\&").replace('%', "\\%").replace('_', "\\_");
    let s = &d.dataset;
    let key: String = format!("{}{}", s.title, s.year.map(|y| y.to_string()).unwrap_or_default()).chars().filter(char::is_ascii_alphanumeric).take(40).collect();
    let mut out = format!("@misc{{{},\n  title = {{{}}},\n", if key.is_empty() { "dataset" } else { &key }, clean(&s.title));
    if !d.creators.is_empty() {
        out.push_str(&format!("  author = {{{}}},\n", d.creators.iter().map(|c| format!("{{{}}}", clean(c))).collect::<Vec<_>>().join(" and ")));
    }
    if let Some(y) = s.year {
        out.push_str(&format!("  year = {{{y}}},\n"));
    }
    if let Some(doi) = &s.doi {
        out.push_str(&format!("  doi = {{{doi}}},\n"));
    }
    out.push_str(&format!("  publisher = {{{}}},\n  url = {{{}}}\n}}", s.source_label, s.url));
    out
}

async fn hf_details(ctx: &NetCtx, id: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let hub = &ctx.services.open.huggingface;
    let get = |url: String| async move { ask(ctx, ctx.client()?.get(url), "huggingface", GAP, report).await };
    let info = get(format!("{hub}/api/datasets/{id}")).await?.ok_or_else(|| not_found("huggingface", id))?;
    let mut d = DatasetDetails { dataset: read_hf(&info).ok_or_else(|| not_found("huggingface", id))?, ..Default::default() };
    d.creators.extend(text(&info, "author"));
    if info.get("gated").is_some_and(|g| g != &json!(false)) {
        d.notes.push("This dataset is only given to people with a Hugging Face account, so Texo can't download it.".into());
    }
    match get(format!("{hub}/api/datasets/{id}/tree/main?recursive=true")).await {
        Ok(tree) => {
            for f in tree.iter().filter_map(Value::as_array).flatten().filter(|f| f.get("type").and_then(Value::as_str) == Some("file")) {
                let Some(name) = text(f, "path") else { continue };
                let Ok(mut url) = Url::parse(&format!("https://huggingface.co/datasets/{id}/resolve/main/")) else { continue };
                if let Ok(mut p) = url.path_segments_mut() {
                    p.pop_if_empty().extend(name.split('/'));
                }
                d.files.push(DataFile { size: f.get("size").and_then(Value::as_u64), url: url.to_string(), name });
            }
        }
        Err(e) if e.kind == Kind::Cancelled => return Err(e),
        Err(e) => d.notes.push(format!("The file list is missing. {}", e.message)),
    }
    match hf_sample(ctx, id, report).await {
        Ok((columns, rows)) => (d.columns, d.rows) = (columns, rows),
        Err(e) if e.kind == Kind::Cancelled => return Err(e),
        Err(e) => d.notes.push(format!("No sample rows. {}", e.message)),
    }
    Ok(d)
}

type Sample = (Vec<(String, String)>, Vec<Vec<String>>);

/// Columns and first rows from the Hugging Face dataset viewer.
async fn hf_sample(ctx: &NetCtx, id: &str, report: Report<'_>) -> AiResult<Sample> {
    let viewer = &ctx.services.open.hf_viewer;
    let url = net::with_query(&format!("{viewer}/splits"), &[("dataset", id)])?;
    let Some(v) = ask(ctx, ctx.client()?.get(url), "huggingface", GAP, report).await? else { return Ok(Default::default()) };
    let splits = list(&v, "splits");
    let Some(split) = splits.iter().find(|s| s.get("split").and_then(Value::as_str) == Some("train")).or(splits.first()) else {
        return Ok(Default::default());
    };
    let (config, name) = (text(split, "config").unwrap_or_default(), text(split, "split").unwrap_or_default());
    let url = net::with_query(&format!("{viewer}/first-rows"), &[("dataset", id), ("config", &config), ("split", &name)])?;
    let Some(v) = ask(ctx, ctx.client()?.get(url), "huggingface", GAP, report).await? else { return Ok(Default::default()) };
    let columns: Vec<(String, String)> = list(&v, "features")
        .iter()
        .filter_map(|f| {
            let t = f.get("type").and_then(|t| text(t, "dtype").or_else(|| text(t, "_type"))).unwrap_or_else(|| "list".into());
            Some((text(f, "name")?, t))
        })
        .collect();
    let rows = list(&v, "rows")
        .iter()
        .take(SAMPLE_ROWS)
        .filter_map(|r| r.get("row"))
        .map(|r| columns.iter().map(|(n, _)| r.get(n).map(cell).unwrap_or_default()).collect())
        .collect();
    Ok((columns, rows))
}

async fn zenodo_details(ctx: &NetCtx, id: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let req = ctx.client()?.get(format!("{}/records/{id}", ctx.services.open.zenodo));
    let v = ask(ctx, req, "zenodo", ZENODO_GAP, report).await?.ok_or_else(|| not_found("zenodo", id))?;
    let mut d = DatasetDetails { dataset: read_zenodo(&v).ok_or_else(|| not_found("zenodo", id))?, ..Default::default() };
    let m = v.get("metadata").cloned().unwrap_or_default();
    d.creators = list(&m, "creators").iter().filter_map(|c| text(c, "name")).take(20).collect();
    if text(&m, "access_right").is_some_and(|a| a != "open") {
        d.notes.push("The files of this record aren't open to everyone.".into());
    }
    d.files = list(&v, "files")
        .iter()
        .filter_map(|f| Some(DataFile { name: text(f, "key")?, size: f.get("size").and_then(Value::as_u64), url: f.get("links").and_then(|l| text(l, "self"))? }))
        .collect();
    Ok(d)
}

async fn openml_details(ctx: &NetCtx, id: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let api = &ctx.services.open.openml;
    let v = ask(ctx, ctx.client()?.get(format!("{api}/data/{id}")), "openml", GAP, report).await?.ok_or_else(|| not_found("openml", id))?;
    let about = v.get("data_set_description").ok_or_else(|| not_found("openml", id))?;
    let mut s = base("openml", id.to_string(), text(about, "name").ok_or_else(|| not_found("openml", id))?, format!("https://www.openml.org/d/{id}"));
    s.licence = text(about, "licence");
    s.year = year(text(about, "collection_date")).or_else(|| year(text(about, "upload_date")));
    s.description = plain(&text(about, "description").unwrap_or_default(), 600);
    let mut d = DatasetDetails { dataset: s, ..Default::default() };
    d.creators = match about.get("creator") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => text(about, "creator").into_iter().collect(),
    };
    if let Some(url) = text(about, "url") {
        let format = text(about, "format").unwrap_or_default().to_lowercase();
        let name = url.rsplit('/').next().filter(|n| !n.is_empty()).unwrap_or("data").to_string();
        if format.contains("arff") {
            d.notes.push("The file is ARFF: plain text with a header, then comma-separated rows. To keep it, download it to a .txt file.".into());
        }
        d.files.push(DataFile { name, size: None, url });
    }
    d.notes.extend(text(about, "citation").map(|c| format!("How its authors want it cited: {}", plain(&c, 300))));
    match ask(ctx, ctx.client()?.get(format!("{api}/data/features/{id}")), "openml", GAP, report).await {
        Ok(v) => {
            let f = v.as_ref().and_then(|v| v.get("data_features")).map(|f| list(f, "feature")).unwrap_or_default();
            d.columns = f.iter().filter_map(|f| Some((text(f, "name")?, text(f, "data_type").unwrap_or_default()))).collect();
        }
        Err(e) if e.kind == Kind::Cancelled => return Err(e),
        Err(e) => d.notes.push(format!("The column list is missing. {}", e.message)),
    }
    Ok(d)
}

async fn datacite_details(ctx: &NetCtx, doi: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let mut url = Url::parse(&format!("{}/dois/", ctx.services.open.datacite)).map_err(|_| AiError::invalid("A service address is not valid."))?;
    if let Ok(mut p) = url.path_segments_mut() {
        p.pop_if_empty().push(doi);
    }
    let v = ask(ctx, ctx.client()?.get(url), "datacite", GAP, report).await?.ok_or_else(|| not_found("datacite", doi))?;
    let data = v.get("data").cloned().unwrap_or_default();
    let mut d = DatasetDetails { dataset: read_datacite(&data).ok_or_else(|| not_found("datacite", doi))?, ..Default::default() };
    let a = data.get("attributes").cloned().unwrap_or_default();
    d.creators = list(&a, "creators").iter().filter_map(|c| text(c, "name")).take(20).collect();
    let page = text(&a, "url").filter(|u| u.starts_with("http"));
    d.notes.push(match page {
        Some(u) => format!("DataCite only keeps the record. The files are on the publisher's page: {u}"),
        None => "DataCite only keeps the record, not the files.".into(),
    });
    Ok(d)
}

async fn figshare_details(ctx: &NetCtx, id: &str, report: Report<'_>) -> AiResult<DatasetDetails> {
    let req = ctx.client()?.get(format!("{}/articles/{id}", ctx.services.open.figshare));
    let v = ask(ctx, req, "figshare", FIGSHARE_GAP, report).await?.ok_or_else(|| not_found("figshare", id))?;
    let mut d = DatasetDetails { dataset: read_figshare(&v).ok_or_else(|| not_found("figshare", id))?, ..Default::default() };
    d.creators = list(&v, "authors").iter().filter_map(|a| text(a, "full_name")).take(20).collect();
    d.files = list(&v, "files")
        .iter()
        .filter_map(|f| Some(DataFile { name: text(f, "name")?, size: f.get("size").and_then(Value::as_u64), url: text(f, "download_url")? }))
        .collect();
    Ok(d)
}

#[cfg(test)]
#[path = "datasets_tests.rs"]
mod tests;
