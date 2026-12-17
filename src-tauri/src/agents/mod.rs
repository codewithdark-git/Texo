//! AI agents (v1.2): background runs, their tools and kinds. See
//! `internal/v1.2-agents-spec.md`.

pub mod attach;
pub mod changeset;
pub mod commands;
pub mod env_commands;
pub mod estimate;
pub mod journal;
pub mod kinds;
pub mod overlay;
pub mod pi;
pub mod paper;
pub mod profile_commands;
pub mod profiles;
pub mod project_env;
pub mod review;
pub mod run_loop;
pub mod runtime;
pub mod safety;
pub mod toolkit;
pub mod tools;
pub mod types;
pub mod ui_support;

#[cfg(test)]
mod kind_tests;
#[cfg(test)]
mod pi_tests;
#[cfg(test)]
mod tests;
