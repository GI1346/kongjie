//! 远端网页兼容性初始化脚本（2026-12-01）。
//!
//! 为什么需要这层：
//! Tauri 2 会对每个子 webview（包含 `WebviewUrl::External`）注入不可配置的 `window.isTauri = true`。
//! 腾讯元宝前端自己的桌面端也是 Tauri 构建，会通过 `@tauri-apps/api` 的 `isTauri()` 判定运行环境：
//! `"X-Instance-ID": isTauri() ? 1 : 5`，导致轻画内置浏览器发出 PC 端实例标识 `1` 但缺少客户端版本号，
//! 被元宝后端误判为「当前版本过低，已无法继续使用」。
//!
//! 这里仅针对 `yuanbao.tencent.com` 域名，在请求发出的网络头出口处把被 `isTauri()` 误置的
//! `X-Instance-ID: 1/2` 还原为标准网页版 `'5'`；不影响任何其他网站，也不改动非元宝页面的全局对象。

/// 腾讯元宝伪装标准桌面 Chrome UA 与 Client Hints，避免 `Edg/158` + `Microsoft Edge WebView2`
/// 被远端版本校验误判为「当前版本过低，已无法继续使用」。
pub(crate) const YUANBAO_CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

pub(crate) const YUANBAO_FALLBACK_WEB_VERSION: &str = "2.95.1";

pub(crate) fn resolve_yuanbao_app_version(web_version: Option<&str>) -> &str {
    match web_version.map(str::trim) {
        Some(v) if !v.is_empty() => v,
        _ => YUANBAO_FALLBACK_WEB_VERSION,
    }
}

pub(crate) fn is_yuanbao_url(url: &tauri::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    h == "yuanbao.tencent.com" || h.ends_with(".yuanbao.tencent.com")
}

#[cfg(windows)]
pub(crate) async fn apply_yuanbao_cdp_compat(view: &tauri::Webview) {
    let params = serde_json::json!({
        "userAgent": YUANBAO_CHROME_UA,
        "acceptLanguage": "zh-CN,zh;q=0.9,en;q=0.8",
        "platform": "Win32",
        "userAgentMetadata": {
            "brands": [
                { "brand": "Chromium", "version": "136" },
                { "brand": "Google Chrome", "version": "136" },
                { "brand": "Not.A/Brand", "version": "24" }
            ],
            "fullVersionList": [
                { "brand": "Chromium", "version": "136.0.7103.93" },
                { "brand": "Google Chrome", "version": "136.0.7103.93" },
                { "brand": "Not.A/Brand", "version": "24.0.0.0" }
            ],
            "platform": "Windows",
            "platformVersion": "15.0.0",
            "architecture": "x86",
            "model": "",
            "mobile": false,
            "bitness": "64",
            "wow64": false
        }
    })
    .to_string();
    let _ = super::call_cdp(
        view,
        "Emulation.setUserAgentOverride",
        params,
        super::Duration::from_secs(3),
    )
    .await;
}

#[cfg(windows)]
pub(crate) fn attach_yuanbao_request_filter(label: &str, view: &tauri::Webview) {
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
    use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
    use windows_core::{HSTRING, PWSTR};

    static FILTERED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let set = FILTERED.get_or_init(|| Mutex::new(HashSet::new()));
    let key = label.to_string();
    {
        let mut guard = set.lock().unwrap();
        if !guard.insert(key.clone()) {
            return;
        }
    }
    let res = view.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else {
            return;
        };
        let uri_pat = HSTRING::from("https://yuanbao.tencent.com/*");
        let _ = core.AddWebResourceRequestedFilter(&uri_pat, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
        let handler = WebResourceRequestedEventHandler::create(Box::new(|_sender, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let Ok(req) = args.Request() else {
                return Ok(());
            };
            let mut uri_raw = PWSTR::null();
            let uri = if req.Uri(&mut uri_raw).is_ok() {
                take_pwstr(uri_raw)
            } else {
                String::new()
            };
            let Ok(headers) = req.Headers() else {
                return Ok(());
            };
            let read_hdr = |name: &str| -> Option<String> {
                let mut val = PWSTR::null();
                if headers.GetHeader(&HSTRING::from(name), &mut val).is_ok() {
                    Some(take_pwstr(val))
                } else {
                    None
                }
            };
            let before_inst = read_hdr("X-Instance-ID");
            if matches!(before_inst.as_deref().map(str::trim), Some("1") | Some("2")) {
                let _ = headers.SetHeader(&HSTRING::from("X-Instance-ID"), &HSTRING::from("5"));
            }
            if uri.contains("/api/") {
                let app_ver = read_hdr("X-AppVersion");
                if app_ver.as_deref().map(str::trim).unwrap_or("").is_empty() {
                    let web_ver = read_hdr("X-WebVersion");
                    let resolved = resolve_yuanbao_app_version(web_ver.as_deref());
                    let _ = headers.SetHeader(
                        &HSTRING::from("X-AppVersion"),
                        &HSTRING::from(resolved),
                    );
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_WebResourceRequested(&handler, &mut token);
    });
    if res.is_err() {
        set.lock().unwrap().remove(&key);
    }
}

/// 注入子 WebView 的文档启动前脚本（先于目标网页所有脚本执行）。
pub(crate) const WEB_COMPAT_INIT_SCRIPT: &str = r#"(function(){
  try {
    var host = String((window.location && window.location.hostname) || '').toLowerCase();
    if (host !== 'yuanbao.tencent.com' && !host.endsWith('.yuanbao.tencent.com')) return;
    var normalizeHeader = function(name, value) {
      if (String(name || '').toLowerCase() !== 'x-instance-id') return value;
      var s = String(value == null ? '' : value).trim();
      return (s === '1' || s === '2') ? '5' : value;
    };
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype && XMLHttpRequest.prototype.setRequestHeader) {
      var origSetReqHeader = XMLHttpRequest.prototype.setRequestHeader;
      XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
        return origSetReqHeader.call(this, name, normalizeHeader(name, value));
      };
    }
    if (typeof window.Headers === 'function' && Headers.prototype) {
      var origSet = Headers.prototype.set;
      if (origSet) {
        Headers.prototype.set = function(name, value) {
          return origSet.call(this, name, normalizeHeader(name, value));
        };
      }
      var origAppend = Headers.prototype.append;
      if (origAppend) {
        Headers.prototype.append = function(name, value) {
          return origAppend.call(this, name, normalizeHeader(name, value));
        };
      }
      var OrigHeaders = window.Headers;
      var PatchedHeaders = function Headers(init) {
        var inst = new OrigHeaders(init);
        var cur = inst.get('x-instance-id');
        if (cur === '1' || cur === '2') origSet.call(inst, 'x-instance-id', '5');
        return inst;
      };
      PatchedHeaders.prototype = OrigHeaders.prototype;
      try { window.Headers = PatchedHeaders; } catch (_) {}
    }
    var wrapGetYbHeaders = function(fn) {
      if (typeof fn !== 'function' || fn.__qhPatched) return fn;
      var wrapped = function() {
        var res = fn.apply(this, arguments);
        try {
          if (res && typeof res === 'object') {
            if (res['X-Instance-ID'] === 1 || res['X-Instance-ID'] === '1' || res['X-Instance-ID'] === 2 || res['X-Instance-ID'] === '2') {
              res['X-Instance-ID'] = 5;
            }
            if (res['x-instance-id'] === 1 || res['x-instance-id'] === '1' || res['x-instance-id'] === 2 || res['x-instance-id'] === '2') {
              res['x-instance-id'] = 5;
            }
            if (!res['X-AppVersion'] && !res['x-appversion']) {
              res['X-AppVersion'] = res['X-WebVersion'] || '2.95.1';
            }
          }
        } catch (_) {}
        return res;
      };
      wrapped.__qhPatched = true;
      return wrapped;
    };
    var hookWebApiObj = function(obj) {
      if (!obj || typeof obj !== 'object' || obj.__qhWebApiHooked) return obj;
      var curFn = typeof obj.getYbCommonHeaders === 'function' ? wrapGetYbHeaders(obj.getYbCommonHeaders) : obj.getYbCommonHeaders;
      try {
        Object.defineProperty(obj, 'getYbCommonHeaders', {
          configurable: true,
          enumerable: true,
          get: function() { return curFn; },
          set: function(fn) { curFn = typeof fn === 'function' ? wrapGetYbHeaders(fn) : fn; },
        });
        obj.__qhWebApiHooked = true;
      } catch (_) {}
      return obj;
    };
    try {
      var curWebApi = window.$webApi ? hookWebApiObj(window.$webApi) : window.$webApi;
      Object.defineProperty(window, '$webApi', {
        configurable: true,
        enumerable: true,
        get: function() { return curWebApi; },
        set: function(val) { curWebApi = hookWebApiObj(val); },
      });
    } catch (_) {}
    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch;
      window.fetch = function(input, init) {
        try {
          if (typeof Request !== 'undefined' && input instanceof Request && input.headers) {
            var cur = input.headers.get('x-instance-id');
            if (cur === '1' || cur === '2') {
              var nextHeaders = new Headers(input.headers);
              nextHeaders.set('x-instance-id', '5');
              input = new Request(input, { headers: nextHeaders });
            }
          }
          if (init && init.headers) {
            var h = init.headers;
            if (typeof Headers !== 'undefined' && h instanceof Headers) {
              var hv = h.get('x-instance-id');
              if (hv === '1' || hv === '2') h.set('x-instance-id', '5');
            } else if (Array.isArray(h)) {
              init = Object.assign({}, init, {
                headers: h.map(function(pair) {
                  return Array.isArray(pair) && pair.length >= 2
                    ? [pair[0], normalizeHeader(pair[0], pair[1])]
                    : pair;
                }),
              });
            } else if (typeof h === 'object') {
              var patched = null;
              for (var k in h) {
                if (!Object.prototype.hasOwnProperty.call(h, k)) continue;
                var nv = normalizeHeader(k, h[k]);
                if (nv !== h[k]) {
                  if (!patched) patched = Object.assign({}, h);
                  patched[k] = nv;
                }
              }
              if (patched) init = Object.assign({}, init, { headers: patched });
            }
          }
        } catch (_) {}
        return origFetch.call(this, input, init);
      };
    }
  } catch (_) {}
})();"#;

#[cfg(test)]
mod tests {
    use super::{is_yuanbao_url, resolve_yuanbao_app_version, WEB_COMPAT_INIT_SCRIPT, YUANBAO_CHROME_UA};

    #[test]
    fn yuanbao_compat_script_scopes_strictly_to_yuanbao_and_patches_all_transports() {
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("yuanbao.tencent.com"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("x-instance-id"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("X-AppVersion"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("XMLHttpRequest"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("Headers.prototype"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("window.Headers"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("window.fetch"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("window.$webApi"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("getYbCommonHeaders"));
        assert!(WEB_COMPAT_INIT_SCRIPT.contains("'5'"));
    }

    #[test]
    fn detects_only_yuanbao_hosts_and_uses_desktop_chrome_ua() {
        assert!(is_yuanbao_url(&tauri::Url::parse("https://yuanbao.tencent.com/chat").unwrap()));
        assert!(is_yuanbao_url(&tauri::Url::parse("https://sub.YUANBAO.tencent.com/").unwrap()));
        assert!(!is_yuanbao_url(&tauri::Url::parse("https://chatgpt.com/").unwrap()));
        assert!(!is_yuanbao_url(&tauri::Url::parse("https://evil-yuanbao.tencent.com.example/").unwrap()));
        assert!(YUANBAO_CHROME_UA.contains("Chrome/136.0.0.0"));
        assert!(!YUANBAO_CHROME_UA.contains("Edg/"));
    }

    #[test]
    fn resolves_yuanbao_app_version_with_trimmed_web_version_fallback() {
        assert_eq!(resolve_yuanbao_app_version(Some("2.96.0")), "2.96.0");
        assert_eq!(resolve_yuanbao_app_version(Some(" 2.95.1 ")), "2.95.1");
        assert_eq!(resolve_yuanbao_app_version(Some("  ")), "2.95.1");
        assert_eq!(resolve_yuanbao_app_version(None), "2.95.1");
    }
}
