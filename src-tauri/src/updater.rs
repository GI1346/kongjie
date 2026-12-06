use crate::hot_update::{self, HotUpdateState};
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;

/// 「检查更新」后交给前端的**一份状态**（双轨：整包 `full` + 前端热更新 `hot`）。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateStatus {
    /// `not-configured` / `up-to-date` / `available` / `failed`
    state: String,
    /// `full`（整包安装器） / `hot`（前端轻量热更新） / `null`
    kind: Option<String>,
    /// 装在用户机器上的壳版本
    current: String,
    /// 当前正在运行的前端热更版本号（未启用热更包时为 `null`）
    hot_version: Option<String>,
    version: Option<String>,
    notes: Option<String>,
    size: Option<u64>,
    /// 失败时的原话：**如实回**，不吞
    error: Option<String>,
}

fn update_status(state: &str, current: String, hot_version: Option<String>) -> UpdateStatus {
    UpdateStatus {
        state: state.into(),
        kind: None,
        current,
        hot_version,
        version: None,
        notes: None,
        size: None,
        error: None,
    }
}

fn update_failed(current: String, hot_version: Option<String>, error: String) -> UpdateStatus {
    UpdateStatus {
        state: "failed".into(),
        kind: None,
        current,
        hot_version,
        version: None,
        notes: None,
        size: None,
        error: Some(error),
    }
}

/// 「没有配更新地址」要单独认出来
fn is_not_configured(err: &tauri_plugin_updater::Error) -> bool {
    matches!(err, tauri_plugin_updater::Error::EmptyEndpoints)
}

/// 双轨检查更新：
/// 1. 优先查 Tauri 整包更新（`latest.json`）—— 若壳版本升级则必须走整包安装；
/// 2. 无整包新版时再查前端热更新（`hot-manifest.json`）—— 轻量免重装；
/// 3. 两者均无新版则报 `up-to-date`（并附带当前热更版本号）。
#[tauri::command]
pub(crate) async fn check_update(app: tauri::AppHandle) -> UpdateStatus {
    let hot = app.state::<HotUpdateState>();
    let current = app.package_info().version.to_string();
    let hot_version = hot.active_version();
    hot.clear_pending();

    let mut full_error: Option<String> = None;
    let mut full_not_configured = false;

    match app.updater() {
        Ok(updater) => match updater.check().await {
            Ok(Some(update)) => {
                return UpdateStatus {
                    state: "available".into(),
                    kind: Some("full".into()),
                    current,
                    hot_version,
                    version: Some(update.version.clone()),
                    notes: update.body.clone(),
                    size: None,
                    error: None,
                };
            }
            Ok(None) => {}
            Err(err) if is_not_configured(&err) => full_not_configured = true,
            Err(err) => full_error = Some(err.to_string()),
        },
        Err(err) if is_not_configured(&err) => full_not_configured = true,
        Err(err) => full_error = Some(err.to_string()),
    }

    match hot_update::check_hot_manifest(&hot).await {
        Ok(Some(manifest)) => {
            let version = manifest.bundle_version.clone();
            let notes = manifest.notes.clone();
            let size = manifest.size;
            hot.set_pending(manifest);
            return UpdateStatus {
                state: "available".into(),
                kind: Some("hot".into()),
                current,
                hot_version,
                version: Some(version),
                notes,
                size,
                error: None,
            };
        }
        Ok(None) => {
            if let Some(err) = full_error {
                return update_failed(current, hot_version, err);
            }
            if full_not_configured {
                return update_status("not-configured", current, hot_version);
            }
            update_status("up-to-date", current, hot_version)
        }
        Err(hot_err) => {
            // 整包检查成功（说明已是最新壳）且热更拉取失败时，若用户网络暂不可达则如实上报；
            // 若整包未配置，沿用 not-configured。
            if full_not_configured && full_error.is_none() {
                return update_status("not-configured", current, hot_version);
            }
            update_failed(current, hot_version, full_error.unwrap_or(hot_err))
        }
    }
}

/// 下载 → **验签**（公钥在 `tauri.conf.json`）→ 应用更新：
/// - 前端热更轨：解包至热更目录、热切换 `Assets` 并直接重载主窗口；
/// - 整包更新轨：交给 NSIS 静默安装并自动重启。
#[tauri::command]
pub(crate) async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let hot = app.state::<HotUpdateState>();
    if hot.has_pending() {
        if let Some(manifest) = hot.take_pending() {
            return hot_update::apply_hot_manifest(&app, &hot, &manifest).await;
        }
    }
    let updater = app.updater().map_err(|err| err.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|err| err.to_string())?
        .ok_or_else(|| "没有可用的更新".to_string())?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|err| err.to_string())?;
    Ok(())
}
