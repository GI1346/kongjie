//! Native route diagnostics. Never persist request URLs, credentials or payloads.
use crate::system_proxy;
use std::io::Write;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

pub(super) fn client(direct: bool) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    if direct { builder.no_proxy() } else { system_proxy::apply_to_builder(builder) }
}

pub(super) fn settings(direct: bool) -> system_proxy::ProxySettings {
    if direct { Default::default() } else { system_proxy::current() }
}

pub(super) fn transport_error(error: reqwest::Error) -> String {
    use std::error::Error;
    if error.is_timeout() { return "请求超时".into(); }
    let mut cause = error.source();
    while let Some(source) = cause {
        let detail = source.to_string().to_ascii_lowercase();
        if detail.contains("proxy") || detail.contains("tunnel") {
            return "代理连接失败".into();
        }
        if detail.contains("dns") || detail.contains("lookup address") {
            return "域名解析失败".into();
        }
        cause = source.source();
    }
    error.without_url().to_string()
}

pub(super) struct Trace {
    start: Instant,
    timestamp: u64,
    mode: &'static str,
    stage: &'static str,
    pub route: &'static str,
    pub status: Option<u16>,
}

impl Trace {
    pub fn new(url: &str, method: &str, direct: bool, stream: bool) -> Self {
        let parsed = reqwest::Url::parse(url).ok();
        let path = parsed.as_ref().map(|u| u.path()).unwrap_or_default();
        let proxy = parsed.as_ref().is_some_and(|u| {
            settings(direct).proxy_for(u.scheme(), u.host_str().unwrap_or_default()).is_some()
        });
        let stage = if stream || path.ends_with("/responses") || path.ends_with("/chat/completions") {
            "chat"
        } else if path.ends_with("/models") { "models" }
        else if path.contains("/tasks/") || path.ends_with("/query") { "poll" }
        else if path.contains("/upload") { "upload" }
        else if method == "GET" || method == "HEAD" { "download" }
        else { "submit" };
        Self {
            start: Instant::now(),
            timestamp: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs(),
            mode: if direct { "direct" } else { "system" },
            stage, route: if proxy { "proxy" } else { "direct" }, status: None,
        }
    }

    pub fn finish(&self, error: Option<&String>) {
        let Some(root) = std::env::var_os("LOCALAPPDATA") else { return };
        let dir = std::path::PathBuf::from(root).join("com.gi1346.kongjie");
        if !dir.is_dir() { return; }
        let path = dir.join("network-diagnostics.log");
        let reason = match error {
            Some(e) if e.contains("超时") || e.contains("timed out") => "timeout",
            Some(e) if e.contains("域名解析") => "dns",
            Some(e) if e.contains("代理连接") => "proxy",
            Some(e) if e.contains("取消") => "cancelled",
            Some(_) => "network",
            None if self.status.unwrap_or(0) >= 400 => "http",
            None => "ok",
        };
        let mut options = std::fs::OpenOptions::new();
        options.create(true).write(true);
        if path.metadata().is_ok_and(|m| m.len() >= 1024 * 1024) {
            options.truncate(true);
        } else {
            options.append(true);
        }
        if let Ok(mut file) = options.open(path) {
            let _ = writeln!(file, "{} {} mode={} route={} ms={} status={} result={}",
                self.timestamp, self.stage, self.mode, self.route,
                self.start.elapsed().as_millis(), self.status.unwrap_or(0), reason);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn direct_disables_proxy_even_for_polling_and_streaming() {
        assert!(settings(true).is_empty());
        let t = Trace::new("https://example.org/tasks/123?token=secret", "GET", true, false);
        assert_eq!((t.route,t.stage), ("direct","poll"));
        assert_eq!(Trace::new("https://example.org", "POST", true, true).stage, "chat");
        assert!(client(true).build().is_ok());
    }
}
