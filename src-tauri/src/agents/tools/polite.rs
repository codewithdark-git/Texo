//! Requests to the open services behind `search_datasets`, `dataset_details`
//! and `search_sources`: one request at a time per host with a gap between
//! them, and a host that asks Texo to wait (`Retry-After`, GitHub's
//! `X-RateLimit-Reset`, Stack Exchange's `backoff`) is left alone until then,
//! also by other runs.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, ACCEPT};
use reqwest::{RequestBuilder, StatusCode};
use serde_json::Value;

use super::net::{self, NetCtx};
use crate::agents::types::{SourceChip, SourceState};
use crate::ai::error::{AiError, AiResult, Kind};
use crate::ai::http;

/// These services can be slower than the paper APIs.
const TIMEOUT: Duration = Duration::from_secs(40);
/// A wait up to this long is waited out; a longer one is reported.
const MAX_WAIT: Duration = Duration::from_secs(8);
/// Longest time a host is left alone after one answer.
const MAX_HOLD: Duration = Duration::from_secs(60 * 60);

/// Where a search reports how each source is doing (a chip on the run card).
pub type Report<'a> = &'a (dyn Fn(SourceChip) + Send + Sync);

/// For callers nobody listens to.
pub fn silent(_: SourceChip) {}

pub fn chip(label: &str, state: SourceState, detail: Option<String>) -> SourceChip {
    SourceChip { source: label.to_string(), state, detail }
}

fn holds() -> &'static Mutex<HashMap<String, Instant>> {
    static M: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Leaves `host` alone for `wait`.
pub fn hold(host: &str, wait: Duration) {
    let until = Instant::now() + wait.min(MAX_HOLD);
    let mut map = holds().lock().unwrap_or_else(|e| e.into_inner());
    let slot = map.entry(host.to_string()).or_insert(until);
    *slot = (*slot).max(until);
}

/// How long `host` still asked to be left alone.
pub fn held(host: &str) -> Duration {
    let mut map = holds().lock().unwrap_or_else(|e| e.into_inner());
    match map.get(host) {
        Some(t) if *t > Instant::now() => t.saturating_duration_since(Instant::now()),
        Some(_) => {
            map.remove(host);
            Duration::ZERO
        }
        None => Duration::ZERO,
    }
}

/// Waits for a web page's turn at its host. A host that asked for a longer
/// pause isn't asked again until the pause is over.
pub async fn wait_turn(ctx: &NetCtx, host: &str, label: &str, interval: Duration) -> AiResult<()> {
    let wait = held(host);
    if wait > MAX_WAIT {
        return Err(busy(label, wait));
    }
    net::sleep(ctx, wait.max(net::reserve(ctx, host, interval))).await
}

/// Remembers the pause a page's answer asks for (only when it names one).
pub fn note_wait(host: &str, status: StatusCode, headers: &HeaderMap) {
    if let Some(wait) = http::retry_after(headers).and_then(|_| asked_wait(status, headers)) {
        hold(host, wait);
    }
}

fn busy(label: &str, wait: Duration) -> AiError {
    let secs = wait.as_secs().max(1);
    let mut e = AiError::new(Kind::RateLimited, format!("{label} asks for a pause of {secs} seconds before the next request. Go on without it."));
    e.retry_after_secs = Some(secs);
    e
}

/// The wait an answer asks for, if it is a "too many requests" answer.
fn asked_wait(status: StatusCode, headers: &HeaderMap) -> Option<Duration> {
    let number = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    let spent = number("x-ratelimit-remaining") == Some(0);
    let limited = matches!(status.as_u16(), 429 | 503) || (status == StatusCode::FORBIDDEN && (spent || headers.contains_key("retry-after")));
    if !limited {
        return None;
    }
    if let Some(s) = http::retry_after(headers) {
        return Some(Duration::from_secs(s));
    }
    // GitHub: the moment (Unix seconds) the limit starts again.
    if let Some(reset) = number("x-ratelimit-reset").filter(|_| spent) {
        let now = chrono::Utc::now().timestamp().max(0) as u64;
        return Some(Duration::from_secs(reset.saturating_sub(now).max(1)));
    }
    Some(Duration::from_secs(2))
}

/// Sends a request and reads its JSON answer. `Ok(None)`: the service has
/// nothing (404, and 412, which is how OpenML says "no results").
pub async fn json(ctx: &NetCtx, req: RequestBuilder, label: &str, interval: Duration, report: Report<'_>) -> AiResult<Option<Value>> {
    let req = req.header(ACCEPT, "application/json");
    let host = req
        .try_clone()
        .and_then(|r| r.build().ok())
        .map(|r| net::host_key(r.url().as_str()))
        .ok_or_else(|| AiError::invalid("A service address is not valid."))?;
    let mut tries = 0;
    loop {
        let wait = held(&host);
        if wait > MAX_WAIT {
            return Err(busy(label, wait));
        }
        let wait = wait.max(net::reserve(ctx, &host, interval));
        if wait >= Duration::from_secs(1) {
            report(chip(label, SourceState::Waiting, Some(format!("{}s", wait.as_millis().div_ceil(1000)))));
        }
        net::sleep(ctx, wait).await?;
        let Some(next) = req.try_clone() else {
            return Err(AiError::new(Kind::Other, "Something went wrong inside Texo."));
        };
        let reply = match http::send(next, TIMEOUT, &ctx.cancel, label).await {
            Ok(r) => r,
            // A dropped connection is tried once more.
            Err(e) if tries == 0 && matches!(e.kind, Kind::Network | Kind::Tls) => {
                tries += 1;
                continue;
            }
            Err(e) => return Err(transport_error(e, label)),
        };
        if let Some(wait) = asked_wait(reply.status, &reply.headers) {
            hold(&host, wait);
            tries += 1;
            if tries > 1 || wait > MAX_WAIT {
                return Err(busy(label, wait));
            }
            continue;
        }
        if matches!(reply.status.as_u16(), 404 | 412) {
            return Ok(None);
        }
        if !reply.status.is_success() {
            return Err(plain_error(reply.status, label));
        }
        let v: Value = serde_json::from_str(&reply.body)
            .map_err(|_| AiError::new(Kind::BadResponse, format!("{label} sent an answer Texo couldn't read.")))?;
        // Stack Exchange asks for a pause inside its answer.
        if let Some(s) = v.get("backoff").and_then(Value::as_u64).filter(|s| *s > 0) {
            hold(&host, Duration::from_secs(s));
        }
        return Ok(Some(v));
    }
}

/// These services take no key, so the paper tools' "check your key" words
/// would mislead.
fn plain_error(status: StatusCode, label: &str) -> AiError {
    let code = status.as_u16();
    match code {
        401 | 403 => AiError::new(Kind::Forbidden, format!("{label} refused the request (error {code}); the item may need an account there.")),
        400 | 422 => AiError::new(Kind::BadRequest, format!("{label} couldn't handle the request. Try simpler words.")),
        408 | 504 => AiError::new(Kind::Timeout, format!("{label} took too long to answer.")),
        500..=599 => AiError::new(Kind::Server, format!("{label} is having trouble right now (error {code}).")),
        _ => AiError::new(Kind::Other, format!("{label} answered with error {code}.")),
    }
}

/// The shared client words its connection errors for AI models.
fn transport_error(e: AiError, label: &str) -> AiError {
    match e.kind {
        Kind::Timeout => AiError::new(Kind::Timeout, format!("{label} took too long to answer.")),
        Kind::Offline => AiError::new(Kind::Offline, format!("Texo couldn't reach {label}. Check your internet connection.")),
        _ => e,
    }
}

/// Runs one source of a search that asks several: shows its chip while it
/// works, and turns a failure into a note so the others still count.
/// `None`: the source wasn't asked.
pub async fn one<T>(
    wanted: bool,
    label: &'static str,
    report: Report<'_>,
    fut: impl std::future::Future<Output = AiResult<Vec<T>>>,
) -> AiResult<Option<Outcome<T>>> {
    if !wanted {
        return Ok(None);
    }
    report(chip(label, SourceState::Pending, None));
    match fut.await {
        Ok(items) => {
            report(chip(label, SourceState::Ok, Some(items.len().to_string())));
            Ok(Some(Outcome { label, items, problem: None }))
        }
        // Stopping the run stops the search.
        Err(e) if e.kind == Kind::Cancelled => Err(e),
        Err(e) => {
            report(chip(label, SourceState::Degraded, Some(e.message.clone())));
            Ok(Some(Outcome { label, items: Vec::new(), problem: Some(e.message) }))
        }
    }
}

/// What one source of a search gave.
#[derive(Debug, Clone)]
pub struct Outcome<T> {
    pub label: &'static str,
    pub items: Vec<T>,
    /// Why it has no answer, in plain words.
    pub problem: Option<String>,
}

/// "Hugging Face 5, Zenodo 3. OpenML didn't answer: …" for the model.
pub fn sources_line(counts: &[(String, usize)], problems: &[String]) -> String {
    let mut s = format!("Asked: {}.", counts.iter().map(|(l, n)| format!("{l} ({n})")).collect::<Vec<_>>().join(", "));
    for p in problems {
        s.push_str(&format!("\nNote: {p}"));
    }
    s
}

/// A run's progress listener as a [`Report`].
pub fn reporter(progress: Option<super::registry::ProgressFn>) -> Arc<dyn Fn(SourceChip) + Send + Sync> {
    match progress {
        Some(f) => Arc::new(move |c| f(crate::agents::types::ProgressUpdate::Source(c))),
        None => Arc::new(silent),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::http::Cancel;
    use crate::ai::mock::{runtime, Canned, MockServer};
    use serde_json::json;

    fn ctx() -> NetCtx {
        let mut c = NetCtx::new(Cancel::default());
        c.services.pacing = false;
        c
    }

    fn ask(c: &NetCtx, url: &str) -> AiResult<Option<Value>> {
        runtime().block_on(json(c, c.client().unwrap().get(url), "Test", Duration::ZERO, &silent))
    }

    #[test]
    fn a_short_wait_is_honoured_and_then_tried_once_more() {
        let s = MockServer::start(vec![Canned::json(429, json!({})).header("retry-after", "1"), Canned::json(200, json!({"a": 1}))]);
        let t = Instant::now();
        assert_eq!(ask(&ctx(), &s.base_url).unwrap(), Some(json!({"a": 1})));
        assert!(t.elapsed() >= Duration::from_millis(950), "{:?}", t.elapsed());
    }

    #[test]
    fn a_long_wait_stops_every_request_to_that_host() {
        let s = MockServer::start(vec![Canned::json(429, json!({})).header("retry-after", "120"), Canned::json(200, json!({}))]);
        let c = ctx();
        for _ in 0..3 {
            let e = ask(&c, &s.base_url).unwrap_err();
            assert_eq!(e.kind, Kind::RateLimited);
            assert!(e.message.contains("seconds"), "{}", e.message);
        }
        assert_eq!(s.recorded().len(), 1, "the host was left alone");
    }

    #[test]
    fn github_and_stack_exchange_ways_of_asking_for_a_pause() {
        let reset = (chrono::Utc::now().timestamp() + 40).to_string();
        let s = MockServer::start(vec![Canned::json(403, json!({})).header("x-ratelimit-remaining", "0").header("x-ratelimit-reset", &reset)]);
        let e = ask(&ctx(), &s.base_url).unwrap_err();
        assert_eq!(e.kind, Kind::RateLimited);
        assert!((35..=41).contains(&e.retry_after_secs.unwrap()), "{e:?}");

        let s = MockServer::start(vec![Canned::json(200, json!({"items": [], "backoff": 30}))]);
        let c = ctx();
        assert!(ask(&c, &s.base_url).is_ok());
        assert_eq!(ask(&c, &s.base_url).unwrap_err().kind, Kind::RateLimited);
    }

    #[test]
    fn plain_refusals_are_not_rate_limits() {
        let s = MockServer::start(vec![
            Canned::json(403, json!({})).header("x-ratelimit-remaining", "9"),
            Canned::json(404, json!({})),
            Canned::json(412, json!({"error": {"code": "372"}})),
            Canned::json(500, json!({})),
        ]);
        let c = ctx();
        let e = ask(&c, &s.base_url).unwrap_err();
        assert_eq!(e.kind, Kind::Forbidden);
        assert!(!e.message.contains("key"));
        assert_eq!(ask(&c, &s.base_url).unwrap(), None);
        assert_eq!(ask(&c, &s.base_url).unwrap(), None);
        assert_eq!(ask(&c, &s.base_url).unwrap_err().kind, Kind::Server);
    }
}
