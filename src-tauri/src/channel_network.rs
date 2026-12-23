use crate::channel_webview::{ChannelSite, LABEL_PREFIX};
use serde::{Deserialize, Serialize};
use std::{fs, io::ErrorKind, path::PathBuf};
use tauri::{AppHandle, Emitter, Manager, Url};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

// Only track WebViews created by the app. Never store proxy addresses on disk.
static ROUTES: LazyLock<Mutex<HashMap<String, (ChannelSite, String)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn monitor(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(3));
        let routes = ROUTES.lock().unwrap().clone();
        for (label, (site, args)) in routes {
            let view = app.get_webview(&label);
            if view.is_some() && browser_args(&app, site).as_ref() == Ok(&args) {
                continue;
            }
            {
                let mut current = ROUTES.lock().unwrap();
                if current.get(&label) != Some(&(site, args)) { continue; }
                current.remove(&label);
            }
            if let Some(view) = view {
                if view.close().is_ok() {
                    let _ = app.emit("channel-network-paused", label);
                }
            }
        }
    });
}

pub(crate) fn register(app: &AppHandle, site: ChannelSite, label: &str) -> Result<String, String> {
    let args = browser_args(app, site)?;
    ROUTES.lock().unwrap().insert(label.to_string(), (site, args.clone()));
    Ok(args)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode { Proxy, System, Direct }

fn default_mode(site: ChannelSite) -> Mode {
    if site.uses_overseas_proxy() { Mode::Proxy } else { Mode::Direct }
}

fn config(app: &AppHandle, site: ChannelSite) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?
        .join(format!("network-{}.json", site.as_str())))
}

fn read(app: &AppHandle, site: ChannelSite) -> Result<Mode, String> {
    match fs::read(config(app, site)?) {
        Ok(data) => serde_json::from_slice(&data).map_err(|_| "网络配置损坏，请重设网络模式".to_string()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(default_mode(site)),
        Err(e) => Err(e.to_string()),
    }
}

fn proxy_args(server: Option<String>) -> Result<String, String> {
    let raw = server.ok_or("未检测到系统代理，已暂停加载。请开启系统代理后重试")?;
    let uri = Url::parse(&raw).map_err(|_| "代理地址无效，已暂停加载")?;
    if !matches!(uri.scheme(), "http" | "https") || !uri.has_host()
        || !uri.username().is_empty() || uri.password().is_some()
        || uri.path() != "/" || uri.query().is_some() || uri.fragment().is_some()
        || raw.contains([',',';','<','>',' ']) {
        return Err("代理配置不支持，已暂停加载".into());
    }
    let origin = uri.origin().ascii_serialization();
    Ok(format!("--disable-quic --force-webrtc-ip-handling-policy=disable_non_proxied_udp --proxy-server={origin} --proxy-bypass-list=<-loopback>"))
}

pub(crate) fn browser_args(app: &AppHandle, site: ChannelSite) -> Result<String, String> {
    match read(app, site)? {
        Mode::System => Ok(String::new()),
        Mode::Direct => Ok("--no-proxy-server".into()),
        Mode::Proxy => {
            if !cfg!(windows) { return Err("仅代理模式需要 Windows 桌面端".into()); }
            let settings = crate::system_proxy::current();
            proxy_args(settings.https.or(settings.http))
        }
    }
}

#[tauri::command]
pub async fn close_channel_panels(app: AppHandle) -> Result<(), String> {
    for (label, view) in app.webviews() {
        if label.starts_with(LABEL_PREFIX) {
            view.close().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn channel_network(app: AppHandle, site: ChannelSite, mode: Option<Mode>) -> Result<Mode, String> {
    let Some(next) = mode else { return read(&app, site) };
    let path = config(&app, site)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let prefix = format!("{LABEL_PREFIX}{}-", site.as_str());
    for (label, view) in app.webviews() {
        if label.starts_with(&prefix)
            || ROUTES.lock().unwrap().get(&label).is_some_and(|(s, _)| *s == site)
            || crate::browser_profiles::channel_site_and_profile_of_label(&label).is_some_and(|(s, _)| s == site)
        {
            view.close().map_err(|e| e.to_string())?;
        }
    }
    fs::write(path, serde_json::to_vec(&next).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn defaults_and_routes() {
        for name in ["gemini", "flow", "chatgpt", "muse", "jimeng", "doubao"] {
            let site = ChannelSite::from_str_id(name).unwrap();
            assert_eq!(ChannelSite::from_url(&Url::parse(site.home_url()).unwrap()), Some(site));
            assert_eq!(default_mode(site), if matches!(name, "jimeng" | "doubao") { Mode::Direct } else { Mode::Proxy });
        }
    }
    #[test]
    fn proxy_never_falls_back() {
        assert!(proxy_args(None).is_err());
        for bad in ["direct://", "http://localhost:8888,direct://", "http://user:pass@proxy", "http://a;direct"] {
            assert!(proxy_args(Some(bad.into())).is_err());
        }
        let args = proxy_args(Some("http://127.0.0.1:7890".into())).unwrap();
        assert!(args.contains("--proxy-server=http://127.0.0.1:7890 "));
        assert!(!args.contains("direct"));
    }
}
