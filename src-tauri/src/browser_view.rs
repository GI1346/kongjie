//! 原生网页视图（2026-11-13，画布浏览器从 iframe 换成 Tauri 2 子 webview）。
//!
//! 为什么：iframe 被 X-Frame-Options / CSP 挡掉大半设计站，跨域也读不到 DOM。
//! 这里用系统 WebView（Windows = WebView2，macOS = WKWebView；**不打包 CEF**）
//! 作为主窗口的**子 webview** 叠在画布浏览器的内容区上：
//!
//! - 默认所有视图共用一份独立数据目录 `<app local data>/browser-profile`（macOS 用固定的
//!   data store identifier），登录状态跨重启保留；下一步 Agent 的隐藏视图复用同一份。
//!   例外：网页渠道账号池的 `wa-<profileKey>` 视图各用独立目录（见 `browser_profiles.rs`）。
//! - 原生层永远画在 DOM 之上：前端负责在 DOM 浮层盖上来时 `browser_view_hide`。
//! - 远端页面**没有** IPC 权限：`capabilities/default.json` 只授给本地源（没有 `remote`），
//!   所以这里不需要改 capability；只能由主窗口调这些命令。
//! - 事件统一发到主窗口：`browser-view:event`，payload `{ id, kind, url?, title? }`。
//!
//! - `browser_view_extract`：在当前页执行前端给的提取脚本（同 Agent 浏览器那份），
//!   画布浏览器的「交给 Agent」用它把当前网页的图片带进对话（2026-11-13 #1089）。
//!
//! Windows 上创建 webview 不能在同步命令里做（WebView2 会死锁，见 wry#583），
//! 所以所有命令都是 `async`。

#[path = "browser_view_placement.rs"]
mod placement;
#[path = "browser_view_compat.rs"]
mod compat;
#[cfg(windows)]
#[path = "browser_view_file_chooser.rs"]
mod file_chooser;
use placement::{Placement, RunGuard, VIEWS};
use crate::agent_browser::{decode_script_result, eval_capture, same_web_site};
use crate::agent_browser_rules::{is_ready, mark_script, ready_probe_script, unquote_simple};
use crate::browser_view_input::{
    bridge_done_script, bridge_init_script, bridge_take_need_script, bridge_take_result_script,
    inline_native_files, parse_input_request, InputAction,
};
#[cfg(windows)]
use crate::browser_view_input::{
    clear_field_payloads, file_target_eval_payload, key_event_payloads, mouse_payload, parse_object_id, FileTarget,
};
use crate::browser_view_rules::{
    is_allowed_navigation, view_id_of_label, view_label, EVENT_NAME, PROFILE_DIR,
};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, Webview,
    WebviewUrl,
};

static VIEW_NONCE: AtomicU64 = AtomicU64::new(1);

/// 与前端 `BrowserViewBounds` 对应：主窗口内容区里的 CSS 像素（= 逻辑像素）。
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct ViewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl ViewBounds {
    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x.max(0.0), self.y.max(0.0)).into(),
            size: LogicalSize::new(self.width.max(1.0), self.height.max(1.0)).into(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ViewEvent<'a> {
    id: &'a str,
    kind: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<&'a str>,
}

/// macOS（WKWebView 不支持 data_directory）用的固定数据仓库 id；其他平台忽略。
pub(crate) const MAC_DATA_STORE_ID: [u8; 16] = *b"qinghua-browser1";

fn emit(app: &AppHandle, event: ViewEvent<'_>) {
    let _ = app.emit_to("main", EVENT_NAME, event);
}

pub(crate) fn parse_target(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|e| format!("网址无效：{e}"))?;
    if !is_allowed_navigation(url.scheme(), url.host_str()) {
        return Err("只能打开公开的 http / https 网页".into());
    }
    Ok(url)
}

fn find(app: &AppHandle, id: &str) -> Result<Webview, String> {
    let label = view_label(id)?;
    app.get_webview(&label)
        .ok_or_else(|| format!("浏览器视图 {id} 还没打开"))
}

pub(crate) fn profile_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("找不到应用数据目录：{e}"))?;
    let dir = base.join(PROFILE_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("建浏览器数据目录失败：{e}"))?;
    Ok(dir)
}

fn builder(
    app: &AppHandle,
    label: &str,
    url: Url,
) -> Result<WebviewBuilder<tauri::Wry>, String> {
    let nav_app = app.clone();
    let nav_label = label.to_string();
    let load_app = app.clone();
    let title_app = app.clone();
    let popup_app = app.clone();
    let popup_label = label.to_string();
    // 4 个网页渠道统一走 `channel-profiles/<site>/<profileId>`，并与画布右侧共享完全一致的代理参数
    let (data_dir, store_id) = crate::browser_profiles::data_dir_for_label(app, label)?;
    let channel_site = crate::browser_profiles::channel_site_and_profile_of_label(label)
        .map(|(site, _)| site)
        .or_else(|| crate::channel_webview::ChannelSite::from_url(&url));
    let yuanbao = compat::is_yuanbao_url(&url);
    let mut wb = WebviewBuilder::new(label, WebviewUrl::External(url))
        .data_directory(data_dir)
        .data_store_identifier(store_id)
        .initialization_script(compat::WEB_COMPAT_INIT_SCRIPT);
    if let Some(site) = channel_site {
        let args = crate::channel_webview::browser_args_for_site(site);
        if !args.is_empty() {
            wb = wb.additional_browser_args(&args);
        }
    }
    if yuanbao {
        wb = wb.user_agent(compat::YUANBAO_CHROME_UA);
    }
    Ok(wb
        .on_navigation(move |url| {
            let allowed = is_allowed_navigation(url.scheme(), url.host_str());
            if !allowed {
                if let Some(id) = view_id_of_label(&nav_label) {
                    emit(
                        &nav_app,
                        ViewEvent { id, kind: "blocked", url: Some(url.as_str()), title: None },
                    );
                }
            }
            allowed
        })
        .on_page_load(move |webview, payload| {
            let Some(id) = view_id_of_label(webview.label()) else { return };
            let kind = match payload.event() {
                PageLoadEvent::Started => "loadStarted",
                PageLoadEvent::Finished => "loadFinished",
            };
            emit(
                &load_app,
                ViewEvent { id, kind, url: Some(payload.url().as_str()), title: None },
            );
        })
        .on_document_title_changed(move |webview, title| {
            let Some(id) = view_id_of_label(webview.label()) else { return };
            emit(&title_app, ViewEvent { id, kind: "title", url: None, title: Some(&title) });
        })
        // `target=_blank` / `window.open`：不另开窗口，在同一个视图里打开（公开地址才跟）
        .on_new_window(move |url, _features| {
            if is_allowed_navigation(url.scheme(), url.host_str()) {
                if let Some(view) = popup_app.get_webview(&popup_label) {
                    let _ = view.navigate(url);
                }
            }
            NewWindowResponse::Deny
        }))
}

const MIN_BROWSER_ZOOM: f64 = 0.5;
const MAX_BROWSER_ZOOM: f64 = 2.0;

fn apply_zoom(webview: &Webview, zoom: Option<f64>) -> Result<(), String> {
    let Some(scale) = zoom.filter(|value| value.is_finite()) else {
        return Ok(());
    };
    webview
        .set_zoom(scale.clamp(MIN_BROWSER_ZOOM, MAX_BROWSER_ZOOM))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_open(
    app: AppHandle,
    id: String,
    url: String,
    bounds: ViewBounds,
    visible: Option<bool>,
    zoom: Option<f64>,
    preserve_if_exists: Option<bool>,
) -> Result<(), String> {
    let label = view_label(&id)?;
    let target = parse_target(&url)?;
    let yuanbao = compat::is_yuanbao_url(&target);
    if let Some(existing) = app.get_webview(&label) {
        if yuanbao {
            #[cfg(windows)]
            compat::attach_yuanbao_request_filter(&label, &existing);
        }
        {
            let mut views = VIEWS.lock().unwrap();
            let state = views.entry(label).or_default();
            state.bounds = bounds;
            state.visible = visible.unwrap_or(true);
            state.apply(&existing)?;
        }
        if yuanbao {
            #[cfg(windows)]
            compat::apply_yuanbao_cdp_compat(&existing).await;
        }
        let cur_url = existing.url().ok().filter(|u| u.as_str() != "about:blank");
        let keep_current = preserve_if_exists.unwrap_or(false) && cur_url.is_some();
        if let Some(ref cur) = cur_url.filter(|_| keep_current) {
            let cur_str = cur.as_str().to_string();
            emit(&app, ViewEvent { id: &id, kind: "loadFinished", url: Some(&cur_str), title: None });
            // 兜底补发一次：前端重挂浮层时 port.subscribe() 为异步 listen，避免错过首条 loadFinished 卡在 loading
            let delay_app = app.clone();
            let delay_id = id.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(120)).await;
                emit(&delay_app, ViewEvent { id: &delay_id, kind: "loadFinished", url: Some(&cur_str), title: None });
            });
        } else {
            existing.navigate(target).map_err(|e| e.to_string())?;
        }
        apply_zoom(&existing, zoom)?;
        return Ok(());
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    let rect = bounds.rect();
    let webview = window
        .add_child(builder(&app, &label, target)?, rect.position, rect.size)
        .map_err(|e| format!("打开浏览器视图失败：{e}"))?;
    {
        let mut views = VIEWS.lock().unwrap();
        let state = views.entry(label).or_default();
        state.bounds = bounds;
        state.visible = visible.unwrap_or(true);
        state.apply(&webview)?;
    }
    if yuanbao {
        #[cfg(windows)]
        {
            compat::attach_yuanbao_request_filter(webview.label(), &webview);
            compat::apply_yuanbao_cdp_compat(&webview).await;
        }
    }
    apply_zoom(&webview, zoom)
}

#[tauri::command]
pub async fn browser_view_set_zoom(
    app: AppHandle,
    id: String,
    zoom: f64,
) -> Result<(), String> {
    if !zoom.is_finite() {
        return Err("网页缩放比例无效".into());
    }
    find(&app, &id)?
        .set_zoom(zoom.clamp(MIN_BROWSER_ZOOM, MAX_BROWSER_ZOOM))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_navigate(
    app: AppHandle,
    id: String,
    url: String,
) -> Result<(), String> {
    let target = parse_target(&url)?;
    find(&app, &id)?.navigate(target).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_back(app: AppHandle, id: String) -> Result<(), String> {
    find(&app, &id)?.eval("history.back()").map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_forward(app: AppHandle, id: String) -> Result<(), String> {
    find(&app, &id)?.eval("history.forward()").map_err(|e| e.to_string())
}

async fn reload_bypass_cache(view: &Webview) -> Result<(), String> {
    #[cfg(windows)]
    {
        let payload = serde_json::json!({ "ignoreCache": true }).to_string();
        if call_cdp(view, "Page.reload", payload, Duration::from_secs(5))
            .await
            .is_ok()
        {
            return Ok(());
        }
    }
    view.reload().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_reload(app: AppHandle, id: String) -> Result<(), String> {
    let view = find(&app, &id)?;
    reload_bypass_cache(&view).await
}

#[tauri::command]
pub async fn browser_view_stop(app: AppHandle, id: String) -> Result<(), String> {
    find(&app, &id)?.eval("window.stop()").map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_set_bounds(
    app: AppHandle,
    id: String,
    bounds: ViewBounds,
) -> Result<(), String> {
    let mut views = VIEWS.lock().unwrap();
    let view = find(&app, &id)?;
    let state = views.entry(view.label().into()).or_default();
    state.bounds = bounds;
    state.apply(&view)
}

#[tauri::command]
pub async fn browser_view_show(app: AppHandle, id: String) -> Result<(), String> {
    let mut views = VIEWS.lock().unwrap();
    let view = find(&app, &id)?;
    let state = views.entry(view.label().into()).or_default();
    state.visible = true;
    state.apply(&view)
}

#[tauri::command]
pub async fn browser_view_hide(app: AppHandle, id: String) -> Result<(), String> {
    // 视图还没建好时隐藏是无害的空操作（前端浮层可能比视图先出现）
    let mut views = VIEWS.lock().unwrap();
    match app.get_webview(&view_label(&id)?) {
        Some(view) => {
            let state = views.entry(view.label().into()).or_default();
            state.visible = false;
            state.apply(&view)
        }
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn browser_view_close(app: AppHandle, id: String) -> Result<(), String> {
    let mut views = VIEWS.lock().unwrap();
    let label = view_label(&id)?;
    match app.get_webview(&label) {
        Some(view) => {
            view.close().map_err(|e| e.to_string())?;
            views.remove(&label);
            Ok(())
        }
        None => Ok(()),
    }
}

/// 在当前页执行提取脚本并取回结果（脚本须同步返回 `JSON.stringify(...)` 字符串）。
/// 只有主窗口（本地源）能调这个命令；远端页面没有 IPC 权限。
#[tauri::command]
pub async fn browser_view_extract(
    app: AppHandle,
    id: String,
    script: String,
) -> Result<String, String> {
    let view = find(&app, &id)?;
    let raw = eval_capture(
        |callback| view.eval_with_callback(script, callback),
        Duration::from_secs(8),
    )
    .await?;
    decode_script_result(&raw)
}

async fn wait_webview_ready(view: &Webview, nonce: u64, timeout_ms: u64) -> Result<(), String> {
    let started = Instant::now();
    let total = Duration::from_millis(timeout_ms);
    loop {
        let probe = eval_capture(
            |callback| view.eval_with_callback(ready_probe_script(nonce), callback),
            Duration::from_millis(1_500),
        )
        .await
        .unwrap_or_default();
        if is_ready(&probe) {
            return Ok(());
        }
        if started.elapsed() >= total / 2 && unquote_simple(&probe) == Some("interactive|0") {
            return Ok(());
        }
        if started.elapsed() >= total {
            return Err("页面加载超时".into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

const CDP_INPUT_TIMEOUT: Duration = Duration::from_secs(2);
const CDP_FILE_TIMEOUT: Duration = Duration::from_secs(8);

fn webchannel_temp_dir(kind: &str) -> std::path::PathBuf {
    let n = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir()
        .join("qinghua-webchannel")
        .join(format!("{kind}-{}-{n}", std::process::id()))
}

/// 一次网页渠道运行里 Rust 侧持有的原生状态：接管下载的回调、下载到的文件、上传用的临时文件。
#[derive(Default)]
struct NativeRunState {
    #[cfg_attr(not(windows), allow(dead_code))]
    download_dir: Option<std::path::PathBuf>,
    #[cfg_attr(not(windows), allow(dead_code))]
    download_token: Option<i64>,
    #[cfg_attr(not(windows), allow(dead_code))]
    download_seq: std::sync::Arc<AtomicU64>,
    #[cfg_attr(not(windows), allow(dead_code))]
    seen_downloads: std::collections::HashSet<std::path::PathBuf>,
    taken: std::collections::HashMap<String, std::path::PathBuf>,
    temp_dirs: Vec<std::path::PathBuf>,
}

impl NativeRunState {
    /// 把页面结果里的下载令牌换成真实文件内容。
    fn inline_result(&self, decoded: &str) -> String {
        if self.taken.is_empty() {
            return decoded.to_string();
        }
        inline_native_files(decoded, |token| {
            self.taken.get(token).and_then(|path| std::fs::read(path).ok())
        })
    }

    async fn cleanup(&mut self, view: &Webview) {
        #[cfg(windows)]
        if let Some(token) = self.download_token.take() {
            let _ = view.with_webview(move |platform| {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_4;
                use windows_core::Interface;
                if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
                    if let Ok(core4) = core.cast::<ICoreWebView2_4>() {
                        let _ = unsafe { core4.remove_DownloadStarting(token) };
                    }
                }
            });
        }
        #[cfg(not(windows))]
        let _ = view;
        for dir in self.temp_dirs.drain(..) {
            let _ = std::fs::remove_dir_all(dir);
        }
        self.taken.clear();
    }
}

#[cfg(windows)]
async fn call_cdp(
    view: &Webview,
    method_name: &'static str,
    params: String,
    timeout: Duration,
) -> Result<String, String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;

    type Slot = std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<String, String>>>>>;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let tx_slot: Slot = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let tx_err = tx_slot.clone();
    view.with_webview(move |platform| {
        let send = |slot: &Slot, val: Result<String, String>| {
            if let Ok(mut guard) = slot.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(val);
                }
            }
        };
        let core = match unsafe { platform.controller().CoreWebView2() } {
            Ok(c) => c,
            Err(e) => {
                send(&tx_err, Err(format!("获取 CoreWebView2 失败：{e}")));
                return;
            }
        };
        let method = HSTRING::from(method_name);
        let json = HSTRING::from(params);
        let tx_cb = tx_slot.clone();
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, res| {
            let out = hr.map(|_| res).map_err(|e| format!("CDP {method_name} 执行失败：{e}"));
            send(&tx_cb, out);
            Ok(())
        }));
        if let Err(e) = unsafe { core.CallDevToolsProtocolMethod(&method, &json, &handler) } {
            send(&tx_err, Err(format!("CDP {method_name} 调用失败：{e}")));
        }
    })
    .map_err(|e| format!("访问原生 WebView 失败：{e}"))?;
    tokio::time::timeout(timeout, rx)
        .await
        .map_err(|_| format!("CDP {method_name} 响应超时"))?
        .map_err(|_| format!("CDP {method_name} 通道中断"))?
}

#[cfg(windows)]
async fn cdp_payloads(view: &Webview, method: &'static str, payloads: Vec<serde_json::Value>) -> Result<(), String> {
    for (idx, payload) in payloads.into_iter().enumerate() {
        if idx > 0 {
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        call_cdp(view, method, payload.to_string(), CDP_INPUT_TIMEOUT).await?;
    }
    Ok(())
}

#[cfg(windows)]
async fn cdp_mouse(view: &Webview, event_type: &str, x: f64, y: f64, pressed: bool) -> Result<(), String> {
    call_cdp(
        view,
        "Input.dispatchMouseEvent",
        mouse_payload(event_type, x, y, pressed).to_string(),
        Duration::from_secs(5),
    )
    .await
    .map(|_| ())
    .map_err(|err| format!("{event_type}: {err}"))
}

/// 用 WebView2 的 DownloadStarting 事件接管下载：文件直接落到临时目录，不弹下载框，也不改页面里的任何原型。
#[cfg(windows)]
async fn arm_download_capture(view: &Webview, state: &mut NativeRunState) -> Result<(), String> {
    use webview2_com::DownloadStartingEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_4;
    use windows_core::{Interface, HSTRING};

    if state.download_token.is_some() {
        return Ok(());
    }
    let dir = webchannel_temp_dir("dl");
    std::fs::create_dir_all(&dir).map_err(|e| format!("建下载临时目录失败：{e}"))?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<i64, String>>();
    let cb_dir = dir.clone();
    let seq = state.download_seq.clone();
    view.with_webview(move |platform| {
        let registered = (|| -> Result<i64, String> {
            let core = unsafe { platform.controller().CoreWebView2() }
                .map_err(|e| format!("获取 CoreWebView2 失败：{e}"))?;
            let core4 = core
                .cast::<ICoreWebView2_4>()
                .map_err(|e| format!("WebView2 版本过旧，不支持接管下载：{e}"))?;
            let handler = DownloadStartingEventHandler::create(Box::new(move |_sender, args| {
                if let Some(args) = args {
                    let n = seq.fetch_add(1, Ordering::Relaxed);
                    let path = cb_dir.join(format!("qh-dl-{n}.bin"));
                    let target = HSTRING::from(path.to_string_lossy().as_ref());
                    unsafe {
                        let _ = args.SetResultFilePath(&target);
                        let _ = args.SetHandled(true);
                    }
                }
                Ok(())
            }));
            let mut token: i64 = 0;
            unsafe { core4.add_DownloadStarting(&handler, &mut token) }
                .map_err(|e| format!("注册下载接管失败：{e}"))?;
            Ok(token)
        })();
        let _ = tx.send(registered);
    })
    .map_err(|e| format!("访问原生 WebView 失败：{e}"))?;
    let token = tokio::time::timeout(Duration::from_secs(3), rx)
        .await
        .map_err(|_| "注册下载接管超时".to_string())?
        .map_err(|_| "注册下载接管通道中断".to_string())??;
    state.download_token = Some(token);
    state.temp_dirs.push(dir.clone());
    state.download_dir = Some(dir);
    Ok(())
}

/// 等一个接管到的下载写完（文件大小连续两次不变），返回给页面的令牌。
#[cfg(windows)]
async fn take_download(state: &mut NativeRunState, timeout_ms: u64) -> Result<String, String> {
    let Some(dir) = state.download_dir.clone() else {
        return Err("还没开始接管下载".into());
    };
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let mut last_sizes: std::collections::HashMap<std::path::PathBuf, u64> = Default::default();
    while Instant::now() < deadline {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if !name.starts_with("qh-dl-") || !name.ends_with(".bin") || state.seen_downloads.contains(&path) {
                    continue;
                }
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if size > 0 && last_sizes.get(&path) == Some(&size) {
                    state.seen_downloads.insert(path.clone());
                    let token = format!("dl-{}", state.taken.len() + 1);
                    state.taken.insert(token.clone(), path);
                    return Ok(token);
                }
                last_sizes.insert(path, size);
            }
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    Err("等待网页下载超时（没有收到下载文件）".into())
}

/// 执行一次页面请求的原生动作。成功时可带一个回给页面的值（下载令牌）。
#[cfg(windows)]
async fn dispatch_trusted_input(
    view: &Webview,
    action: InputAction,
    state: &mut NativeRunState,
) -> Result<Option<String>, String> {
    match action {
        InputAction::Move { x, y } => cdp_mouse(view, "mouseMoved", x, y, false).await.map(|_| None),
        InputAction::Click { x, y } => {
            cdp_mouse(view, "mouseMoved", x, y, false).await?;
            tokio::time::sleep(Duration::from_millis(40)).await;
            cdp_mouse(view, "mousePressed", x, y, true).await?;
            tokio::time::sleep(Duration::from_millis(55)).await;
            cdp_mouse(view, "mouseReleased", x, y, false).await?;
            Ok(None)
        }
        InputAction::Key { key, modifiers } => {
            cdp_payloads(view, "Input.dispatchKeyEvent", key_event_payloads(&key, modifiers)?).await?;
            Ok(None)
        }
        InputAction::ClearField => {
            cdp_payloads(view, "Input.dispatchKeyEvent", clear_field_payloads()).await?;
            Ok(None)
        }
        InputAction::Type { text } => {
            let payload = serde_json::json!({ "text": text });
            call_cdp(view, "Input.insertText", payload.to_string(), CDP_FILE_TIMEOUT).await?;
            Ok(None)
        }
        InputAction::Files { files, target } => {
            let dir = webchannel_temp_dir("up");
            std::fs::create_dir_all(&dir).map_err(|e| format!("建上传临时目录失败：{e}"))?;
            state.temp_dirs.push(dir.clone());
            let mut paths = Vec::with_capacity(files.len());
            for file in files {
                let path = dir.join(&file.name);
                std::fs::write(&path, &file.bytes).map_err(|e| format!("写参考图临时文件失败：{e}"))?;
                paths.push(path.to_string_lossy().to_string());
            }
            match target {
                FileTarget::Chooser(x, y) => return file_chooser::upload(view, x, y, &paths).await.map(|_| None),
                FileTarget::Drop(x, y) => {
                    let data = serde_json::json!({ "items": [], "files": paths, "dragOperationsMask": 1 });
                    for event in ["dragEnter", "dragOver", "drop"] {
                        let payload = serde_json::json!({ "type": event, "x": x, "y": y, "data": data });
                        call_cdp(view, "Input.dispatchDragEvent", payload.to_string(), CDP_FILE_TIMEOUT).await?;
                    }
                    return Ok(None);
                }
                FileTarget::Input => {}
            }
            let found = call_cdp(view, "Runtime.evaluate", file_target_eval_payload().to_string(), CDP_INPUT_TIMEOUT).await?;
            let object_id = parse_object_id(&found).ok_or_else(|| "页面没有给出要上传的文件输入框".to_string())?;
            let payload = serde_json::json!({ "files": paths, "objectId": object_id });
            call_cdp(view, "DOM.setFileInputFiles", payload.to_string(), CDP_FILE_TIMEOUT).await?;
            Ok(None)
        }
        InputAction::DownloadArm => arm_download_capture(view, state).await.map(|_| None),
        InputAction::DownloadTake { timeout_ms } => take_download(state, timeout_ms).await.map(Some),
    }
}

#[cfg(not(windows))]
async fn dispatch_trusted_input(
    _view: &Webview,
    _action: InputAction,
    _state: &mut NativeRunState,
) -> Result<Option<String>, String> {
    // 只有 Windows WebView2 有 CDP；其他平台明确报错，让页面脚本决定是否退回（Flow 不退回）。
    Err("当前系统没有原生可信输入通道（仅 Windows 版支持）".into())
}

fn acquire_run_view(app: &AppHandle, label: &str, target: &Url) -> Result<(RunGuard, bool), String> {
    let token = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
    let mut views = VIEWS.lock().unwrap();
    let mut state = views.get(label).copied().unwrap_or_else(Placement::default);
    state.begin(token)?;
    let (view, created) = match app.get_webview(label) {
        Some(view) => (view, false),
        None => {
            let window = app.get_window("main").ok_or_else(|| "主窗口不存在".to_string())?;
            let rect = state.rect();
            let view = window.add_child(builder(app, label, target.clone())?.focused(false), rect.position, rect.size)
                .map_err(|e| format!("打开浏览器视图失败：{e}"))?;
            (view, true)
        }
    };
    state.apply(&view)?;
    views.insert(label.into(), state);
    Ok((RunGuard(view, token), created))
}

async fn ensure_run_view(app: &AppHandle, label: &str, target: Url, fresh: bool, navigate: bool) -> Result<RunGuard, String> {
    let yuanbao = compat::is_yuanbao_url(&target);
    let (guard, created) = acquire_run_view(app, label, &target)?;
    let existing = &guard.0;
    if created {
        wait_webview_ready(existing, guard.1, 30_000).await?;
        if yuanbao {
            #[cfg(windows)]
            {
                compat::attach_yuanbao_request_filter(label, existing);
                compat::apply_yuanbao_cdp_compat(existing).await;
                let nonce = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
                let _ = eval_capture(
                    |callback| existing.eval_with_callback(mark_script(nonce), callback),
                    Duration::from_millis(1_500),
                )
                .await;
                reload_bypass_cache(existing).await?;
                wait_webview_ready(existing, nonce, 30_000).await?;
            }
        }
    } else {
        if yuanbao {
            #[cfg(windows)]
            {
                compat::attach_yuanbao_request_filter(label, existing);
                compat::apply_yuanbao_cdp_compat(existing).await;
            }
        }
        let keep_current = existing
            .url()
            .map(|cur| same_web_site(&cur, &target))
            .unwrap_or(false);
        if !keep_current || fresh || navigate {
            let nonce = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
            let _ = eval_capture(
                |callback| existing.eval_with_callback(mark_script(nonce), callback),
                Duration::from_millis(1_500),
            )
            .await;
            if keep_current && !navigate {
                // 自动恢复：同站点绕过缓存刷新当前页（保住 Flow 项目并清掉元宝等站点陈旧 SPA 缓存）
                reload_bypass_cache(existing).await?;
            } else {
                existing.navigate(target).map_err(|e| e.to_string())?;
            }
            wait_webview_ready(existing, nonce, 30_000).await?;
        }
    }
    Ok(guard)
}

async fn poll_run(view: &Webview, total: Duration, state: &mut NativeRunState) -> Result<String, String> {
    let started = Instant::now();
    let take_need = bridge_take_need_script();
    let take_result = bridge_take_result_script();
    loop {
        let mut handled_input = false;
        let need_probe = eval_capture(
            |callback| view.eval_with_callback(take_need.clone(), callback),
            Duration::from_millis(1_000),
        )
        .await
        .unwrap_or_default();
        if let Ok(need_json) = decode_script_result(&need_probe) {
            handled_input = true;
            let outcome = match parse_input_request(&need_json) {
                Ok(action) => dispatch_trusted_input(view, action, state).await,
                Err(err) => Err(err),
            };
            let done = match outcome {
                Ok(reply) => bridge_done_script(None, reply.as_deref()),
                Err(err) => bridge_done_script(Some(&err), None),
            };
            let _ = view.eval(&done);
        }
        let probe = eval_capture(
            |callback| view.eval_with_callback(take_result.clone(), callback),
            Duration::from_millis(1_500),
        )
        .await
        .unwrap_or_default();
        if let Ok(decoded) = decode_script_result(&probe) {
            return Ok(state.inline_result(&decoded));
        }
        if started.elapsed() >= total {
            return Err("网页渠道响应超时，请打开项目浏览器标签页检查生成状态".into());
        }
        let poll_ms = if handled_input || started.elapsed() < Duration::from_secs(6) { 100 } else { 250 };
        tokio::time::sleep(Duration::from_millis(poll_ms)).await;
    }
}

/// 在项目浏览器的对应标签页子视图中运行异步网页渠道脚本，轮询 `window.__qhBridge.result` 取回 JSON 结果。
/// 若标签页视图已打开且仍处于同一站点创作域，则直接复用当前页不重载（保住用户在 Flow/豆包中的上下文）；
/// `fresh = true` 时先刷新当前页（Flow 报「异常活动」后的自动恢复用）。
/// `navigate = true` 时无论是否同站点都打开 `url`，用于核对历史列表、进入已确认的每日会话。
#[tauri::command]
pub async fn browser_view_run_async(
    app: AppHandle,
    id: String,
    url: String,
    script: String,
    timeout_ms: Option<u64>,
    fresh: Option<bool>,
    navigate: Option<bool>,
) -> Result<String, String> {
    let label = view_label(&id)?;
    let target = parse_target(&url)?;
    let total = Duration::from_millis(crate::browser_view_rules::channel_timeout_ms(&id, timeout_ms));
    let guard = ensure_run_view(&app, &label, target, fresh.unwrap_or(false), navigate.unwrap_or(false)).await?;
    let view = &guard.0;
    let _ = view.eval(&bridge_init_script());
    view.eval(&script)
        .map_err(|e| format!("注入网页渠道脚本失败：{e}"))?;
    let mut state = NativeRunState::default();
    let result = poll_run(view, total, &mut state).await;
    state.cleanup(view).await;
    result
}
