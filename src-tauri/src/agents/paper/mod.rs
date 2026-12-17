//! "Write a paper": from an idea, result files and pictures to a reviewed
//! draft. This folder has the parts that aren't the model's work: reading
//! the data, the facts sheet, the calculations, the checks, the charts and
//! putting the document together. The run itself is `kinds/paper.rs`.

pub mod assemble;
pub mod calc;
pub mod check;
pub mod data;
pub mod facts;
mod json;
pub mod latex;
pub mod num;
pub mod desk;
pub mod plan;
pub mod render;
pub mod report;
pub mod roles;
pub mod state;
pub mod tools;

/// What stands in a section nobody could write (closed by the caller).
pub const NOT_WRITTEN: &str = "[TBD: This section wasn't written";
