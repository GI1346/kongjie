//! 网页渠道「原生可信输入」的请求解析与 CDP 载荷构造（2026-11-30）。
//!
//! 为什么：Google Flow 的 reCAPTCHA Enterprise 会给「页面里合成的事件 / 改原型 / execCommand」打低分，
//! 结果就是「我们发现了一些异常活动」。所以页面脚本只负责「找元素、算坐标」，真正的点击、按键、
//! 打字、选文件都交给 Rust 用 WebView2 的 CDP（Input.* / DOM.setFileInputFiles）发出，
//! 页面收到的是 `isTrusted = true` 的真实输入。
//!
//! 这里全是纯函数（不依赖 tauri / WebView2），任何平台都能单测；真正调用 CDP 的代码在 `browser_view.rs`。
//!
//! 页面与 Rust 之间只用一个不可枚举的全局对象 `window.__qhBridge` 交换数据：
//! - `need`：页面要 Rust 做的事（JSON 字符串），Rust 取走后清空；
//! - `done / err / reply`：Rust 做完后回写；
//! - `result`：页面最终结果（JSON 字符串）；
//! - `fileTarget`：要塞文件的 `<input type=file>` 元素（Rust 用 Runtime.evaluate 拿它的 objectId）。

use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};

/// 页面里唯一的桥接对象名（不可枚举、不可覆写）。
pub(crate) const BRIDGE: &str = "__qhBridge";
const MAX_TEXT_CHARS: usize = 20_000;
const MAX_FILES: usize = 8;
const MAX_FILE_BYTES: usize = 25 * 1024 * 1024;
const MAX_DOWNLOAD_WAIT_MS: u64 = 120_000;

/// 修饰键位：与 CDP `Input.dispatchKeyEvent.modifiers` 一致。
pub(crate) const MOD_CTRL: i64 = 2;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReq {
    kind: Option<String>,
    x: Option<f64>,
    y: Option<f64>,
    text: Option<String>,
    key: Option<String>,
    modifiers: Option<i64>,
    files: Option<Vec<RawFile>>,
    timeout_ms: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct RawFile {
    name: Option<String>,
    base64: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct InputFile {
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum FileTarget {
    Input,
    Chooser(f64, f64),
    Drop(f64, f64),
}

/// 页面能请求的原生动作。
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum InputAction {
    /// 鼠标移到某点（悬停，让卡片菜单按钮出现）
    Move { x: f64, y: f64 },
    /// 鼠标左键单击
    Click { x: f64, y: f64 },
    /// 单个按键（Enter / Escape / Backspace / Tab / 方向键 / Ctrl+A）
    Key { key: String, modifiers: i64 },
    /// 在当前焦点处输入文字（CDP Input.insertText，相当于输入法上屏）
    Type { text: String },
    /// 清空当前焦点输入框：Ctrl+A 再 Backspace
    ClearField,
    /// 把文件塞进 `__qhBridge.fileTarget` 指向的 `<input type=file>`
    Files { files: Vec<InputFile>, target: FileTarget },
    /// 开始接管下载（之后页面点「下载」时，文件落到临时目录而不弹下载框）
    DownloadArm,
    /// 等待一个接管到的下载完成，回给页面一个令牌
    DownloadTake { timeout_ms: u64 },
}

fn finite_point(x: Option<f64>, y: Option<f64>) -> Result<(f64, f64), String> {
    let (Some(x), Some(y)) = (x, y) else {
        return Err("原生点击缺少坐标".into());
    };
    if !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 {
        return Err("原生点击坐标无效".into());
    }
    Ok((x, y))
}

/// 解析页面写进 `__qhBridge.need` 的 JSON 请求。旧版 `{kind:'enter'}` 也兼容。
pub(crate) fn parse_input_request(raw: &str) -> Result<InputAction, String> {
    let req: RawReq = serde_json::from_str(raw).map_err(|e| format!("原生输入请求格式错误：{e}"))?;
    let kind = req.kind.as_deref().unwrap_or("click");
    match kind {
        "move" => finite_point(req.x, req.y).map(|(x, y)| InputAction::Move { x, y }),
        "click" => finite_point(req.x, req.y).map(|(x, y)| InputAction::Click { x, y }),
        "enter" => Ok(InputAction::Key { key: "Enter".into(), modifiers: 0 }),
        "key" => {
            let key = req.key.unwrap_or_default();
            let modifiers = req.modifiers.unwrap_or(0);
            if key_spec(&key).is_none() {
                return Err(format!("不支持的原生按键：{key}"));
            }
            if !(0..=15).contains(&modifiers) {
                return Err("原生按键修饰键无效".into());
            }
            Ok(InputAction::Key { key, modifiers })
        }
        "type" => {
            let text = req.text.unwrap_or_default();
            if text.is_empty() {
                return Err("原生输入文字为空".into());
            }
            if text.chars().count() > MAX_TEXT_CHARS {
                return Err("提示词太长（超过 2 万字），请精简后重试".into());
            }
            Ok(InputAction::Type { text })
        }
        "clear" => Ok(InputAction::ClearField),
        "files" | "chooseFiles" | "dropFiles" => {
            let raw_files = req.files.unwrap_or_default();
            if raw_files.is_empty() || raw_files.len() > MAX_FILES {
                return Err("参考图数量无效（1–8 张）".into());
            }
            let mut files = Vec::with_capacity(raw_files.len());
            for (idx, f) in raw_files.into_iter().enumerate() {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(f.base64.unwrap_or_default().trim())
                    .map_err(|_| "参考图数据损坏（base64 解码失败）".to_string())?;
                if bytes.is_empty() || bytes.len() > MAX_FILE_BYTES {
                    return Err("参考图为空或超过 25MB".into());
                }
                files.push(InputFile { name: sanitize_file_name(f.name.as_deref(), idx), bytes });
            }
            let target = match kind {
                "files" => FileTarget::Input,
                _ => {
                    let (x, y) = finite_point(req.x, req.y)?;
                    if kind == "chooseFiles" { FileTarget::Chooser(x, y) } else { FileTarget::Drop(x, y) }
                }
            };
            Ok(InputAction::Files { files, target })
        }
        "downloadArm" => Ok(InputAction::DownloadArm),
        "downloadTake" => Ok(InputAction::DownloadTake {
            timeout_ms: req.timeout_ms.unwrap_or(90_000).clamp(1_000, MAX_DOWNLOAD_WAIT_MS),
        }),
        other => Err(format!("未知的原生输入类型：{other}")),
    }
}

/// (key, code, windowsVirtualKeyCode, 输入字符)
fn key_spec(key: &str) -> Option<(&'static str, &'static str, i64, Option<&'static str>)> {
    Some(match key {
        "Enter" => ("Enter", "Enter", 13, Some("\r")),
        "Escape" => ("Escape", "Escape", 27, None),
        "Backspace" => ("Backspace", "Backspace", 8, None),
        "Tab" => ("Tab", "Tab", 9, None),
        "Delete" => ("Delete", "Delete", 46, None),
        "ArrowDown" => ("ArrowDown", "ArrowDown", 40, None),
        "ArrowUp" => ("ArrowUp", "ArrowUp", 38, None),
        "a" | "A" => ("a", "KeyA", 65, Some("a")),
        _ => return None,
    })
}

/// 一次按键对应的 CDP `Input.dispatchKeyEvent` 载荷序列（rawKeyDown → char? → keyUp）。
pub(crate) fn key_event_payloads(key: &str, modifiers: i64) -> Result<Vec<Value>, String> {
    let (k, code, vk, text) = key_spec(key).ok_or_else(|| format!("不支持的原生按键：{key}"))?;
    let mut down = json!({
        "type": "rawKeyDown",
        "key": k,
        "code": code,
        "windowsVirtualKeyCode": vk,
        "nativeVirtualKeyCode": vk,
        "modifiers": modifiers,
    });
    if k == "a" && modifiers & MOD_CTRL != 0 {
        down["commands"] = json!(["selectAll"]);
    }
    let mut out = vec![down];
    if let Some(t) = text.filter(|_| modifiers == 0) {
        out.push(json!({ "type": "char", "key": k, "code": code, "text": t, "unmodifiedText": t, "modifiers": 0 }));
    }
    out.push(json!({
        "type": "keyUp",
        "key": k,
        "code": code,
        "windowsVirtualKeyCode": vk,
        "nativeVirtualKeyCode": vk,
        "modifiers": modifiers,
    }));
    Ok(out)
}

/// 清空当前输入框：Ctrl+A + Backspace。
pub(crate) fn clear_field_payloads() -> Vec<Value> {
    let mut out = key_event_payloads("a", MOD_CTRL).unwrap_or_default();
    out.extend(key_event_payloads("Backspace", 0).unwrap_or_default());
    out
}

pub(crate) fn mouse_payload(event_type: &str, x: f64, y: f64, pressed: bool) -> Value {
    let mut payload = json!({ "type": event_type, "x": x, "y": y, "modifiers": 0, "pointerType": "mouse" });
    if event_type != "mouseMoved" {
        payload["button"] = json!("left");
        payload["buttons"] = json!(if pressed { 1 } else { 0 });
        payload["clickCount"] = json!(1);
    }
    payload
}

/// 只保留安全字符，防止路径穿越；空名给默认名。
pub(crate) fn sanitize_file_name(name: Option<&str>, idx: usize) -> String {
    let cleaned: String = name
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(80)
        .collect();
    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        format!("ref-{idx}.png")
    } else {
        format!("{idx}-{trimmed}")
    }
}

/// 从 `Runtime.evaluate` 的返回里取出元素的 objectId（不是 DOM 节点就返回 None）。
pub(crate) fn parse_object_id(runtime_result: &str) -> Option<String> {
    let v: Value = serde_json::from_str(runtime_result).ok()?;
    let r = v.get("result")?;
    if r.get("subtype").and_then(Value::as_str) != Some("node") {
        return None;
    }
    r.get("objectId").and_then(Value::as_str).map(str::to_string)
}

pub(crate) fn file_target_eval_payload() -> Value {
    json!({ "expression": format!("(window.{BRIDGE} && window.{BRIDGE}.fileTarget) || null"), "returnByValue": false })
}

/// 按文件头猜 MIME（下载回来的文件名没有扩展名）。
pub(crate) fn sniff_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        "video/mp4"
    } else if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        "video/webm"
    } else {
        "application/octet-stream"
    }
}

/// 页面结果里 `assets[i].nativeFile = "dl-1"` 的条目换成真实文件内容（dataUrl）。
/// 解析失败时原样返回（宁可让前端报「没有产物」，也不吞结果）。
pub(crate) fn inline_native_files(result_json: &str, mut read: impl FnMut(&str) -> Option<Vec<u8>>) -> String {
    let Ok(mut root) = serde_json::from_str::<Value>(result_json) else {
        return result_json.to_string();
    };
    let Some(assets) = root.get_mut("assets").and_then(Value::as_array_mut) else {
        return result_json.to_string();
    };
    let mut changed = false;
    for asset in assets.iter_mut() {
        let Some(obj) = asset.as_object_mut() else { continue };
        let Some(token) = obj.get("nativeFile").and_then(Value::as_str).map(str::to_string) else { continue };
        obj.remove("nativeFile");
        changed = true;
        let Some(bytes) = read(&token) else { continue };
        let sniffed = sniff_mime(&bytes);
        let declared = obj.get("mime").and_then(Value::as_str).unwrap_or("").to_string();
        let mime = if sniffed != "application/octet-stream" { sniffed.to_string() } else if declared.is_empty() { sniffed.to_string() } else { declared };
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        obj.insert("dataUrl".into(), json!(format!("data:{mime};base64,{b64}")));
        obj.insert("mime".into(), json!(mime));
    }
    if !changed {
        return result_json.to_string();
    }
    root.to_string()
}

/// 运行前注入：建好（或复位）不可枚举的桥接对象。
pub(crate) fn bridge_init_script() -> String {
    format!(
        "(function(){{try{{var d=Object.getOwnPropertyDescriptor(window,'{BRIDGE}');var b=d&&d.value;\
if(!b||typeof b!=='object'){{b={{}};Object.defineProperty(window,'{BRIDGE}',{{value:b,enumerable:false,configurable:true,writable:false}});}}\
b.result=null;b.need=null;b.done=false;b.err='';b.reply=null;b.fileTarget=null;}}catch(e){{}}}})()"
    )
}

/// 取走页面的原生输入请求（取走即清空，避免重复执行）。
pub(crate) fn bridge_take_need_script() -> String {
    format!("(function(){{var b=window.{BRIDGE};if(!b||!b.need)return null;var n=b.need;b.need=null;return n}})()")
}

/// 取走页面的最终结果。
pub(crate) fn bridge_take_result_script() -> String {
    format!("(function(){{var b=window.{BRIDGE};if(!b)return JSON.stringify({{status:'web-document-changed',url:location.href}});if(!b.result)return null;var r=b.result;b.result=null;b.need=null;return r}})()")
}

/// 回写原生动作的完成状态（err 为空表示成功；reply 是给页面的附加值，例如下载令牌）。
pub(crate) fn bridge_done_script(err: Option<&str>, reply: Option<&str>) -> String {
    let err_js = serde_json::to_string(err.unwrap_or("")).unwrap_or_else(|_| "\"err\"".into());
    let reply_js = reply
        .map(|r| serde_json::to_string(r).unwrap_or_else(|_| "null".into()))
        .unwrap_or_else(|| "null".into());
    format!("(function(){{var b=window.{BRIDGE};if(b){{b.err={err_js};b.reply={reply_js};b.done=true;}}}})()")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_click_move_and_legacy_enter() {
        assert_eq!(parse_input_request(r#"{"kind":"click","x":10,"y":20}"#).unwrap(), InputAction::Click { x: 10.0, y: 20.0 });
        assert_eq!(parse_input_request(r#"{"x":1,"y":2}"#).unwrap(), InputAction::Click { x: 1.0, y: 2.0 });
        assert_eq!(parse_input_request(r#"{"kind":"move","x":3,"y":4}"#).unwrap(), InputAction::Move { x: 3.0, y: 4.0 });
        assert_eq!(parse_input_request(r#"{"kind":"enter"}"#).unwrap(), InputAction::Key { key: "Enter".into(), modifiers: 0 });
    }

    #[test]
    fn rejects_bad_coordinates_and_unknown_kinds() {
        assert!(parse_input_request(r#"{"kind":"click"}"#).is_err());
        assert!(parse_input_request(r#"{"kind":"click","x":-1,"y":2}"#).is_err());
        assert!(parse_input_request(r#"{"kind":"key","key":"F12"}"#).is_err());
        assert!(parse_input_request(r#"{"kind":"evil"}"#).is_err());
        assert!(parse_input_request("not json").is_err());
    }

    #[test]
    fn parses_type_clear_and_limits_text() {
        assert_eq!(parse_input_request(r#"{"kind":"type","text":"小猫"}"#).unwrap(), InputAction::Type { text: "小猫".into() });
        assert!(parse_input_request(r#"{"kind":"type","text":""}"#).is_err());
        let long = format!(r#"{{"kind":"type","text":"{}"}}"#, "a".repeat(MAX_TEXT_CHARS + 1));
        assert!(parse_input_request(&long).is_err());
        assert_eq!(parse_input_request(r#"{"kind":"clear"}"#).unwrap(), InputAction::ClearField);
    }

    #[test]
    fn parses_files_and_sanitizes_names() {
        let req = r#"{"kind":"files","files":[{"name":"../../etc/pa ss.png","base64":"iVBORw0KGgo="}]}"#;
        let InputAction::Files { files, target: FileTarget::Input } = parse_input_request(req).unwrap() else { panic!("not files") };
        assert_eq!(files[0].name, "0-etcpass.png");
        assert_eq!(&files[0].bytes[0..4], &[0x89, b'P', b'N', b'G']);
        assert!(parse_input_request(r#"{"kind":"files","files":[]}"#).is_err());
        assert!(parse_input_request(r#"{"kind":"files","files":[{"name":"a","base64":"@@@"}]}"#).is_err());
        let chooser = req.replace("files\",", "chooseFiles\",\"x\":30,\"y\":40,");
        assert!(matches!(parse_input_request(&chooser), Ok(InputAction::Files { target: FileTarget::Chooser(30.0, 40.0), .. })));
        assert!(parse_input_request(&req.replace("files\",", "chooseFiles\",")).is_err());
        let drop = chooser.replace("chooseFiles", "dropFiles");
        assert!(matches!(parse_input_request(&drop), Ok(InputAction::Files { target: FileTarget::Drop(30.0, 40.0), .. })));
        assert!(parse_input_request(&req.replace("files\",", "dropFiles\",")).is_err());
        assert_eq!(sanitize_file_name(None, 2), "ref-2.png");
    }

    #[test]
    fn download_take_timeout_is_clamped() {
        assert_eq!(parse_input_request(r#"{"kind":"downloadTake","timeoutMs":5}"#).unwrap(), InputAction::DownloadTake { timeout_ms: 1_000 });
        assert_eq!(parse_input_request(r#"{"kind":"downloadTake","timeoutMs":999999}"#).unwrap(), InputAction::DownloadTake { timeout_ms: MAX_DOWNLOAD_WAIT_MS });
        assert_eq!(parse_input_request(r#"{"kind":"downloadArm"}"#).unwrap(), InputAction::DownloadArm);
    }

    #[test]
    fn key_payloads_have_char_only_without_modifiers() {
        let enter = key_event_payloads("Enter", 0).unwrap();
        assert_eq!(enter.len(), 3);
        assert_eq!(enter[0]["type"], "rawKeyDown");
        assert_eq!(enter[1]["text"], "\r");
        assert_eq!(enter[2]["type"], "keyUp");
        let esc = key_event_payloads("Escape", 0).unwrap();
        assert_eq!(esc.len(), 2);
        let sel = key_event_payloads("a", MOD_CTRL).unwrap();
        assert_eq!(sel.len(), 2);
        assert_eq!(sel[0]["commands"][0], "selectAll");
        assert_eq!(sel[0]["modifiers"], MOD_CTRL);
        assert_eq!(clear_field_payloads().len(), 4);
    }

    #[test]
    fn mouse_payload_shapes() {
        let m = mouse_payload("mouseMoved", 1.0, 2.0, false);
        assert!(m.get("button").is_none());
        let p = mouse_payload("mousePressed", 1.0, 2.0, true);
        assert_eq!(p["buttons"], 1);
        assert_eq!(p["button"], "left");
    }

    #[test]
    fn object_id_only_for_dom_nodes() {
        assert_eq!(parse_object_id(r#"{"result":{"type":"object","subtype":"node","objectId":"7.1"}}"#).as_deref(), Some("7.1"));
        assert_eq!(parse_object_id(r#"{"result":{"type":"object","subtype":"null"}}"#), None);
        assert_eq!(parse_object_id("{}"), None);
    }

    #[test]
    fn sniffs_common_media() {
        assert_eq!(sniff_mime(&[0x89, b'P', b'N', b'G', 1]), "image/png");
        assert_eq!(sniff_mime(&[0xFF, 0xD8, 0xFF, 0]), "image/jpeg");
        assert_eq!(sniff_mime(b"RIFF\0\0\0\0WEBPVP8 "), "image/webp");
        assert_eq!(sniff_mime(b"\0\0\0\x18ftypmp42"), "video/mp4");
        assert_eq!(sniff_mime(b"hello"), "application/octet-stream");
    }

    #[test]
    fn inlines_native_files_into_data_urls() {
        let raw = r#"{"status":"ok","assets":[{"nativeFile":"dl-1","mime":"image/png","cardUrl":"x"},{"url":"https://a/b.png"}]}"#;
        let out = inline_native_files(raw, |tok| (tok == "dl-1").then(|| vec![0xFF, 0xD8, 0xFF, 0xE0]));
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["assets"][0]["mime"], "image/jpeg");
        assert!(v["assets"][0]["dataUrl"].as_str().unwrap().starts_with("data:image/jpeg;base64,"));
        assert!(v["assets"][0].get("nativeFile").is_none());
        assert_eq!(v["assets"][1]["url"], "https://a/b.png");
        assert_eq!(inline_native_files("oops", |_| None), "oops");
        let untouched = r#"{"status":"ok","text":"hi"}"#;
        assert_eq!(inline_native_files(untouched, |_| None), untouched);
    }

    #[test]
    fn bridge_scripts_use_one_non_enumerable_global() {
        let init = bridge_init_script();
        assert!(init.contains("enumerable:false"));
        assert!(init.contains(BRIDGE));
        assert!(!init.contains("__qhNeedClick"));
        assert!(bridge_take_need_script().contains("b.need=null"));
        assert!(bridge_take_result_script().contains("web-document-changed"));
        assert!(bridge_done_script(Some("坏了"), Some("dl-1")).contains("\"dl-1\""));
    }
}
