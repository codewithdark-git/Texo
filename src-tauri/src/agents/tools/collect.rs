//! The tools for finding and collecting data, as the agents call them:
//! `search_sources`, `search_datasets`, `dataset_details`,
//! `collect_page_tables` and `download_data`. The registry offers them by
//! name; the work is in `sources`, `datasets`, `tables` and `download`.

use std::sync::Arc;

use serde_json::{json, Value};

use super::net::NetCtx;
use super::registry::{BoxFut, Tool, ToolCx, ToolOutput};
use super::{datasets, download, fs as fstools, polite, sources, tables};
use crate::agents::types::{cap, one_line, ProgressUpdate};
use crate::ai::error::AiError;
use crate::ai::llm::ToolSpec;

pub const SEARCH_SOURCES: &str = "search_sources";
pub const SEARCH_DATASETS: &str = "search_datasets";
pub const DATASET_DETAILS: &str = "dataset_details";
pub const COLLECT_PAGE_TABLES: &str = "collect_page_tables";
pub const DOWNLOAD_DATA: &str = "download_data";

pub const COLLECT: &[&str] = &[SEARCH_SOURCES, SEARCH_DATASETS, DATASET_DETAILS, COLLECT_PAGE_TABLES];
/// Adds files through the overlay: only next to a tool that changes files.
pub const COLLECT_WRITE: &[&str] = &[DOWNLOAD_DATA];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Which {
    Sources {
        /// `web_search` isn't set up, so the model is sent here.
        only_search: bool,
    },
    Datasets,
    Details,
    Tables,
    Download,
}

/// The tool called `name`, when this run can have it.
pub fn tool(name: &str, net: Option<&NetCtx>, writes: bool) -> Option<Arc<dyn Tool>> {
    let net = net?;
    let which = match name {
        SEARCH_SOURCES if net.open.any_place() => Which::Sources { only_search: !net.web_search_available() },
        SEARCH_DATASETS if net.open.any_dataset() => Which::Datasets,
        DATASET_DETAILS if net.open.any_dataset() => Which::Details,
        COLLECT_PAGE_TABLES => Which::Tables,
        DOWNLOAD_DATA if writes => Which::Download,
        _ => return None,
    };
    Some(Arc::new(which))
}

/// What to use in place of a tool this run doesn't have, for the model.
pub fn instead_of(name: &str, have: &[String]) -> String {
    let has = |n: &str| have.iter().any(|h| h == n);
    if name != super::registry::WEB_SEARCH {
        return String::new();
    }
    let use_now: Vec<&str> = [SEARCH_SOURCES, super::registry::SEARCH_PAPERS, SEARCH_DATASETS].into_iter().filter(|n| has(n)).collect();
    if use_now.is_empty() {
        "General web search isn't set up. ".into()
    } else {
        format!("General web search isn't set up; use {} instead. ", use_now.join(", "))
    }
}

fn text(args: &Value, k: &str) -> Option<String> {
    args.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn number(args: &Value, k: &str) -> Option<u64> {
    args.get(k).and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())))
}

/// A list of names, or one comma-separated string.
fn names(args: &Value, k: &str) -> Option<Vec<String>> {
    let list: Vec<String> = match args.get(k)? {
        Value::Array(a) => a.iter().filter_map(Value::as_str).map(|s| s.trim().to_string()).collect(),
        Value::String(s) => s.split(',').map(|s| s.trim().to_string()).collect(),
        _ => return None,
    };
    let list: Vec<String> = list.into_iter().filter(|s| !s.is_empty()).collect();
    (!list.is_empty()).then_some(list)
}

fn need(args: &Value, k: &str) -> Result<String, ToolOutput> {
    text(args, k).ok_or_else(|| ToolOutput::err(format!("`{k}` is required.")))
}

impl Which {
    fn describe(self) -> (&'static str, &'static str, Value) {
        let string = |d: &str| json!({"type": "string", "description": d});
        let list = |names: &[&str]| json!({"type": "array", "items": {"type": "string", "enum": names}, "description": "Leave out for all"});
        let schema = |props: Value, required: &[&str]| json!({"type": "object", "properties": props, "required": required});
        match self {
            Which::Sources { only_search } => (
                SEARCH_SOURCES,
                if only_search {
                    "Search Wikipedia, GitHub, Stack Exchange and Hacker News. General web search isn't set up, so use this for web questions."
                } else {
                    "Search Wikipedia, GitHub, Stack Exchange and Hacker News. Returns titles, links and snippets."
                },
                schema(
                    json!({"query": string("A few words"), "where": list(sources::PLACES), "limit": {"type": "integer", "description": "Per place, 1-8"},
                        "site": string("Stack Exchange site, e.g. tex (default), stats, stackoverflow")}),
                    &["query"],
                ),
            ),
            Which::Datasets => (
                SEARCH_DATASETS,
                "Search open datasets on Hugging Face, Zenodo, OpenML (exact names only), DataCite and Figshare. Returns licence, size, year and DOI.",
                schema(
                    json!({"query": string("A few words"), "sources": list(sources::DATASET_SOURCES), "limit": {"type": "integer", "description": "1-20"}}),
                    &["query"],
                ),
            ),
            Which::Details => (
                DATASET_DETAILS,
                "One dataset in depth: files with addresses, licence, columns, sample rows and BibTeX. Use a source and id from search_datasets.",
                schema(json!({"source": {"type": "string", "enum": sources::DATASET_SOURCES}, "id": string("The dataset's id there")}), &["source", "id"]),
            ),
            Which::Tables => (
                COLLECT_PAGE_TABLES,
                "Get the tables of a public web page as CSV text. Sites that close a page to programs (robots.txt) are respected.",
                schema(json!({"url": {"type": "string"}, "table": {"type": "integer", "description": "Only this table number"}}), &["url"]),
            ),
            Which::Download => (
                DOWNLOAD_DATA,
                "Put a text data file (csv, tsv, json, jsonl, txt, dat, also .gz) of at most 5 MB in the project's data folder. The user reviews it.",
                schema(
                    json!({"url": string("Direct address of the file"), "path": string("e.g. data/results.csv"),
                        "reason": string("Short reason, shown to the user in review"),
                        "rows": {"type": "integer", "description": "Keep only the first rows, for larger files"},
                        "licence": string("Only if the source states it"), "doi": {"type": "string"}}),
                    &["url", "path", "reason"],
                ),
            ),
        }
    }

    async fn run(self, cx: &ToolCx, args: &Value) -> Result<ToolOutput, ToolOutput> {
        let net = cx.net.as_ref().ok_or_else(|| ToolOutput::err("Web access isn't available in this run."))?;
        let ai = |e: AiError| ToolOutput::err(e.message);
        let report = polite::reporter(cx.progress.clone());
        let limit = |default: u64, max: usize| number(args, "limit").unwrap_or(default).clamp(1, max as u64) as usize;
        Ok(match self {
            Which::Sources { .. } => {
                let q = need(args, "query")?;
                let site = text(args, "site");
                let r = sources::search_sources(net, &q, names(args, "where").as_deref(), site.as_deref(), limit(5, sources::MAX_PER_PLACE), &*report)
                    .await
                    .map_err(ai)?;
                let summary = format!("Searched open sources for \"{}\": {} found", one_line(&q, 60), r.count());
                ToolOutput::ok(cap(&r.to_tool_text(), fstools::MAX_RESULT_CHARS), summary)
            }
            Which::Datasets => {
                let q = need(args, "query")?;
                let r = datasets::search_datasets(net, &q, names(args, "sources").as_deref(), limit(8, datasets::MAX_DATASETS), &*report)
                    .await
                    .map_err(ai)?;
                if !r.items.is_empty() {
                    cx.progress(ProgressUpdate::Count { key: "datasetsFound".into(), by: r.items.len() as u64 });
                }
                let summary = format!("Searched datasets for \"{}\": {} found", one_line(&q, 60), r.items.len());
                ToolOutput::ok(cap(&r.to_tool_text(), fstools::MAX_RESULT_CHARS), summary).with_data(datasets::step_data(&r.items))
            }
            Which::Details => {
                let (source, id) = (need(args, "source")?, need(args, "id")?);
                let d = datasets::dataset_details(net, &source, &id, &*report).await.map_err(ai)?;
                let summary = format!("Read about the dataset \"{}\"", one_line(&d.dataset.title, 80));
                let data = datasets::step_data(std::slice::from_ref(&d.dataset));
                ToolOutput::ok(cap(&d.to_tool_text(), fstools::MAX_RESULT_CHARS), summary).with_data(data)
            }
            Which::Tables => {
                let url = need(args, "url")?;
                let p = tables::collect(net, &url).await.map_err(ai)?;
                let body = p.to_tool_text(number(args, "table").map(|n| n as usize), fstools::MAX_RESULT_CHARS).map_err(ai)?;
                ToolOutput::ok(body, format!("Read the tables of {}: {} found", one_line(&url, 80), p.tables.len()))
            }
            Which::Download => {
                let req = download::Request {
                    url: need(args, "url")?,
                    path: need(args, "path")?,
                    reason: text(args, "reason").map(|r| one_line(&r, 300)).unwrap_or_else(|| "Data for the paper".into()),
                    rows: number(args, "rows"),
                    licence: text(args, "licence"),
                    doi: text(args, "doi"),
                };
                let s = download::download_data(net, &cx.overlay, &req).await.map_err(ai)?;
                let note = s.note.as_ref().map(|n| format!(" {n}")).unwrap_or_default();
                let body = format!(
                    "Put {} in the project ({} lines, {}).{note} Its source is noted in {}. The user reviews both before they are saved.\n\nIt starts with:\n{}",
                    s.path,
                    s.lines,
                    datasets::human(s.bytes as u64),
                    download::SOURCES_FILE,
                    s.preview
                );
                ToolOutput::ok(body, format!("Downloaded {} ({} lines)", s.path, s.lines))
            }
        })
    }
}

impl Tool for Which {
    fn spec(&self) -> ToolSpec {
        let (name, description, parameters) = self.describe();
        ToolSpec { name: name.into(), description: description.into(), parameters }
    }

    fn read_only(&self) -> bool {
        *self != Which::Download
    }

    fn call<'a>(&'a self, cx: &'a ToolCx, args: &'a Value) -> BoxFut<'a, ToolOutput> {
        Box::pin(async move { self.run(cx, args).await.unwrap_or_else(|e| e) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::kinds::AgentKind;
    use crate::agents::run_loop::activity_label;
    use crate::agents::tools::net::SearchBackend;
    use crate::agents::tools::registry::{brings_outside_text, tools_by_name, FS_WRITE, WEB_SEARCH};
    use crate::ai::http::Cancel;

    fn names_of(names: &[&str], net: Option<&NetCtx>) -> Vec<String> {
        tools_by_name(names, net).iter().map(|t| t.spec().name).collect()
    }

    #[test]
    fn the_task_agent_has_them_and_all_bring_outside_text() {
        let net = NetCtx::new(Cancel::default());
        let task = names_of(&crate::agents::kinds::task::Task.tool_names(), Some(&net));
        for name in [COLLECT, COLLECT_WRITE].concat() {
            assert!(task.contains(&name.to_string()), "{name}");
            assert!(brings_outside_text(name, None), "{name}");
            let label = activity_label(name, &json!({"query": "q", "id": "i", "url": "u"}));
            assert!(label.contains(": \""), "{name}: {label}");
        }
        assert!(names_of(COLLECT, None).is_empty());
        assert!(names_of(COLLECT_WRITE, Some(&net)).is_empty(), "only for agents that change files");
        let both = [FS_WRITE, COLLECT_WRITE].concat();
        assert!(names_of(&both, Some(&net)).contains(&DOWNLOAD_DATA.to_string()));
        assert!(!tool(DOWNLOAD_DATA, Some(&net), true).unwrap().read_only());
    }

    #[test]
    fn the_model_is_told_what_to_use_without_web_search() {
        let mut net = NetCtx::new(Cancel::default());
        let said = |n: &NetCtx| tool(SEARCH_SOURCES, Some(n), false).unwrap().spec().description;
        assert!(said(&net).contains("General web search isn't set up, so use this"));
        let have = names_of(COLLECT, Some(&net));
        assert_eq!(instead_of(WEB_SEARCH, &have), "General web search isn't set up; use search_sources, search_datasets instead. ");
        assert_eq!(instead_of("nope", &have), "");
        net.search = Some(SearchBackend::Searxng("https://s.example".into()));
        assert!(!said(&net).contains("isn't set up"));
    }

    #[test]
    fn switched_off_services_take_their_tools_away() {
        let mut net = NetCtx::new(Cancel::default());
        net.open.apply(&sources::PLACES.iter().map(|s| (s.to_string(), false)).collect()).unwrap();
        assert_eq!(names_of(COLLECT, Some(&net)), [SEARCH_DATASETS, DATASET_DETAILS, COLLECT_PAGE_TABLES]);
        net.open.apply(&sources::DATASET_SOURCES.iter().map(|s| (s.to_string(), false)).collect()).unwrap();
        assert_eq!(names_of(COLLECT, Some(&net)), [COLLECT_PAGE_TABLES]);
    }
}
