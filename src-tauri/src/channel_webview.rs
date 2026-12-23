//! 右侧「网页渠道」侧栏（Tauri v2 单窗口多子 WebView）。
//!
//! - 六个网页渠道，每站点支持多 `profileId` 独立持久化目录。
//! - Windows WebView2 关闭 Tracking Prevention 放行跨站 CDN 认证 Cookie；
//!   海外站点沿用系统代理设置，豆包和即梦保持直连。
//! - 挂载 `on_download` 实现 0 延迟回传（同站点 8 秒内连续下载复用同一 `batchId` 并递增 `batchIndex`；
//!   `.zip` 自动解压出媒体文件后整包推送）。
//! - `channel_webview_upload_images` 严格只传图到输入框附件区，绝不自动写文字、绝不自动点发送/生成。

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::webview::{DownloadEvent, NewWindowResponse, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, Webview, WebviewUrl,
};
use tauri_plugin_fs::FsExt;

pub const DOWNLOAD_STARTED_EVENT: &str = "channel-webview://download-started";
pub const DOWNLOAD_COMPLETED_EVENT: &str = "channel-webview://download-completed";
const LABEL_PREFIX: &str = "channel-dock-";
const BATCH_WINDOW: Duration = Duration::from_secs(8);
const MIN_CHANNEL_ZOOM: f64 = 0.5;
const MAX_CHANNEL_ZOOM: f64 = 2.0;

static SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChannelSite {
    Gemini,
    Flow,
    Doubao,
    Jimeng,
    Muse,
    Chatgpt,
}

impl ChannelSite {
    pub fn from_str_id(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "gemini" => Some(Self::Gemini),
            "flow" => Some(Self::Flow),
            "doubao" => Some(Self::Doubao),
            "jimeng" => Some(Self::Jimeng),
            "muse" => Some(Self::Muse),
            "chatgpt" => Some(Self::Chatgpt),
            _ => None,
        }
    }

    pub fn from_url(url: &Url) -> Option<Self> {
        let host = url.host_str()?.to_ascii_lowercase();
        if host == "jimeng.jianying.com" || host.ends_with(".jimeng.jianying.com") { return Some(Self::Jimeng); }
        if host == "muse.ai" || host.ends_with(".muse.ai") { return Some(Self::Muse); }
        if host == "chatgpt.com" || host.ends_with(".chatgpt.com") { return Some(Self::Chatgpt); }
        if host == "www.doubao.com" || host == "doubao.com" || host.ends_with(".doubao.com") {
            Some(Self::Doubao)
        } else if host == "gemini.google.com" || host.ends_with(".gemini.google.com") {
            Some(Self::Gemini)
        } else if host == "flow.google.com" || host.ends_with(".flow.google.com") || host == "labs.google" {
            Some(Self::Flow)
        } else {
            None
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gemini => "gemini",
            Self::Flow => "flow",
            Self::Jimeng => "jimeng",
            Self::Muse => "muse",
            Self::Chatgpt => "chatgpt",
            Self::Doubao => "doubao",
        }
    }

    pub fn home_url(self) -> &'static str {
        match self {
            Self::Gemini => "https://gemini.google.com",
            Self::Flow => "https://flow.google.com",
            Self::Jimeng => "https://jimeng.jianying.com",
            Self::Muse => "https://muse.ai",
            Self::Chatgpt => "https://chatgpt.com",
            Self::Doubao => "https://www.doubao.com",
        }
    }

    pub fn uses_overseas_proxy(self) -> bool {
        matches!(self, Self::Gemini | Self::Flow | Self::Chatgpt | Self::Muse)
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct ChannelWebviewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl ChannelWebviewBounds {
    fn to_rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x.max(0.0), self.y.max(0.0)).into(),
            size: LogicalSize::new(self.width.max(1.0), self.height.max(1.0)).into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUploadImage {
    pub file_name: String,
    pub mime_type: String,
    pub base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUploadResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    pub fallback_clipboard: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedMediaFile {
    pub file_name: String,
    pub mime_type: String,
    pub path: String,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelDownloadStartedEventPayload {
    pub site: ChannelSite,
    pub profile_id: String,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelDownloadEventPayload {
    pub site: ChannelSite,
    pub profile_id: String,
    pub batch_id: String,
    pub batch_index: u32,
    pub from_zip: bool,
    pub files: Vec<DownloadedMediaFile>,
}

struct BatchAnchor {
    batch_id: String,
    next_index: u32,
    last_at: Instant,
}

#[derive(Default)]
struct ChannelRegistry {
    labels: HashSet<String>,
    batches: HashMap<ChannelSite, BatchAnchor>,
}

static REGISTRY: LazyLock<Mutex<ChannelRegistry>> =
    LazyLock::new(|| Mutex::new(ChannelRegistry::default()));

pub(crate) fn sanitize_profile_id(raw: Option<&str>) -> String {
    let trimmed = raw.unwrap_or("default").trim();
    if trimmed.is_empty() {
        return "default".to_string();
    }
    let clean: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean.is_empty() {
        "default".to_string()
    } else {
        clean.to_ascii_lowercase()
    }
}

fn webview_label(site: ChannelSite, profile_id: &str) -> String {
    format!("{LABEL_PREFIX}{}-{profile_id}", site.as_str())
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn next_batch_slot(site: ChannelSite, count: u32) -> (String, u32) {
    let step = count.max(1);
    let mut reg = REGISTRY.lock().unwrap();
    let now = Instant::now();
    if let Some(anchor) = reg.batches.get_mut(&site) {
        if now.duration_since(anchor.last_at) <= BATCH_WINDOW {
            let idx = anchor.next_index;
            anchor.next_index = anchor.next_index.saturating_add(step);
            anchor.last_at = now;
            return (anchor.batch_id.clone(), idx);
        }
    }
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let batch_id = format!("{}-{}-{seq}", site.as_str(), now_millis());
    reg.batches.insert(
        site,
        BatchAnchor {
            batch_id: batch_id.clone(),
            next_index: step,
            last_at: now,
        },
    );
    (batch_id, 0)
}

pub(crate) fn profile_data_dir(
    app: &AppHandle,
    site: ChannelSite,
    profile_id: &str,
) -> Result<PathBuf, String> {
    #[cfg(windows)]
    let root = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| app.path().app_config_dir().ok())
        .or_else(|| app.path().app_local_data_dir().ok())
        .ok_or_else(|| "无法解析 %APPDATA% 目录".to_string())?
        .join("Kongjie");

    #[cfg(not(windows))]
    let root = app
        .path()
        .app_data_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .map_err(|e| format!("无法解析应用数据目录：{e}"))?;

    let dir = root
        .join("channel-profiles")
        .join(site.as_str())
        .join(profile_id);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建网页渠道持久化目录失败：{e}"))?;
    Ok(dir)
}

pub(crate) fn mac_store_id(site: ChannelSite, profile_id: &str) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(b"kongjie-channel-dock:");
    hasher.update(site.as_str().as_bytes());
    hasher.update(b":");
    hasher.update(profile_id.as_bytes());
    let digest = hasher.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest[..16]);
    out
}

fn download_staging_dir(app: &AppHandle, site: ChannelSite) -> PathBuf {
    let base = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("kongjie-cache"));
    let dir = base.join("channel-downloads").join(site.as_str());
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub(crate) fn browser_args_for_site(site: ChannelSite) -> String {
    if site.uses_overseas_proxy() {
        let mut args = vec!["--disable-quic".to_string()];
        let proxy = crate::system_proxy::current();
        if let Some(server) = proxy.https.or(proxy.http) {
            args.push(format!("--proxy-server={server}"));
            if !proxy.bypass.is_empty() || proxy.bypass_local {
                let mut rules = proxy.bypass;
                if proxy.bypass_local {
                    rules.push("<local>".to_string());
                }
                args.push(format!("--proxy-bypass-list={}", rules.join(";")));
            }
        }
        args.join(" ")
    } else {
        "--no-proxy-server".to_string()
    }
}

fn is_allowed_external_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && url.host_str().is_some()
}

fn media_mime_for_path(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "avif" => Some("image/avif"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mov" => Some("video/quicktime"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        "m4a" => Some("audio/mp4"),
        "ogg" => Some("audio/ogg"),
        "flac" => Some("audio/flac"),
        _ => None,
    }
}

fn is_zip_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

fn build_media_file(app: &AppHandle, path: &Path, mime: &str) -> Option<DownloadedMediaFile> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 {
        return None;
    }
    let _ = app.fs_scope().allow_file(path);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download")
        .to_string();
    // 直接传本地路径由前端 plugin-fs 二进制直读，避免几十 MB 图片经 Base64 + JSON IPC 阻塞主线程
    Some(DownloadedMediaFile {
        file_name,
        mime_type: mime.to_string(),
        path: path.to_string_lossy().into_owned(),
        size: meta.len(),
        base64: None,
    })
}

fn extract_zip_media(app: &AppHandle, zip_path: &Path, site: ChannelSite) -> Vec<DownloadedMediaFile> {
    let Ok(file) = std::fs::File::open(zip_path) else {
        return Vec::new();
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return Vec::new();
    };
    let out_dir = download_staging_dir(app, site).join(format!(
        "unzipped-{}-{}",
        now_millis(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    if std::fs::create_dir_all(&out_dir).is_err() {
        return Vec::new();
    }
    let mut results = Vec::new();
    for i in 0..archive.len() {
        let Ok(mut entry) = archive.by_index(i) else {
            continue;
        };
        if !entry.is_file() {
            continue;
        }
        let Some(safe_rel) = entry.enclosed_name().map(PathBuf::from) else {
            continue;
        };
        let Some(mime) = media_mime_for_path(&safe_rel) else {
            continue;
        };
        let base_name = safe_rel
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("media");
        let target = out_dir.join(format!("{i:03}-{base_name}"));
        let mut buf = Vec::new();
        if entry.read_to_end(&mut buf).is_ok() && std::fs::write(&target, &buf).is_ok() {
            if let Some(media) = build_media_file(app, &target, mime) {
                results.push(media);
            }
        }
    }
    results
}

fn handle_download_finished(app: AppHandle, site: ChannelSite, profile_id: String, path: PathBuf) {
    if is_zip_path(&path) {
        let files = extract_zip_media(&app, &path, site);
        if files.is_empty() {
            return;
        }
        let (batch_id, batch_index) = next_batch_slot(site, files.len() as u32);
        let _ = app.emit_to(
            "main",
            DOWNLOAD_COMPLETED_EVENT,
            ChannelDownloadEventPayload {
                site,
                profile_id,
                batch_id,
                batch_index,
                from_zip: true,
                files,
            },
        );
        return;
    }
    let Some(mime) = media_mime_for_path(&path) else {
        return;
    };
    let Some(media) = build_media_file(&app, &path, mime) else {
        return;
    };
    let (batch_id, batch_index) = next_batch_slot(site, 1);
    let _ = app.emit_to(
        "main",
        DOWNLOAD_COMPLETED_EVENT,
        ChannelDownloadEventPayload {
            site,
            profile_id,
            batch_id,
            batch_index,
            from_zip: false,
            files: vec![media],
        },
    );
}

#[cfg(windows)]
fn configure_webview2(webview: &Webview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile3, ICoreWebView2_13, COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE,
    };
    use windows_core::Interface;

    let _ = webview.with_webview(|wv| unsafe {
        let Ok(core) = wv.controller().CoreWebView2() else {
            return;
        };
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetIsZoomControlEnabled(true);
        }
        if let Ok(core13) = core.cast::<ICoreWebView2_13>() {
            if let Ok(profile) = core13.Profile() {
                if let Ok(profile3) = profile.cast::<ICoreWebView2Profile3>() {
                    let _ = profile3.SetPreferredTrackingPreventionLevel(
                        COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE,
                    );
                }
            }
        }
    });
}

#[cfg(not(windows))]
fn configure_webview2(_webview: &Webview) {}

fn hide_all_except(app: &AppHandle, keep_label: Option<&str>) {
    let labels: Vec<String> = REGISTRY.lock().unwrap().labels.iter().cloned().collect();
    for label in labels {
        if keep_label == Some(label.as_str()) {
            continue;
        }
        if let Some(view) = app.get_webview(&label) {
            let _ = view.hide();
        }
    }
}

fn build_channel_webview(
    app: &AppHandle,
    site: ChannelSite,
    profile_id: &str,
    label: &str,
    url: Url,
) -> Result<WebviewBuilder<tauri::Wry>, String> {
    let data_dir = profile_data_dir(app, site, profile_id)?;
    let store_id = mac_store_id(site, profile_id);
    let args = browser_args_for_site(site);
    let popup_app = app.clone();
    let popup_label = label.to_string();
    let dl_app = app.clone();
    let dl_profile = profile_id.to_string();

    let mut wb = WebviewBuilder::new(label, WebviewUrl::External(url))
        .zoom_hotkeys_enabled(true)
        .data_directory(data_dir)
        .data_store_identifier(store_id);

    #[cfg(windows)]
    {
        wb = wb.additional_browser_args(&args);
    }
    #[cfg(not(windows))]
    let _ = args;

    Ok(wb
        .on_navigation(|target| is_allowed_external_url(target))
        .on_new_window(move |target, _features| {
            if is_allowed_external_url(&target) {
                if let Some(view) = popup_app.get_webview(&popup_label) {
                    let _ = view.navigate(target);
                }
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| match event {
            DownloadEvent::Requested { destination, .. } => {
                let stage = download_staging_dir(&dl_app, site);
                let orig = destination
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("download.bin")
                    .to_string();
                let unique = format!(
                    "{}-{}-{orig}",
                    now_millis(),
                    SEQ.fetch_add(1, Ordering::Relaxed)
                );
                *destination = stage.join(unique);
                let _ = dl_app.emit_to(
                    "main",
                    DOWNLOAD_STARTED_EVENT,
                    ChannelDownloadStartedEventPayload {
                        site,
                        profile_id: dl_profile.clone(),
                        file_name: orig,
                    },
                );
                true
            }
            DownloadEvent::Finished { path, success, .. } => {
                if success {
                    if let Some(saved_path) = path {
                        let app_handle = dl_app.clone();
                        let profile = dl_profile.clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            handle_download_finished(app_handle, site, profile, saved_path);
                        });
                    }
                }
                true
            }
            _ => true,
        }))
}

#[tauri::command]
pub async fn channel_webview_open_site(
    app: AppHandle,
    site: ChannelSite,
    profile_id: Option<String>,
    bounds: ChannelWebviewBounds,
    visible: Option<bool>,
) -> Result<(), String> {
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    let show = visible.unwrap_or(true);
    let rect = bounds.to_rect();

    if show {
        hide_all_except(&app, Some(&label));
    }

    if let Some(existing) = app.get_webview(&label) {
        existing.set_bounds(rect).map_err(|e| e.to_string())?;
        if show {
            existing.show().map_err(|e| e.to_string())?;
        } else {
            existing.hide().map_err(|e| e.to_string())?;
        }
        configure_webview2(&existing);
        return Ok(());
    }

    let target = Url::parse(site.home_url()).map_err(|e| format!("无效的渠道地址：{e}"))?;
    let window = app
        .get_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    let wb = build_channel_webview(&app, site, &profile, &label, target)?;
    let webview = window
        .add_child(wb, rect.position, rect.size)
        .map_err(|e| format!("创建网页渠道子视图失败：{e}"))?;

    REGISTRY.lock().unwrap().labels.insert(label);
    configure_webview2(&webview);

    if show {
        webview.show().map_err(|e| e.to_string())?;
    } else {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn channel_webview_set_layout(
    app: AppHandle,
    site: ChannelSite,
    profile_id: Option<String>,
    bounds: ChannelWebviewBounds,
) -> Result<(), String> {
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    if let Some(view) = app.get_webview(&label) {
        view.set_bounds(bounds.to_rect())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn channel_webview_set_visible(
    app: AppHandle,
    site: Option<ChannelSite>,
    profile_id: Option<String>,
    visible: bool,
) -> Result<(), String> {
    let Some(site) = site else {
        if !visible {
            hide_all_except(&app, None);
        }
        return Ok(());
    };
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    if visible {
        hide_all_except(&app, Some(&label));
        if let Some(view) = app.get_webview(&label) {
            view.show().map_err(|e| e.to_string())?;
        }
    } else if let Some(view) = app.get_webview(&label) {
        view.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn channel_webview_reload(
    app: AppHandle,
    site: ChannelSite,
    profile_id: Option<String>,
) -> Result<(), String> {
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    let view = app
        .get_webview(&label)
        .ok_or_else(|| format!("网页渠道 {} 尚未打开", site.as_str()))?;
    view.reload().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn channel_webview_set_zoom(
    app: AppHandle,
    site: ChannelSite,
    profile_id: Option<String>,
    zoom_factor: f64,
) -> Result<(), String> {
    if !zoom_factor.is_finite() {
        return Err("网页缩放比例无效".into());
    }
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    if let Some(view) = app.get_webview(&label) {
        view.set_zoom(zoom_factor.clamp(MIN_CHANNEL_ZOOM, MAX_CHANNEL_ZOOM))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn build_upload_images_script(images: &[ChannelUploadImage]) -> Result<String, String> {
    let payload_json = serde_json::to_string(
        &images
            .iter()
            .map(|img| {
                serde_json::json!({
                    "fileName": img.file_name,
                    "mimeType": img.mime_type,
                    "base64": img.base64,
                })
            })
            .collect::<Vec<_>>(),
    )
    .map_err(|e| format!("序列化图片数据失败：{e}"))?;

    Ok(format!(
        r#"(function(){{
  try {{
    var items = {payload_json};
    if (!Array.isArray(items) || items.length === 0) {{
      return JSON.stringify({{ ok: false, fallbackClipboard: true, reason: '未提供图片' }});
    }}
    var dt = new DataTransfer();
    for (var i = 0; i < items.length; i++) {{
      var item = items[i];
      var b64 = String(item.base64 || '');
      var idx = b64.indexOf(',');
      if (idx >= 0) b64 = b64.slice(idx + 1);
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      var file = new File([bytes], item.fileName || ('image-' + i + '.png'), {{ type: item.mimeType || 'image/png' }});
      dt.items.add(file);
    }}
    var isVis = function(el) {{
      if (!el || !el.getBoundingClientRect) return false;
      var st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) return false;
      var r = el.getBoundingClientRect();
      return r.width > 12 && r.height > 12;
    }};
    var editors = Array.prototype.slice.call(
      document.querySelectorAll('textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"], rich-textarea div[contenteditable="true"]')
    ).filter(isVis);
    var editor = editors.sort(function(a, b) {{
      return b.getBoundingClientRect().top - a.getBoundingClientRect().top;
    }})[0] || null;

    if (editor) {{
      try {{ editor.focus(); }} catch (_) {{}}
      try {{
        var pasteEv = new ClipboardEvent('paste', {{ bubbles: true, cancelable: true, clipboardData: dt }});
        if (!pasteEv.clipboardData || pasteEv.clipboardData.files.length === 0) {{
          Object.defineProperty(pasteEv, 'clipboardData', {{ value: dt, configurable: true }});
        }}
        var notCanceled = editor.dispatchEvent(pasteEv);
        if (!notCanceled) {{
          return JSON.stringify({{ ok: true, method: 'paste', fallbackClipboard: false }});
        }}
      }} catch (_) {{}}

      try {{
        var dropTarget = editor.closest('form, [role="form"], flow-prompt-box, .ql-container') || editor.parentElement || editor;
        var dropEv = new DragEvent('drop', {{ bubbles: true, cancelable: true, dataTransfer: dt }});
        if (!dropEv.dataTransfer || dropEv.dataTransfer.files.length === 0) {{
          Object.defineProperty(dropEv, 'dataTransfer', {{ value: dt, configurable: true }});
        }}
        var dropNotCanceled = dropTarget.dispatchEvent(dropEv);
        if (!dropNotCanceled) {{
          return JSON.stringify({{ ok: true, method: 'drop', fallbackClipboard: false }});
        }}
      }} catch (_) {{}}
    }}

    var inputs = Array.prototype.slice.call(document.querySelectorAll('input[type="file"]'));
    var fileInput = inputs.find(function(el) {{ return /image/i.test(el.accept || '') && el.multiple; }})
      || inputs.find(function(el) {{ return /image/i.test(el.accept || ''); }})
      || inputs[inputs.length - 1]
      || null;
    if (fileInput) {{
      try {{
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', {{ bubbles: true }}));
        fileInput.dispatchEvent(new Event('change', {{ bubbles: true }}));
        return JSON.stringify({{ ok: true, method: 'file-input', fallbackClipboard: false }});
      }} catch (_) {{}}
    }}

    if (editor) {{
      return JSON.stringify({{ ok: true, method: 'paste-dispatched', fallbackClipboard: false }});
    }}
    return JSON.stringify({{ ok: false, fallbackClipboard: true, reason: '未找到可接收图片的输入框或文件控件' }});
  }} catch (err) {{
    return JSON.stringify({{ ok: false, fallbackClipboard: true, reason: String(err && err.message || err) }});
  }}
}})()"#
    ))
}

#[cfg(windows)]
async fn eval_string_result(webview: &Webview, script: String) -> Result<String, String> {
    use tokio::sync::oneshot;
    use webview2_com::ExecuteScriptCompletedHandler;
    use windows_core::HSTRING;

    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx_cell = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    webview
        .with_webview(move |wv| unsafe {
            let core = match wv.controller().CoreWebView2() {
                Ok(c) => c,
                Err(e) => {
                    if let Some(sender) = tx_cell.lock().unwrap().take() {
                        let _ = sender.send(Err(e.to_string()));
                    }
                    return;
                }
            };
            let hscript = HSTRING::from(script);
            let tx_cell_cb = std::sync::Arc::clone(&tx_cell);
            let handler = ExecuteScriptCompletedHandler::create(Box::new(move |res, json| {
                if let Some(sender) = tx_cell_cb.lock().unwrap().take() {
                    let _ = sender.send(res.map(|_| json).map_err(|e| e.to_string()));
                }
                Ok(())
            }));
            if let Err(e) = core.ExecuteScript(&hscript, &handler) {
                if let Some(sender) = tx_cell.lock().unwrap().take() {
                    let _ = sender.send(Err(e.to_string()));
                }
            }
        })
        .map_err(|e| e.to_string())?;

    rx.await.map_err(|_| "脚本执行回调中断".to_string())?
}

#[cfg(not(windows))]
async fn eval_string_result(webview: &Webview, script: String) -> Result<String, String> {
    webview.eval(&script).map_err(|e| e.to_string())?;
    Ok(r#"{"ok":true,"method":"eval","fallbackClipboard":false}"#.to_string())
}

#[tauri::command]
pub async fn channel_webview_upload_images(
    app: AppHandle,
    site: ChannelSite,
    profile_id: Option<String>,
    images: Vec<ChannelUploadImage>,
) -> Result<ChannelUploadResult, String> {
    if images.is_empty() {
        return Ok(ChannelUploadResult {
            ok: false,
            method: None,
            fallback_clipboard: true,
            reason: Some("没有可上传的图片".into()),
        });
    }
    let profile = sanitize_profile_id(profile_id.as_deref());
    let label = webview_label(site, &profile);
    let Some(view) = app.get_webview(&label) else {
        return Ok(ChannelUploadResult {
            ok: false,
            method: None,
            fallback_clipboard: true,
            reason: Some(format!("网页渠道 {} 尚未打开", site.as_str())),
        });
    };
    let script = build_upload_images_script(&images)?;
    match eval_string_result(&view, script).await {
        Ok(raw) => {
            // ExecuteScript returns a JSON-encoded string when JS returns a string.
            let inner = serde_json::from_str::<String>(&raw).unwrap_or(raw);
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&inner) {
                return Ok(ChannelUploadResult {
                    ok: parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
                    method: parsed
                        .get("method")
                        .and_then(|v| v.as_str())
                        .map(str::to_string),
                    fallback_clipboard: parsed
                        .get("fallbackClipboard")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                    reason: parsed
                        .get("reason")
                        .and_then(|v| v.as_str())
                        .map(str::to_string),
                });
            }
            Ok(ChannelUploadResult {
                ok: false,
                method: None,
                fallback_clipboard: true,
                reason: Some("无法解析传图脚本返回值".into()),
            })
        }
        Err(err) => Ok(ChannelUploadResult {
            ok: false,
            method: None,
            fallback_clipboard: true,
            reason: Some(err),
        }),
    }
}

#[test]
fn retired_web_channel_is_unavailable() {
    assert!(ChannelSite::from_str_id("libtv").is_none());
    assert!(ChannelSite::from_url(&Url::parse("https://www.liblib.tv/LibTV").unwrap()).is_none());
}

#[test]
fn six_site_routes_and_network_defaults() {
    for name in ["gemini", "flow", "chatgpt", "muse", "jimeng", "doubao"] {
        let site = ChannelSite::from_str_id(name).unwrap();
        assert_eq!(ChannelSite::from_url(&Url::parse(site.home_url()).unwrap()), Some(site));
        assert_eq!(site.uses_overseas_proxy(), !matches!(name, "jimeng" | "doubao"));
    }
}
