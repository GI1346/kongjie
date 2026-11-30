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

use crate::agent_browser::{decode_script_result, eval_capture, same_web_site};
use crate::agent_browser_rules::{is_ready, mark_script, ready_probe_script, unquote_simple};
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
    // 账号池：`wa-<profileKey>` 视图各用独立数据目录，其余（含账号 1 的 `web-<site>`）用共享默认目录
    let (data_dir, store_id) = crate::browser_profiles::data_dir_for_label(app, label)?;
    Ok(WebviewBuilder::new(label, WebviewUrl::External(url))
        .data_directory(data_dir)
        .data_store_identifier(store_id)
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
    if let Some(existing) = app.get_webview(&label) {
        existing.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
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
        if visible.unwrap_or(true) {
            existing.show().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    let rect = bounds.rect();
    let webview = window
        .add_child(builder(&app, &label, target)?, rect.position, rect.size)
        .map_err(|e| format!("打开浏览器视图失败：{e}"))?;
    apply_zoom(&webview, zoom)?;
    if !visible.unwrap_or(true) {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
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

#[tauri::command]
pub async fn browser_view_reload(app: AppHandle, id: String) -> Result<(), String> {
    find(&app, &id)?.reload().map_err(|e| e.to_string())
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
    find(&app, &id)?.set_bounds(bounds.rect()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_show(app: AppHandle, id: String) -> Result<(), String> {
    find(&app, &id)?.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_view_hide(app: AppHandle, id: String) -> Result<(), String> {
    // 视图还没建好时隐藏是无害的空操作（前端浮层可能比视图先出现）
    match app.get_webview(&view_label(&id)?) {
        Some(view) => view.hide().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn browser_view_close(app: AppHandle, id: String) -> Result<(), String> {
    match app.get_webview(&view_label(&id)?) {
        Some(view) => view.close().map_err(|e| e.to_string()),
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

#[derive(Debug, Deserialize)]
struct NativeClickReq {
    kind: Option<String>,
    x: Option<f64>,
    y: Option<f64>,
}

#[cfg(windows)]
async fn call_cdp(view: &Webview, method_name: &'static str, params: String) -> Result<(), String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let tx_slot = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let tx_err = tx_slot.clone();
    view.with_webview(move |platform| {
        let send = |slot: &std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>, val: Result<(), String>| {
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
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, _res| {
            let out = hr.map_err(|e| format!("CDP {method_name} 执行失败：{e}"));
            send(&tx_cb, out);
            Ok(())
        }));
        if let Err(e) = unsafe { core.CallDevToolsProtocolMethod(&method, &json, &handler) } {
            send(&tx_err, Err(format!("CDP {method_name} 调用失败：{e}")));
        }
    })
    .map_err(|e| format!("访问原生 WebView 失败：{e}"))?;
    tokio::time::timeout(Duration::from_secs(2), rx)
        .await
        .map_err(|_| format!("CDP {method_name} 响应超时"))?
        .map_err(|_| format!("CDP {method_name} 通道中断"))?
}

#[cfg(windows)]
async fn dispatch_cdp_mouse_event(
    view: &Webview,
    event_type: &str,
    x: f64,
    y: f64,
    button: Option<&str>,
    click_count: i32,
) -> Result<(), String> {
    let mut payload = serde_json::json!({
        "type": event_type,
        "x": x,
        "y": y,
        "modifiers": 0,
        "pointerType": "mouse",
    });
    if let Some(btn) = button {
        payload["button"] = serde_json::json!(btn);
        payload["buttons"] = serde_json::json!(if event_type == "mousePressed" { 1 } else { 0 });
        payload["clickCount"] = serde_json::json!(click_count);
    }
    call_cdp(view, "Input.dispatchMouseEvent", payload.to_string()).await
}

#[cfg(windows)]
async fn dispatch_trusted_input(view: &Webview, req: NativeClickReq) -> Result<(), String> {
    if req.kind.as_deref() == Some("enter") {
        let down = serde_json::json!({
            "type": "rawKeyDown",
            "key": "Enter",
            "code": "Enter",
            "windowsVirtualKeyCode": 13,
            "nativeVirtualKeyCode": 13,
        });
        let ch = serde_json::json!({ "type": "char", "text": "\r" });
        let up = serde_json::json!({
            "type": "keyUp",
            "key": "Enter",
            "code": "Enter",
            "windowsVirtualKeyCode": 13,
            "nativeVirtualKeyCode": 13,
        });
        call_cdp(view, "Input.dispatchKeyEvent", down.to_string()).await?;
        call_cdp(view, "Input.dispatchKeyEvent", ch.to_string()).await?;
        tokio::time::sleep(Duration::from_millis(35)).await;
        call_cdp(view, "Input.dispatchKeyEvent", up.to_string()).await?;
        return Ok(());
    }
    let (Some(x), Some(y)) = (req.x, req.y) else {
        return Err("原生点击缺少坐标".into());
    };
    if !x.is_finite() || !y.is_finite() {
        return Err("原生点击坐标无效".into());
    }
    if req.kind.as_deref() == Some("move") {
        return dispatch_cdp_mouse_event(view, "mouseMoved", x, y, None, 0).await;
    }
    dispatch_cdp_mouse_event(view, "mouseMoved", x, y, None, 0).await?;
    tokio::time::sleep(Duration::from_millis(35)).await;
    dispatch_cdp_mouse_event(view, "mousePressed", x, y, Some("left"), 1).await?;
    tokio::time::sleep(Duration::from_millis(45)).await;
    dispatch_cdp_mouse_event(view, "mouseReleased", x, y, Some("left"), 1).await?;
    Ok(())
}

#[cfg(not(windows))]
async fn dispatch_trusted_input(_view: &Webview, _req: NativeClickReq) -> Result<(), String> {
    Ok(())
}

/// 在项目浏览器的对应标签页子视图中运行异步网页渠道脚本，轮询 `window.__qhWebAsync` 取回 JSON 结果。
/// 若标签页视图已打开且仍处于同一站点创作域，则直接复用当前页不重载（保住用户在 Flow/豆包中的上下文）。
#[tauri::command]
pub async fn browser_view_run_async(
    app: AppHandle,
    id: String,
    url: String,
    script: String,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let label = view_label(&id)?;
    let target = parse_target(&url)?;
    let total = Duration::from_millis(timeout_ms.unwrap_or(120_000).clamp(5_000, 300_000));
    let view = match app.get_webview(&label) {
        Some(existing) => {
            let keep_current = existing
                .url()
                .map(|cur| same_web_site(&cur, &target))
                .unwrap_or(false);
            if !keep_current {
                let nonce = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
                let _ = eval_capture(
                    |callback| existing.eval_with_callback(mark_script(nonce), callback),
                    Duration::from_millis(1_500),
                )
                .await;
                existing.navigate(target).map_err(|e| e.to_string())?;
                wait_webview_ready(&existing, nonce, 30_000).await?;
            }
            existing
        }
        None => {
            let window = app
                .get_window("main")
                .ok_or_else(|| "主窗口不存在".to_string())?;
            let nonce = VIEW_NONCE.fetch_add(1, Ordering::Relaxed);
            let bounds = ViewBounds { x: 0.0, y: 0.0, width: 1280.0, height: 800.0 }.rect();
            let created = window
                .add_child(builder(&app, &label, target)?, bounds.position, bounds.size)
                .map_err(|e| format!("打开浏览器视图失败：{e}"))?;
            let _ = created.hide();
            wait_webview_ready(&created, nonce, 30_000).await?;
            created
        }
    };
    let _ = view.eval("window.__qhWebAsync = null; window.__qhNeedClick = null; window.__qhNativeClickDone = false; window.__qhNativeClickErr = '';");
    view.eval(&script)
        .map_err(|e| format!("注入网页渠道脚本失败：{e}"))?;
    let started = Instant::now();
    loop {
        let mut handled_input = false;
        let click_probe = eval_capture(
            |callback| view.eval_with_callback("window.__qhNeedClick ?? null", callback),
            Duration::from_millis(1_000),
        )
        .await
        .unwrap_or_default();
        if let Ok(click_json) = decode_script_result(&click_probe) {
            handled_input = true;
            let _ = view.eval("window.__qhNeedClick = null;");
            if let Ok(req) = serde_json::from_str::<NativeClickReq>(&click_json) {
                match dispatch_trusted_input(&view, req).await {
                    Ok(()) => {
                        let _ = view.eval("window.__qhNativeClickDone = true;");
                    }
                    Err(err) => {
                        let escaped = serde_json::to_string(&err).unwrap_or_else(|_| "\"err\"".into());
                        let _ = view.eval(&format!("window.__qhNativeClickErr = {escaped}; window.__qhNativeClickDone = true;"));
                    }
                }
            }
        }
        let probe = eval_capture(
            |callback| view.eval_with_callback("window.__qhWebAsync ?? null", callback),
            Duration::from_millis(1_500),
        )
        .await
        .unwrap_or_default();
        if let Ok(decoded) = decode_script_result(&probe) {
            let _ = view.eval("window.__qhWebAsync = null; window.__qhNeedClick = null;");
            return Ok(decoded);
        }
        if started.elapsed() >= total {
            return Err("网页渠道响应超时，请打开项目浏览器标签页检查生成状态".into());
        }
        let poll_ms = if handled_input || started.elapsed() < Duration::from_secs(6) { 100 } else { 250 };
        tokio::time::sleep(Duration::from_millis(poll_ms)).await;
    }
}
