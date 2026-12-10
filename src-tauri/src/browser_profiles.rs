//! 网页渠道账号池：每个账号一份独立的浏览器数据（2026-11-30）。
//!
//! 为什么这样做（详见 docs / 报告 web-account-pool.md）：
//! - 现在锁定的 Tauri 2.12.1 / tauri-runtime-wry 2.12.1 **没有**把 WebView2 的
//!   `ProfileName`（同一数据目录下的命名 profile）暴露出来（wry 0.57 有
//!   `with_profile_name`，但 tauri 2.12 的 WebviewBuilder 不转发；2.13 才加了
//!   `profile_identifier`）。所以这里用“每个账号一个独立数据目录”：
//!   tauri-runtime-wry 按 `data_directory` 建不同的 WebContext → wry 为每个目录各建一个
//!   WebView2 环境（各自一组 msedgewebview2 进程），cookie / localStorage / IndexedDB 完全分开。
//!   WebView2 允许同一个应用里同时存在多个不同用户数据目录的环境，挂在同一个窗口里也行；
//!   唯一的硬限制是“同一个数据目录的环境参数必须一致”，我们不改 browser args，没问题。
//! - macOS 的 WKWebView 不认 data_directory，改用按账号派生的 `data_store_identifier`（macOS 14+）。
//! - 老用户的登录在 `browser-profile`（默认数据目录）里：账号 1 继续用它，视图 id 仍是
//!   `web-<site>`，所以升级后不用重新登录。新账号的视图 id 是 `wa-<profileKey>`，
//!   数据目录是 `browser-profiles/<profileKey>`。视图 id → 数据目录是**纯规则推导**，
//!   不需要前端先“登记”，标签页恢复 / 后台运行时也不会串号。

use crate::browser_view::{profile_dir, MAC_DATA_STORE_ID};
use crate::browser_view_rules::view_id_of_label;
use crate::channel_webview::{self, ChannelSite};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// 账号视图 id 前缀：`wa-<profileKey>`（总长仍需满足视图 id 的 32 字符上限）。
pub const ACCOUNT_VIEW_PREFIX: &str = "wa-";
/// 非默认账号的数据目录根：`<app local data>/browser-profiles/<profileKey>`。
pub const PROFILES_DIR: &str = "browser-profiles";
const TRASH_PREFIX: &str = ".trash-";

/// profileKey 形如 `flow-a1b2c3d4`：站点 id（2–16 个小写字母）+ `-` + 8 位 `[a-z0-9]`。
pub fn is_profile_key(key: &str) -> bool {
    let Some((site, suffix)) = key.split_once('-') else { return false };
    (2..=16).contains(&site.len())
        && site.bytes().all(|b| b.is_ascii_lowercase())
        && suffix.len() == 8
        && suffix.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

pub fn profile_key_of_view_id(id: &str) -> Option<&str> {
    id.strip_prefix(ACCOUNT_VIEW_PREFIX).filter(|key| is_profile_key(key))
}

pub fn profile_key_of_label(label: &str) -> Option<&str> {
    view_id_of_label(label).and_then(profile_key_of_view_id)
}

fn fnv1a(seed: u64, bytes: &[u8]) -> u64 {
    let mut hash = seed;
    for b in bytes {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// macOS 用的数据仓库 id：由 profileKey 稳定派生（同一个 key 永远得到同一个 id）。
pub fn mac_store_id(key: &str) -> [u8; 16] {
    let a = fnv1a(0xcbf2_9ce4_8422_2325, key.as_bytes());
    let b = fnv1a(0x84222325_cbf29ce4, key.as_bytes());
    let mut out = [0u8; 16];
    out[..8].copy_from_slice(&a.to_le_bytes());
    out[8..].copy_from_slice(&b.to_le_bytes());
    out
}

fn profiles_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("找不到应用数据目录：{e}"))?;
    Ok(base.join(PROFILES_DIR))
}

/// 若视图 label 属于 4 个网页渠道（`web-<site>` 或 `wa-<site>-<8位>`），解析出对应的 `(ChannelSite, profileId)`，
/// 确保与画布右侧 `channel_webview.rs` 共用完全相同的持久化 Profile 目录与代理策略。
pub(crate) fn channel_site_and_profile_of_label(label: &str) -> Option<(ChannelSite, String)> {
    let view_id = view_id_of_label(label)?;
    if let Some(key) = profile_key_of_view_id(view_id) {
        let (site_str, _) = key.split_once('-')?;
        let site = ChannelSite::from_str_id(site_str)?;
        return Some((site, channel_webview::sanitize_profile_id(Some(key))));
    }
    if let Some(site_str) = view_id.strip_prefix("web-") {
        let site = ChannelSite::from_str_id(site_str)?;
        return Some((site, channel_webview::sanitize_profile_id(Some("default"))));
    }
    None
}

/// 给 `browser_view::builder` 用：按视图 label 决定数据目录与 macOS 数据仓库 id。
/// 4 个网页渠道（gemini / flow / doubao / libtv）统一走 `channel-profiles/<site>/<profileId>`；
/// 其他普通视图继续用共享的默认目录。
pub(crate) fn data_dir_for_label(
    app: &AppHandle,
    label: &str,
) -> Result<(PathBuf, [u8; 16]), String> {
    if let Some((site, profile_id)) = channel_site_and_profile_of_label(label) {
        let dir = channel_webview::profile_data_dir(app, site, &profile_id)?;
        let store_id = channel_webview::mac_store_id(site, &profile_id);
        return Ok((dir, store_id));
    }
    match profile_key_of_label(label) {
        Some(key) => {
            let dir = profiles_root(app)?.join(key);
            std::fs::create_dir_all(&dir).map_err(|e| format!("建账号浏览器数据目录失败：{e}"))?;
            Ok((dir, mac_store_id(key)))
        }
        None => Ok((profile_dir(app)?, MAC_DATA_STORE_ID)),
    }
}

fn purge_trash(root: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(TRASH_PREFIX) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// 删除一个账号的浏览器数据（cookie / 存储 / 缓存）。
/// 先关掉用这个数据目录的所有视图；WebView2 进程退出、释放文件锁要一点时间，所以重试；
/// 实在删不掉就先改名成 `.trash-*`（账号立刻“失效”），下次删除时顺手清掉。
#[tauri::command]
pub async fn browser_profile_delete(app: AppHandle, profile_key: String) -> Result<(), String> {
    if !is_profile_key(&profile_key) {
        return Err(format!("无效的账号数据标识：{profile_key}"));
    }
    for (label, view) in app.webviews() {
        if profile_key_of_label(&label) == Some(profile_key.as_str()) {
            let _ = view.close();
        }
    }
    #[cfg(target_os = "macos")]
    {
        tokio::time::sleep(Duration::from_millis(300)).await;
        let _ = app.remove_data_store(mac_store_id(&profile_key)).await;
    }
    let (root, dir) = if let Some((site_str, _)) = profile_key.split_once('-') {
        if let Some(site) = ChannelSite::from_str_id(site_str) {
            let clean_id = channel_webview::sanitize_profile_id(Some(&profile_key));
            let target = channel_webview::profile_data_dir(&app, site, &clean_id)?;
            let parent = target.parent().map(PathBuf::from).unwrap_or_else(|| target.clone());
            (parent, target)
        } else {
            let r = profiles_root(&app)?;
            let d = r.join(&profile_key);
            (r, d)
        }
    } else {
        let r = profiles_root(&app)?;
        let d = r.join(&profile_key);
        (r, d)
    };
    purge_trash(&root);
    if !dir.exists() {
        return Ok(());
    }
    let mut last_err = String::new();
    for _ in 0..12 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        match std::fs::remove_dir_all(&dir) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => last_err = e.to_string(),
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let trash = root.join(format!("{TRASH_PREFIX}{profile_key}-{stamp}"));
    std::fs::rename(&dir, &trash)
        .map_err(|e| format!("账号浏览器数据正在被占用，删除失败：{last_err}；改名也失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_key_rules() {
        assert!(is_profile_key("flow-a1b2c3d4"));
        assert!(is_profile_key("chatgpt-00000000"));
        assert!(!is_profile_key("default"));
        assert!(!is_profile_key("flow-a1b2c3d"));
        assert!(!is_profile_key("flow-A1B2C3D4"));
        assert!(!is_profile_key("f-a1b2c3d4"));
        assert!(!is_profile_key("../x-a1b2c3d4"));
        assert!(!is_profile_key("flow-a1b2c3d4/.."));
    }

    #[test]
    fn view_id_mapping_keeps_legacy_views_on_default_profile() {
        assert_eq!(profile_key_of_view_id("wa-flow-a1b2c3d4"), Some("flow-a1b2c3d4"));
        assert_eq!(profile_key_of_view_id("web-flow"), None);
        assert_eq!(profile_key_of_view_id("canvas"), None);
        assert_eq!(profile_key_of_label("browser-view-wa-doubao-zz99aa11"), Some("doubao-zz99aa11"));
        assert_eq!(profile_key_of_label("browser-view-web-doubao"), None);
    }

    #[test]
    fn mac_store_id_is_stable_and_distinct() {
        assert_eq!(mac_store_id("flow-a1b2c3d4"), mac_store_id("flow-a1b2c3d4"));
        assert_ne!(mac_store_id("flow-a1b2c3d4"), mac_store_id("flow-a1b2c3d5"));
        assert_ne!(mac_store_id("flow-a1b2c3d4"), MAC_DATA_STORE_ID);
    }
}
