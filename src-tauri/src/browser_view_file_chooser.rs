//! Supply the canvas asset to the file chooser opened by the site's upload button.
use super::{call_cdp, cdp_mouse, Webview, CDP_FILE_TIMEOUT};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::oneshot;
use webview2_com::{take_pwstr, DevToolsProtocolEventReceivedEventHandler};
use windows_core::{HSTRING, PWSTR};

const EVENT: &str = "Page.fileChooserOpened";
const INTERCEPT: &str = "Page.setInterceptFileChooserDialog";

pub(super) async fn upload(view: &Webview, x: f64, y: f64, paths: &[String]) -> Result<(), String> {
    let (registered, registration) = oneshot::channel();
    let (event, opened) = oneshot::channel();
    view.with_webview(move |platform| {
        let result = (|| unsafe {
            let receiver = platform.controller().CoreWebView2()?.GetDevToolsProtocolEventReceiver(&HSTRING::from(EVENT))?;
            let mut sender = Some(event);
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                if let (Some(args), Some(sender)) = (args, sender.take()) {
                    let mut raw = PWSTR::null();
                    args.ParameterObjectAsJson(&mut raw)?;
                    let params = serde_json::from_str::<Value>(&take_pwstr(raw)).ok();
                    let _ = sender.send(params.and_then(|v| v["backendNodeId"].as_i64()));
                }
                Ok(())
            }));
            let mut token = 0;
            receiver.add_DevToolsProtocolEventReceived(&handler, &mut token)?;
            Ok::<_, windows_core::Error>(token)
        })();
        let _ = registered.send(result.map_err(|e| e.to_string()));
    }).map_err(|e| e.to_string())?;
    let token = registration.await.map_err(|e| e.to_string())??;
    let result = async {
        call_cdp(view, "Page.enable", "{}".into(), CDP_FILE_TIMEOUT).await?;
        call_cdp(view, INTERCEPT, json!({"enabled":true}).to_string(), CDP_FILE_TIMEOUT).await?;
        cdp_mouse(view, "mouseMoved", x, y, false).await?;
        tokio::time::sleep(Duration::from_millis(30)).await;
        cdp_mouse(view, "mousePressed", x, y, true).await?;
        tokio::time::sleep(Duration::from_millis(45)).await;
        cdp_mouse(view, "mouseReleased", x, y, false).await?;
        let node = tokio::time::timeout(Duration::from_secs(4), opened).await
            .map_err(|_| "上传按钮未打开文件选择器".to_string())?
            .map_err(|e| e.to_string())?.ok_or("上传入口未返回文件输入框")?;
        call_cdp(view, "DOM.setFileInputFiles", json!({"files":paths,"backendNodeId":node}).to_string(), CDP_FILE_TIMEOUT).await?;
        Ok(())
    }.await;
    let restored = call_cdp(view, INTERCEPT, json!({"enabled":false}).to_string(), CDP_FILE_TIMEOUT).await;
    let _ = view.with_webview(move |platform| unsafe {
        if let Ok(receiver) = platform.controller().CoreWebView2()
            .and_then(|core| core.GetDevToolsProtocolEventReceiver(&HSTRING::from(EVENT))) {
            let _ = receiver.remove_DevToolsProtocolEventReceived(token);
        }
    });
    result.and(restored.map(|_| ()))
}
