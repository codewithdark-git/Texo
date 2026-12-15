//! One real request per open service, to see that their answers still have
//! the shape the tools read. Never part of a normal test run:
//! `cargo test --lib live_check -- --ignored --nocapture --test-threads=1`

use std::sync::{Arc, Mutex};

use super::net::NetCtx;
use super::polite::silent;
use super::{datasets, download, sources, tables};
use crate::agents::overlay::Overlay;
use crate::ai::error::AiResult;
use crate::ai::http::Cancel;
use crate::ai::mock::runtime;

/// This network drops connections, so each call gets three tries.
async fn tries<T, F: std::future::Future<Output = AiResult<T>>>(what: &str, ok: impl Fn(&T) -> String, f: impl Fn() -> F) {
    for n in 1..=3 {
        match f().await {
            Ok(v) => return println!("LIVE {what}: ok on try {n}: {}", ok(&v)),
            Err(e) => println!("LIVE {what}: try {n} failed: {}", e.message),
        }
    }
    println!("LIVE {what}: FAILED");
}

#[test]
#[ignore = "asks the real services"]
fn every_open_service_answers() {
    runtime().block_on(async {
        let c = &NetCtx::new(Cancel::default());
        for (s, q) in [("huggingface", "iris"), ("zenodo", "air quality"), ("openml", "iris"), ("datacite", "air quality"), ("figshare", "air quality")] {
            let only = &[s.to_string()];
            let show = |r: &datasets::DatasetSearch| {
                let first = r.items.first().map(|d| format!("{} | {} | {:?} | {:?}", d.id, d.title, d.licence, d.year));
                format!("{} found, first: {}", r.items.len(), first.unwrap_or_default())
            };
            tries(&format!("search {s}"), show, || datasets::search_datasets(c, q, Some(only), 3, &silent)).await;
        }
        for (s, id) in [("huggingface", "scikit-learn/iris"), ("zenodo", "5251825"), ("openml", "61"), ("datacite", "10.5281/zenodo.5251825"), ("figshare", "35295334")] {
            let show = |d: &datasets::DatasetDetails| {
                let bib = d.bibtex.as_deref().unwrap_or_default().lines().next().unwrap_or_default().to_string();
                format!("{} files, {} columns, {} rows, {bib}, notes {:?}", d.files.len(), d.columns.len(), d.rows.len(), d.notes)
            };
            tries(&format!("details {s}"), show, || datasets::dataset_details(c, s, id, &silent)).await;
        }
        for s in sources::PLACES {
            let only = &[s.to_string()];
            let show = |r: &sources::SourcesResult| format!("{} found, first: {:?}", r.count(), r.places[0].hits.first().map(|h| (&h.title, &h.url)));
            tries(&format!("search {s}"), show, || sources::search_sources(c, "latex table", Some(only), None, 3, &silent)).await;
        }
        let show = |p: &tables::PageTables| format!("{} tables, first: {} x {}", p.tables.len(), p.tables[0].rows.len(), p.tables[0].columns());
        tries("tables wikipedia", show, || tables::collect(c, "https://en.wikipedia.org/wiki/List_of_countries_by_coffee_production")).await;

        let dir = tempfile::tempdir().unwrap();
        let overlay = &Arc::new(Mutex::new(Overlay::new(dir.path(), Vec::<(String, String)>::new())));
        let req = &download::Request {
            url: "https://huggingface.co/datasets/scikit-learn/iris/resolve/main/Iris.csv".into(),
            path: "data/iris.csv".into(),
            reason: "check".into(),
            rows: Some(20),
            ..Default::default()
        };
        tries("download huggingface", |s: &download::Saved| format!("{} lines, {:?}", s.lines, s.note), || download::download_data(c, overlay, req)).await;
        println!("{}", overlay.lock().unwrap().peek(download::SOURCES_FILE).unwrap().unwrap_or_default());
    });
}
