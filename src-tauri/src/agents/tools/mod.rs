//! Tools the agents can call.

pub mod bibtex;
pub mod build;
pub mod code;
pub mod collect;
pub mod datasets;
pub mod download;
pub mod fs;
mod html;
pub mod literature;
pub mod memory;
pub mod net;
mod pdftext;
mod polite;
pub mod registry;
pub mod sources;
pub mod tables;
pub mod web;
pub mod web_settings;
#[cfg(test)]
mod live_check;
