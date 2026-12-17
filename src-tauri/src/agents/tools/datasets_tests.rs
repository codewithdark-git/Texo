//! Dataset search and details against trimmed real answers (`fixtures/`),
//! served by the local mock server.

use super::*;
use crate::agents::tools::polite::silent;
use crate::ai::http::Cancel;
use crate::ai::mock::{runtime, Canned, MockServer};
use std::collections::BTreeMap;

/// Nothing listens here: a request to it fails at once.
const NOWHERE: &str = "http://127.0.0.1:9";

fn fixture(t: &str) -> Canned {
    Canned::json(200, serde_json::from_str(t).unwrap())
}

macro_rules! fx {
    ($name:literal) => {
        fixture(include_str!(concat!("fixtures/", $name, ".json")))
    };
}

fn ctx() -> NetCtx {
    let mut c = NetCtx::new(Cancel::default());
    c.services.pacing = false;
    c.services.doi = NOWHERE.into();
    let o = &mut c.services.open;
    for a in [&mut o.huggingface, &mut o.hf_viewer, &mut o.zenodo, &mut o.openml, &mut o.datacite, &mut o.figshare] {
        *a = NOWHERE.into();
    }
    c
}

#[test]
fn asks_every_source_and_reports_the_ones_that_fail() {
    let hf = MockServer::start(vec![fx!("hf_search")]);
    let zen = MockServer::start(vec![fx!("zenodo_search")]);
    let oml = MockServer::start(vec![fx!("openml_list")]);
    let dc = MockServer::start(vec![fx!("datacite_search")]);
    let fig = MockServer::start(vec![Canned::json(500, json!({}))]);
    let mut c = ctx();
    c.services.open.huggingface = hf.base_url.clone();
    c.services.open.zenodo = zen.base_url.clone();
    c.services.open.openml = oml.base_url.clone();
    c.services.open.datacite = dc.base_url.clone();
    c.services.open.figshare = fig.base_url.clone();
    let r = runtime().block_on(search_datasets(&c, "iris", None, 20, &silent)).unwrap();
    assert_eq!(r.counts.len(), 5);
    assert_eq!(r.problems.len(), 1);
    assert!(r.problems[0].starts_with("Figshare:"), "{:?}", r.problems);

    let iris = r.items.iter().find(|d| d.id == "scikit-learn/iris").unwrap();
    assert_eq!(iris.licence.as_deref(), Some("cc0-1.0"));
    assert_eq!((iris.year, iris.downloads), (Some(2022), Some(21001)));
    assert_eq!(iris.size.as_deref(), Some("n<1K rows"));
    let z = r.items.iter().find(|d| d.id == "5251825").unwrap();
    assert_eq!(z.doi.as_deref(), Some("10.5281/zenodo.5251825"));
    assert_eq!((z.licence.as_deref(), z.year, z.downloads), (Some("cc-by-4.0"), Some(2021), Some(1098)));
    assert!(!z.description.contains('<'), "{}", z.description);
    let o = r.items.iter().find(|d| d.source == "openml").unwrap();
    assert_eq!((o.id.as_str(), o.size.as_deref()), ("61", Some("150 rows, 5 columns")));
    assert!(r.items.iter().any(|d| d.source == "datacite" && d.downloads.is_none()));

    let t = r.to_tool_text();
    assert!(t.contains("source: huggingface, id: scikit-learn/iris") && t.contains("Note: Figshare:"), "{t}");
    assert!(hf.recorded()[0].path.starts_with("/api/datasets?search=iris&limit=20"));
    assert!(zen.recorded()[0].path.contains("type=dataset"));
    assert_eq!(oml.recorded()[0].path, "/data/list/data_name/iris/limit/5");
    assert!(dc.recorded()[0].path.contains("resource-type-id=dataset"));
    assert_eq!(fig.recorded()[0].json()["search_for"], ":title: iris");
    let data = step_data(&r.items);
    assert!(data["datasets"].as_array().unwrap().len() <= 10);
    assert!(data["datasets"][0]["sourceLabel"].is_string());
}

#[test]
fn every_source_failing_is_an_error_and_switches_are_kept() {
    let e = runtime().block_on(search_datasets(&ctx(), "iris", None, 5, &silent)).unwrap_err();
    assert!(e.message.starts_with("None of the dataset sources answered"), "{}", e.message);
    let mut c = ctx();
    let off = ["huggingface", "zenodo", "openml", "datacite"].map(|s| (s.to_string(), false));
    c.open.apply(&BTreeMap::from(off)).unwrap();
    let fig = MockServer::start(vec![fx!("figshare_search")]);
    c.services.open.figshare = fig.base_url.clone();
    let r = runtime().block_on(search_datasets(&c, "beef cattle sheds", None, 5, &silent)).unwrap();
    assert_eq!(r.counts, [("Figshare".to_string(), 1)], "a title without the words is left out");
    assert_eq!(fig.recorded()[0].json()["search_for"], ":title: beef AND :title: cattle AND :title: sheds");
    c.open.figshare = false;
    assert!(!c.open.any_dataset() && c.open.any_place());
    assert!(runtime().block_on(dataset_details(&c, "zenodo", "1", &silent)).is_err());
}

#[test]
fn a_whole_word_fits_better_than_a_part_of_one() {
    let d = |t: &str| base("huggingface", t.into(), t.into(), "https://x.example/".into());
    let out = merge("iris", vec![vec![d("someone/Irish-English"), d("scikit-learn/iris")]], 5);
    assert_eq!(out[0].title, "scikit-learn/iris");
    assert_eq!(share(&words("air quality"), "AirQuality in Oslo"), 0.5);
}

#[test]
fn openml_without_results_is_not_a_failure() {
    let none = || Canned::json(412, json!({"error": {"code": "372", "message": "No results"}}));
    let oml = MockServer::start(vec![none(), none()]);
    let mut c = ctx();
    c.services.open.openml = oml.base_url.clone();
    let r = runtime().block_on(search_datasets(&c, "air quality", Some(&["OpenML".into()]), 5, &silent)).unwrap();
    assert!(r.items.is_empty() && r.problems.is_empty());
    assert!(r.to_tool_text().contains("Nothing found"));
    let paths: Vec<String> = oml.recorded().into_iter().map(|r| r.path).collect();
    assert!(paths[0].contains("/air-quality/") && paths[1].contains("/air_quality/"), "{paths:?}");
}

#[test]
fn the_same_dataset_is_listed_once() {
    let d = |source: &str, title: &str, doi: &str| {
        let mut d = base(source, doi.into(), title.into(), "https://x.example/".into());
        d.doi = Some(doi.into());
        d
    };
    let mut z = d("zenodo", "Air quality in Oslo", "10.5281/zenodo.2");
    z.other_doi = Some("10.5281/zenodo.1".into());
    let mut dc = d("datacite", "Air quality in Oslo", "10.5281/ZENODO.1");
    dc.licence = Some("cc-by-4.0".into());
    let other = d("datacite", "Soil in Bergen", "10.1/other");
    let out = merge("air quality", vec![vec![z], vec![other, dc]], 10);
    assert_eq!(out.len(), 2);
    assert_eq!((out[0].source.as_str(), out[0].also_in.as_slice()), ("zenodo", &["DataCite".to_string()][..]));
    assert_eq!(out[0].licence.as_deref(), Some("cc-by-4.0"), "what the other record knew is kept");
    assert_eq!(out[1].title, "Soil in Bergen", "a worse match comes later");
}

#[test]
fn hugging_face_details_have_files_columns_and_rows() {
    let hub = MockServer::start(vec![fx!("hf_dataset"), fx!("hf_tree")]);
    let viewer = MockServer::start(vec![fx!("hf_splits"), fx!("hf_first_rows")]);
    let mut c = ctx();
    c.services.open.huggingface = hub.base_url.clone();
    c.services.open.hf_viewer = viewer.base_url.clone();
    let d = runtime().block_on(dataset_details(&c, "Hugging Face", "scikit-learn/iris", &silent)).unwrap();
    let csv = d.files.iter().find(|f| f.name == "Iris.csv").unwrap();
    assert_eq!((csv.size, csv.url.as_str()), (Some(5107), "https://huggingface.co/datasets/scikit-learn/iris/resolve/main/Iris.csv"));
    assert_eq!(d.columns[1], ("SepalLengthCm".to_string(), "float64".to_string()));
    assert_eq!(d.rows[0], ["1", "5.1", "3.5", "1.4", "0.2", "Iris-setosa"]);
    let b = d.bibtex.as_deref().unwrap();
    assert!(b.starts_with("@misc{") && b.contains("year = {2022}"), "{b}");
    let o: Origin = net::cache_get(&origin_key(&csv.url)).unwrap();
    assert_eq!(o.licence.as_deref(), Some("cc0-1.0"));
    assert!(viewer.recorded()[1].path.contains("config=default&split=train"));
    assert!(d.to_tool_text().contains("Iris.csv (csv, 5.0 KB)"), "{}", d.to_tool_text());
}

#[test]
fn zenodo_details_use_the_registered_bibtex() {
    let search: Value = serde_json::from_str(include_str!("fixtures/zenodo_search.json")).unwrap();
    let zen = MockServer::start(vec![Canned::json(200, search["hits"]["hits"][0].clone())]);
    let mut bib = Canned::json(200, Value::Null);
    bib.body = "@misc{Liu_2021, title={Uncovering risks}, DOI={10.5281/zenodo.5251825}, author={Liu, Qifan}, year={2021} }".into();
    let doi = MockServer::start(vec![bib]);
    let mut c = ctx();
    c.services.open.zenodo = zen.base_url.clone();
    c.services.doi = doi.base_url.clone();
    let d = runtime().block_on(dataset_details(&c, "zenodo", "10.5281/zenodo.5251825", &silent)).unwrap();
    assert_eq!(zen.recorded()[0].path, "/records/5251825");
    assert_eq!(d.files.len(), 3);
    assert!(d.files[0].url.ends_with("/content"));
    assert!(d.bibtex.as_deref().unwrap().contains("Uncovering risks"));
    assert!(d.notes.is_empty(), "{:?}", d.notes);
}

#[test]
fn openml_datacite_and_figshare_details() {
    let oml = MockServer::start(vec![fx!("openml_data"), fx!("openml_features")]);
    let dc = MockServer::start(vec![fx!("datacite_doi")]);
    let fig = MockServer::start(vec![fx!("figshare_article")]);
    let mut c = ctx();
    c.services.open.openml = oml.base_url.clone();
    c.services.open.datacite = dc.base_url.clone();
    c.services.open.figshare = fig.base_url.clone();
    let rt = runtime();
    let d = rt.block_on(dataset_details(&c, "openml", "61", &silent)).unwrap();
    assert_eq!((d.dataset.licence.as_deref(), d.dataset.year), (Some("Public"), Some(1936)));
    assert_eq!(d.columns[4], ("class".to_string(), "nominal".to_string()));
    assert!(d.files[0].url.ends_with("iris.arff") && d.notes[0].contains("ARFF"));

    let d = rt.block_on(dataset_details(&c, "datacite", "https://doi.org/10.5281/zenodo.5251825", &silent)).unwrap();
    assert_eq!(dc.recorded()[0].path, "/dois/10.5281%2Fzenodo.5251825");
    assert_eq!(d.dataset.licence.as_deref(), Some("cc-by-4.0"));
    assert!(d.files.is_empty() && d.notes.iter().any(|n| n.contains("https://zenodo.org/record/5251825")));
    assert!(d.notes.iter().any(|n| n.contains("doi.org didn't send BibTeX")), "{:?}", d.notes);

    let d = rt.block_on(dataset_details(&c, "figshare", "35295334", &silent)).unwrap();
    assert_eq!(d.dataset.licence.as_deref(), Some("CC BY 4.0"));
    assert_eq!(d.files[0].url, "https://ndownloader.figshare.com/files/72488956");
}

#[test]
fn ids_cannot_reach_other_addresses() {
    assert_eq!(hf_id("https://huggingface.co/datasets/a/b").as_deref(), Some("a/b"));
    for bad in ["../x", "a/b/c", "a?b", "a/..", "", "a b"] {
        assert_eq!(hf_id(bad), None, "{bad}");
    }
    assert_eq!(number_id("10.5281/zenodo.42").as_deref(), Some("42"));
    assert_eq!(number_id("10.6084/m9.figshare.123.v2").as_deref(), Some("123"));
    assert_eq!(number_id("abc"), None);
}
