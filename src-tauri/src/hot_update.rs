use crate::system_proxy;
use base64::Engine;
use flate2::read::GzDecoder;
use minisign_verify::{PublicKey, Signature};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::{App, Manager, Runtime, State};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};

/// 前端热更新清单主地址与镜像回退（仅接受通过内置 Ed25519 公钥验签的归档，镜像无法篡改内容）。
const HOT_MANIFEST_URLS: &[&str] = &[
    "https://github.com/GI1346/kongjie/releases/latest/download/hot-manifest.json",
    "https://gh-proxy.com/https://github.com/GI1346/kongjie/releases/latest/download/hot-manifest.json",
];
const MIRROR_PREFIX: &str = "https://gh-proxy.com/";
/// 前端热更包体积硬上限（50 MB），防止异常响应耗尽内存。
const MAX_HOT_BUNDLE_BYTES: usize = 50 * 1024 * 1024;
/// 连续未确认启动达到此次数即判定热更包无法正常渲染，自动回退内置前端。
const MAX_UNCONFIRMED_BOOTS: u32 = 2;
const ACTIVE_FILE: &str = "active.json";
const HOT_ROOT_DIR: &str = "hot-updates";
const BUNDLES_DIR: &str = "bundles";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HotManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub bundle_version: String,
    pub shell_version: String,
    pub min_shell_version: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    pub url: String,
    pub sha256: String,
    pub signature: String,
    #[serde(default)]
    pub size: Option<u64>,
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ActiveHotRecord {
    bundle_version: String,
    shell_version: String,
    sha256: String,
    confirmed: bool,
    boot_attempts: u32,
}

#[derive(Debug, Clone)]
pub(crate) struct LoadedHotBundle {
    version: String,
    dir: PathBuf,
    /// 内联脚本 CSP SHA-256 哈希（每次热更只驻留几十字节，满足 `CspHash::Script(&str)` 生命周期）
    csp_hashes: HashMap<String, Vec<&'static str>>,
}

pub(crate) type OverlayHandle = Arc<RwLock<Option<LoadedHotBundle>>>;

/// 包装 Tauri 内置 `EmbeddedAssets`：存在已验签热更包时优先从热更目录提供同源资源，
/// 无热更包或回退时无缝交回内置资源，确保 `http://tauri.localhost` 同源、IPC 与 localStorage 不受影响。
pub(crate) struct HotOverlayAssets<R: Runtime> {
    embedded: Box<dyn tauri::Assets<R>>,
    active: OverlayHandle,
}

impl<R: Runtime> HotOverlayAssets<R> {
    pub(crate) fn new(embedded: Box<dyn tauri::Assets<R>>, active: OverlayHandle) -> Self {
        Self { embedded, active }
    }
}

struct EmptyAssets;

impl<R: Runtime> tauri::Assets<R> for EmptyAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// 将 Tauri `Context` 原有内置资源包装进 `HotOverlayAssets`，保持同源与完整回退能力。
pub(crate) fn wrap_context_assets<R: Runtime>(
    context: &mut tauri::Context<R>,
    active: OverlayHandle,
) {
    let embedded = context.set_assets(Box::new(EmptyAssets));
    context.set_assets(Box::new(HotOverlayAssets::new(embedded, active)));
}

impl<R: Runtime> tauri::Assets<R> for HotOverlayAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let guard = self.active.read().ok()?;
        if let Some(bundle) = guard.as_ref() {
            let rel = sanitize_asset_key(key.as_ref())?;
            let target = bundle.dir.join(rel);
            let bytes = std::fs::read(target).ok()?;
            return Some(Cow::Owned(bytes));
        }
        drop(guard);
        self.embedded.get(key)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        if let Ok(guard) = self.active.read() {
            if let Some(bundle) = guard.as_ref() {
                let normalized = html_path.as_ref().trim_start_matches('/').to_string();
                if let Some(hashes) = bundle.csp_hashes.get(&normalized) {
                    let owned: Vec<CspHash<'static>> = hashes
                        .iter()
                        .copied()
                        .map(CspHash::Script)
                        .collect();
                    return Box::new(owned.into_iter());
                }
                return Box::new(std::iter::empty());
            }
        }
        self.embedded.csp_hashes(html_path)
    }
}

pub(crate) struct HotUpdateState {
    pub(crate) overlay: OverlayHandle,
    root_dir: Option<PathBuf>,
    shell_version: String,
    pubkey: String,
    pending: Mutex<Option<HotManifest>>,
}

impl HotUpdateState {
    pub(crate) fn new(
        overlay: OverlayHandle,
        root_dir: Option<PathBuf>,
        shell_version: String,
        pubkey: String,
    ) -> Self {
        Self {
            overlay,
            root_dir,
            shell_version,
            pubkey,
            pending: Mutex::new(None),
        }
    }

    pub(crate) fn active_version(&self) -> Option<String> {
        self.overlay
            .read()
            .ok()
            .and_then(|guard| guard.as_ref().map(|bundle| bundle.version.clone()))
    }

    pub(crate) fn clear_pending(&self) {
        if let Ok(mut guard) = self.pending.lock() {
            *guard = None;
        }
    }

    pub(crate) fn set_pending(&self, manifest: HotManifest) {
        if let Ok(mut guard) = self.pending.lock() {
            *guard = Some(manifest);
        }
    }

    pub(crate) fn take_pending(&self) -> Option<HotManifest> {
        self.pending.lock().ok().and_then(|mut guard| guard.take())
    }

    pub(crate) fn has_pending(&self) -> bool {
        self.pending
            .lock()
            .ok()
            .map(|guard| guard.is_some())
            .unwrap_or(false)
    }
}

/// 从 `tauri.conf.json` 的 `plugins.updater.pubkey` 读取 Minisign 公钥文本（与整包更新共用同一密钥）。
pub(crate) fn read_updater_pubkey(app: &tauri::AppHandle) -> Option<String> {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|val| val.get("pubkey"))
        .and_then(|val| val.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub(crate) fn hot_root_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join(HOT_ROOT_DIR))
}

/// 启动阶段加载并校验已激活的热更包；若壳版本升级或连续未确认崩溃达到上限，自动回退内置前端。
pub(crate) fn bootstrap_hot_bundle(
    root: &Path,
    shell_version: &str,
    overlay: &OverlayHandle,
) -> Option<String> {
    if cfg!(debug_assertions) {
        return None;
    }
    bootstrap_hot_bundle_inner(root, shell_version, overlay)
}

fn bootstrap_hot_bundle_inner(
    root: &Path,
    shell_version: &str,
    overlay: &OverlayHandle,
) -> Option<String> {
    let active_path = root.join(ACTIVE_FILE);
    let raw = std::fs::read_to_string(&active_path).ok()?;
    let mut record: ActiveHotRecord = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            eprintln!("[hot-update] active.json 解析失败，已回退内置版本：{err}");
            let _ = std::fs::remove_file(&active_path);
            return None;
        }
    };
    if record.shell_version != shell_version {
        eprintln!(
            "[hot-update] 检测到壳版本变更（{} -> {}），清理旧热更包并启用内置前端",
            record.shell_version, shell_version
        );
        let _ = std::fs::remove_file(&active_path);
        prune_bundles(root, None);
        return None;
    }
    // 同版本重打包时保留磁盘上的热更，避免旧资源覆盖内置前端。
    if let Some(floor) = embedded_hot_floor(shell_version) {
        if parse_version(&record.bundle_version).is_some_and(|v| v <= floor) {
            return None;
        }
    }
    if !record.confirmed && record.boot_attempts >= MAX_UNCONFIRMED_BOOTS {
        eprintln!(
            "[hot-update] 热更包 {} 连续 {} 次未确认健康启动，自动回退内置前端",
            record.bundle_version, record.boot_attempts
        );
        let _ = std::fs::remove_file(&active_path);
        return None;
    }
    let bundle_dir = bundle_dir_for(root, &record.bundle_version)?;
    let loaded = match load_bundle_from_dir(&record.bundle_version, &bundle_dir) {
        Ok(bundle) => bundle,
        Err(err) => {
            eprintln!("[hot-update] 热更目录不可用，回退内置前端：{err}");
            let _ = std::fs::remove_file(&active_path);
            return None;
        }
    };
    if !record.confirmed {
        record.boot_attempts = record.boot_attempts.saturating_add(1);
        let _ = write_active_record(&active_path, &record);
    }
    if let Ok(mut guard) = overlay.write() {
        *guard = Some(loaded);
    }
    eprintln!(
        "[hot-update] 已启用前端热更包 {}（壳 {}）",
        record.bundle_version, shell_version
    );
    Some(record.bundle_version)
}

/// 检查远端 `hot-manifest.json` 是否有适用于当前壳版本的更新前端包。
pub(crate) async fn check_hot_manifest(
    state: &HotUpdateState,
) -> Result<Option<HotManifest>, String> {
    let client = build_http_client(10_000)?;
    let mut last_error = String::new();
    let mut fetched_text: Option<String> = None;

    for url in HOT_MANIFEST_URLS {
        match client.get(*url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(text) => {
                    fetched_text = Some(text);
                    break;
                }
                Err(err) => last_error = format!("读取热更清单失败：{err}"),
            },
            Ok(resp) if resp.status().as_u16() == 404 => {
                // 尚未发布前端热更包时 404 视为“当前无热更新”，不当成报错打扰用户。
                return Ok(None);
            }
            Ok(resp) => {
                last_error = format!("拉取热更清单返回 HTTP {}", resp.status().as_u16());
            }
            Err(err) => {
                last_error = format!("拉取热更清单网络失败：{err}");
            }
        }
    }

    let Some(text) = fetched_text else {
        return Err(if last_error.is_empty() {
            "无法连接热更新服务".into()
        } else {
            last_error
        });
    };

    let manifest: HotManifest =
        serde_json::from_str(&text).map_err(|err| format!("热更清单格式无效：{err}"))?;
    if !is_manifest_applicable(
        &manifest,
        &state.shell_version,
        state.active_version().as_deref(),
    ) {
        return Ok(None);
    }
    Ok(Some(manifest))
}

/// 下载、校验（SHA-256 + Minisign Ed25519）、安全解包并切换热更包，最后重载主窗口。
pub(crate) async fn apply_hot_manifest(
    app: &tauri::AppHandle,
    state: &HotUpdateState,
    manifest: &HotManifest,
) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("开发模式下无法应用正式版热更包，请直接使用 Vite 热更新。".into());
    }
    let root = state
        .root_dir
        .as_ref()
        .ok_or_else(|| "无法定位本地应用数据目录".to_string())?;
    if !is_safe_version_segment(&manifest.bundle_version) {
        return Err("热更版本号包含非法字符".into());
    }
    if !(manifest.url.starts_with("https://") || manifest.url.starts_with("http://")) {
        return Err("热更包下载地址无效".into());
    }

    let archive_bytes = download_archive(&manifest.url).await?;
    verify_archive_integrity(
        &archive_bytes,
        &manifest.sha256,
        &manifest.signature,
        &state.pubkey,
    )?;

    let bundles_root = root.join(BUNDLES_DIR);
    std::fs::create_dir_all(&bundles_root).map_err(|err| format!("创建热更目录失败：{err}"))?;

    let target_dir = bundle_dir_for(root, &manifest.bundle_version)
        .ok_or_else(|| "无效的热更目标目录".to_string())?;
    let staging_dir = bundles_root.join(format!(
        ".staging-{}-{}",
        manifest.bundle_version,
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&staging_dir);
    std::fs::create_dir_all(&staging_dir).map_err(|err| format!("创建暂存目录失败：{err}"))?;

    if let Err(err) = extract_tar_gz_safely(&archive_bytes, &staging_dir) {
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let loaded = match load_bundle_from_dir(&manifest.bundle_version, &staging_dir) {
        Ok(_) => {
            if target_dir.exists() {
                let _ = std::fs::remove_dir_all(&target_dir);
            }
            std::fs::rename(&staging_dir, &target_dir)
                .map_err(|err| format!("落盘热更包失败：{err}"))?;
            load_bundle_from_dir(&manifest.bundle_version, &target_dir)?
        }
        Err(err) => {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Err(err);
        }
    };

    let record = ActiveHotRecord {
        bundle_version: manifest.bundle_version.clone(),
        shell_version: state.shell_version.clone(),
        sha256: manifest.sha256.to_ascii_lowercase(),
        confirmed: false,
        boot_attempts: 0,
    };
    write_active_record(&root.join(ACTIVE_FILE), &record)?;

    if let Ok(mut guard) = state.overlay.write() {
        *guard = Some(loaded);
    }

    reload_main_window(app)?;
    Ok(())
}

/// 前端挂载完成后调用，标记当前热更包启动健康并清理历史过期热更包。
#[tauri::command]
pub(crate) fn confirm_hot_update(state: State<'_, HotUpdateState>) -> Result<(), String> {
    let Some(root) = state.root_dir.as_ref() else {
        return Ok(());
    };
    let active_path = root.join(ACTIVE_FILE);
    let Ok(raw) = std::fs::read_to_string(&active_path) else {
        return Ok(());
    };
    let Ok(mut record) = serde_json::from_str::<ActiveHotRecord>(&raw) else {
        return Ok(());
    };
    if !record.confirmed || record.boot_attempts != 0 {
        record.confirmed = true;
        record.boot_attempts = 0;
        write_active_record(&active_path, &record)?;
    }
    prune_bundles(root, Some(&record.bundle_version));
    Ok(())
}

/// 手动一键回退到安装包内置前端并重载主窗口。
#[tauri::command]
pub(crate) fn rollback_hot_update(
    app: tauri::AppHandle,
    state: State<'_, HotUpdateState>,
) -> Result<(), String> {
    if let Some(root) = state.root_dir.as_ref() {
        let active_path = root.join(ACTIVE_FILE);
        if active_path.exists() {
            std::fs::remove_file(&active_path)
                .map_err(|err| format!("清理热更标记失败：{err}"))?;
        }
        prune_bundles(root, None);
    }
    state.clear_pending();
    if let Ok(mut guard) = state.overlay.write() {
        *guard = None;
    }
    reload_main_window(&app)?;
    Ok(())
}

fn reload_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .or_else(|| app.webview_windows().into_values().next())
        .ok_or_else(|| "找不到主窗口，无法重载界面".to_string())?;
    window
        .reload()
        .map_err(|err| format!("重载主窗口失败：{err}"))
}

fn build_http_client(timeout_ms: u64) -> Result<reqwest::Client, String> {
    system_proxy::apply_to_builder(reqwest::Client::builder())
        .user_agent("kongjie-hot-updater/1")
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|err| format!("初始化 HTTP 客户端失败：{err}"))
}

async fn download_archive(primary_url: &str) -> Result<Vec<u8>, String> {
    let client = build_http_client(60_000)?;
    let mut candidates = vec![primary_url.to_string()];
    if primary_url.starts_with("https://github.com/") {
        candidates.push(format!("{MIRROR_PREFIX}{primary_url}"));
    }
    let mut last_error = String::new();
    for url in candidates {
        match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Some(len) = resp.content_length() {
                    if len as usize > MAX_HOT_BUNDLE_BYTES {
                        return Err("热更包体积超过安全上限".into());
                    }
                }
                match resp.bytes().await {
                    Ok(bytes) => {
                        if bytes.len() > MAX_HOT_BUNDLE_BYTES {
                            return Err("热更包体积超过安全上限".into());
                        }
                        return Ok(bytes.to_vec());
                    }
                    Err(err) => last_error = format!("下载热更包中断：{err}"),
                }
            }
            Ok(resp) => last_error = format!("下载热更包返回 HTTP {}", resp.status().as_u16()),
            Err(err) => last_error = format!("下载热更包失败：{err}"),
        }
    }
    Err(if last_error.is_empty() {
        "下载热更包失败".into()
    } else {
        last_error
    })
}

fn decode_tauri_pubkey(pubkey_b64: &str) -> Result<PublicKey, String> {
    let trimmed = pubkey_b64.trim();
    if let Ok(pk) = PublicKey::from_base64(trimmed) {
        return Ok(pk);
    }
    let pk_bytes = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|err| format!("内置公钥 Base64 无效：{err}"))?;
    let pk_text =
        String::from_utf8(pk_bytes).map_err(|err| format!("内置公钥文本无效：{err}"))?;
    PublicKey::decode(&pk_text).map_err(|err| format!("内置公钥无效：{err}"))
}

pub(crate) fn verify_archive_integrity(
    archive: &[u8],
    expected_sha256: &str,
    signature_b64: &str,
    pubkey_b64: &str,
) -> Result<(), String> {
    let actual_sha = hex::encode(Sha256::digest(archive));
    if !actual_sha.eq_ignore_ascii_case(expected_sha256.trim()) {
        return Err("热更包 SHA-256 校验失败，已中止更新".into());
    }
    let pk = decode_tauri_pubkey(pubkey_b64)?;
    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(signature_b64.trim())
        .map_err(|err| format!("热更包签名 Base64 无效：{err}"))?;
    let sig_text =
        String::from_utf8(sig_bytes).map_err(|err| format!("热更包签名文本无效：{err}"))?;
    let sig = Signature::decode(&sig_text)
        .map_err(|err| format!("热更包 Minisign 签名格式无效：{err}"))?;
    pk.verify(archive, &sig, false)
        .map_err(|err| format!("热更包 Ed25519 签名验证未通过：{err}"))?;
    Ok(())
}

pub(crate) fn extract_tar_gz_safely(archive: &[u8], dest: &Path) -> Result<(), String> {
    let gz = GzDecoder::new(Cursor::new(archive));
    let mut tar_archive = tar::Archive::new(gz);
    let entries = tar_archive
        .entries()
        .map_err(|err| format!("解析热更归档失败：{err}"))?;
    let mut total_written: usize = 0;

    for entry in entries {
        let mut entry = entry.map_err(|err| format!("读取热更条目失败：{err}"))?;
        let entry_type = entry.header().entry_type();
        let raw_path = entry
            .path()
            .map_err(|err| format!("读取热更路径失败：{err}"))?
            .into_owned();
        let rel = sanitize_tar_path(&raw_path)?;
        let Some(rel) = rel else {
            continue;
        };
        let out_path = dest.join(rel);
        if entry_type.is_dir() {
            std::fs::create_dir_all(&out_path)
                .map_err(|err| format!("创建热更子目录失败：{err}"))?;
            continue;
        }
        if !entry_type.is_file() {
            return Err("热更包包含非普通文件条目（如符号链接），已拒绝解压".into());
        }
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| format!("创建热更父目录失败：{err}"))?;
        }
        let mut buf = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut buf)
            .map_err(|err| format!("解压热更文件失败：{err}"))?;
        total_written = total_written.saturating_add(buf.len());
        if total_written > MAX_HOT_BUNDLE_BYTES * 2 {
            return Err("热更包解压总大小超出安全上限".into());
        }
        std::fs::write(&out_path, &buf).map_err(|err| format!("写入热更文件失败：{err}"))?;
    }
    Ok(())
}

fn sanitize_tar_path(path: &Path) -> Result<Option<PathBuf>, String> {
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::Normal(part) => clean.push(part),
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("热更包包含非法路径：{}", path.display()));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        Ok(None)
    } else {
        Ok(Some(clean))
    }
}

fn sanitize_asset_key(key: &str) -> Option<PathBuf> {
    let trimmed = key.trim_start_matches('/');
    if trimmed.is_empty() || trimmed.contains('\\') {
        return None;
    }
    let mut clean = PathBuf::new();
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        clean.push(part);
    }
    Some(clean)
}

fn load_bundle_from_dir(version: &str, dir: &Path) -> Result<LoadedHotBundle, String> {
    let index_path = dir.join("index.html");
    if !index_path.is_file() {
        return Err("热更包缺少 index.html".into());
    }
    let html = std::fs::read_to_string(&index_path)
        .map_err(|err| format!("读取热更包 index.html 失败：{err}"))?;
    let mut csp_hashes = HashMap::new();
    let hashes: Vec<&'static str> = extract_inline_script_csp_hashes(&html)
        .into_iter()
        .map(|hash| -> &'static str { Box::leak(hash.into_boxed_str()) })
        .collect();
    if !hashes.is_empty() {
        csp_hashes.insert("index.html".to_string(), hashes);
    }
    Ok(LoadedHotBundle {
        version: version.to_string(),
        dir: dir.to_path_buf(),
        csp_hashes,
    })
}

/// 为热加载的 HTML 计算所有内联 `<script>` 块的 CSP SHA-256 哈希，保证主题防闪白内联脚本不被 CSP 拦截。
pub(crate) fn extract_inline_script_csp_hashes(html: &str) -> Vec<String> {
    let mut hashes = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel_start) = lower[cursor..].find("<script") {
        let tag_start = cursor + rel_start;
        let Some(rel_open_end) = lower[tag_start..].find('>') else {
            break;
        };
        let open_end = tag_start + rel_open_end;
        let open_tag = &lower[tag_start..=open_end];
        let content_start = open_end + 1;
        let Some(rel_close) = lower[content_start..].find("</script>") else {
            break;
        };
        let content_end = content_start + rel_close;
        if !open_tag.contains("src=") {
            let body = &html[content_start..content_end];
            if !body.is_empty() {
                let digest = Sha256::digest(body.as_bytes());
                let encoded = base64::engine::general_purpose::STANDARD.encode(digest);
                hashes.push(format!("'sha256-{encoded}'"));
            }
        }
        cursor = content_end + "</script>".len();
    }
    hashes
}

fn bundle_dir_for(root: &Path, version: &str) -> Option<PathBuf> {
    if !is_safe_version_segment(version) {
        return None;
    }
    Some(root.join(BUNDLES_DIR).join(version))
}

fn is_safe_version_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+' | b'_'))
        && !value.contains("..")
}

fn write_active_record(path: &Path, record: &ActiveHotRecord) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| format!("创建热更目录失败：{err}"))?;
    }
    let text = serde_json::to_string_pretty(record)
        .map_err(|err| format!("序列化热更状态失败：{err}"))?;
    std::fs::write(path, text).map_err(|err| format!("写入热更状态失败：{err}"))
}

fn prune_bundles(root: &Path, keep_version: Option<&str>) {
    let bundles_root = root.join(BUNDLES_DIR);
    let Ok(entries) = std::fs::read_dir(&bundles_root) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if keep_version.is_some_and(|keep| keep == name_str.as_ref()) {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            let _ = std::fs::remove_dir_all(path);
        } else {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct ParsedVersion {
    major: u64,
    minor: u64,
    patch: u64,
    hot: u64,
}

fn parse_version(raw: &str) -> Option<ParsedVersion> {
    let trimmed = raw.trim().trim_start_matches('v');
    let (core, hot_part) = if let Some((left, right)) = trimmed.split_once("+hot.") {
        (left, Some(right))
    } else if let Some((left, right)) = trimmed.split_once("-hot.") {
        (left, Some(right))
    } else {
        (trimmed, None)
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let hot = match hot_part {
        Some(h) => h.parse().ok()?,
        None => 0,
    };
    Some(ParsedVersion {
        major,
        minor,
        patch,
        hot,
    })
}

fn embedded_hot_floor(shell_version: &str) -> Option<ParsedVersion> {
    let version = option_env!("KONGJIE_EMBEDDED_HOT")?;
    let (base, _) = version.split_once("+hot.")?;
    if base != shell_version {
        return None;
    }
    parse_version(version)
}

pub(crate) fn is_manifest_applicable(
    manifest: &HotManifest,
    shell_version: &str,
    active_hot_version: Option<&str>,
) -> bool {
    let Some(shell) = parse_version(shell_version) else {
        return false;
    };
    let Some(min_shell) = parse_version(&manifest.min_shell_version) else {
        return false;
    };
    if (shell.major, shell.minor, shell.patch) < (min_shell.major, min_shell.minor, min_shell.patch)
    {
        return false;
    }
    let Some(target) = parse_version(&manifest.bundle_version) else {
        return false;
    };
    let current = active_hot_version
        .and_then(parse_version)
        .unwrap_or(shell);
    target > current.max(embedded_hot_floor(shell_version).unwrap_or(shell))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;

    fn sample_manifest(bundle_version: &str, min_shell_version: &str) -> HotManifest {
        HotManifest {
            schema_version: 1,
            bundle_version: bundle_version.into(),
            shell_version: min_shell_version.into(),
            min_shell_version: min_shell_version.into(),
            pub_date: None,
            notes: Some("test".into()),
            url: "https://github.com/GI1346/kongjie/releases/latest/download/test.tar.gz".into(),
            sha256: "00".into(),
            signature: "00".into(),
            size: Some(123),
        }
    }

    #[test]
    fn same_shell_respects_embedded_hot_floor() {
        let Some(version) = option_env!("KONGJIE_EMBEDDED_HOT") else { return };
        let shell = version.split_once("+hot.").unwrap().0;
        assert!(!is_manifest_applicable(&sample_manifest(version, shell), shell, None));
        let next = format!("{}+hot.{}", shell, parse_version(version).unwrap().hot + 1);
        assert!(is_manifest_applicable(&sample_manifest(&next, shell), shell, None));
    }

    #[test]
    fn compares_semver_and_hot_revisions() {
        assert!(is_manifest_applicable(
            &sample_manifest("0.1.0+hot.1", "0.1.0"),
            "0.1.0",
            None
        ));
        assert!(!is_manifest_applicable(
            &sample_manifest("0.1.0+hot.1", "0.1.0"),
            "0.1.0",
            Some("0.1.0+hot.1")
        ));
        assert!(is_manifest_applicable(
            &sample_manifest("0.1.0+hot.2", "0.1.0"),
            "0.1.0",
            Some("0.1.0+hot.1")
        ));
        assert!(!is_manifest_applicable(
            &sample_manifest("0.2.0+hot.1", "0.2.0"),
            "0.1.0",
            None
        ));
    }

    #[test]
    fn extracts_inline_script_csp_hashes_and_skips_external_scripts() {
        let html = r#"<!doctype html><html><head><script>console.log(1)</script></head><body><script type="module" src="/assets/index.js"></script></body></html>"#;
        let hashes = extract_inline_script_csp_hashes(html);
        assert_eq!(hashes.len(), 1);
        assert!(hashes[0].starts_with("'sha256-"));
        assert!(hashes[0].ends_with('\''));
    }

    #[test]
    fn extracts_valid_tar_gz_and_rejects_path_traversal() {
        let mut buf = Vec::new();
        {
            let gz = GzEncoder::new(&mut buf, Compression::default());
            let mut builder = tar::Builder::new(gz);
            let mut header = tar::Header::new_gnu();
            let content = b"<html>ok</html>";
            header.set_size(content.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, "index.html", &content[..])
                .unwrap();
            builder.finish().unwrap();
        }
        let temp = std::env::temp_dir().join(format!("kongjie-hot-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&temp).unwrap();
        extract_tar_gz_safely(&buf, &temp).unwrap();
        assert_eq!(
            std::fs::read_to_string(temp.join("index.html")).unwrap(),
            "<html>ok</html>"
        );
        let _ = std::fs::remove_dir_all(&temp);

        assert!(sanitize_tar_path(Path::new("../escape.txt")).is_err());
        assert!(sanitize_tar_path(Path::new("/abs.txt")).is_err());
        assert_eq!(
            sanitize_tar_path(Path::new("./assets/app.js")).unwrap(),
            Some(PathBuf::from("assets/app.js"))
        );
    }

    #[test]
    fn bootstrap_activates_then_rolls_back_after_two_unconfirmed_boots() {
        let temp = std::env::temp_dir().join(format!("kongjie-hot-boot-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        let bundle_dir = temp.join(BUNDLES_DIR).join("0.1.0+hot.1");
        std::fs::create_dir_all(&bundle_dir).unwrap();
        std::fs::write(bundle_dir.join("index.html"), "<html>hot</html>").unwrap();
        write_active_record(
            &temp.join(ACTIVE_FILE),
            &ActiveHotRecord {
                bundle_version: "0.1.0+hot.1".into(),
                shell_version: "0.1.0".into(),
                sha256: "abc".into(),
                confirmed: false,
                boot_attempts: 0,
            },
        )
        .unwrap();

        let overlay: OverlayHandle = Arc::new(RwLock::new(None));
        assert_eq!(
            bootstrap_hot_bundle_inner(&temp, "0.1.0", &overlay).as_deref(),
            Some("0.1.0+hot.1")
        );
        assert_eq!(
            bootstrap_hot_bundle_inner(&temp, "0.1.0", &overlay).as_deref(),
            Some("0.1.0+hot.1")
        );
        // 第 3 次启动前已连续 2 次未确认 → 自动回退内置版本并删掉 active.json
        let overlay_after: OverlayHandle = Arc::new(RwLock::new(None));
        assert_eq!(bootstrap_hot_bundle_inner(&temp, "0.1.0", &overlay_after), None);
        assert!(!temp.join(ACTIVE_FILE).exists());
        assert!(overlay_after.read().unwrap().is_none());
        let _ = std::fs::remove_dir_all(&temp);
    }

    #[test]
    fn bootstrap_discards_stale_hot_bundle_when_shell_upgrades() {
        let temp = std::env::temp_dir().join(format!("kongjie-hot-shell-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        let bundle_dir = temp.join(BUNDLES_DIR).join("0.1.0+hot.1");
        std::fs::create_dir_all(&bundle_dir).unwrap();
        std::fs::write(bundle_dir.join("index.html"), "<html>hot</html>").unwrap();
        write_active_record(
            &temp.join(ACTIVE_FILE),
            &ActiveHotRecord {
                bundle_version: "0.1.0+hot.1".into(),
                shell_version: "0.1.0".into(),
                sha256: "abc".into(),
                confirmed: true,
                boot_attempts: 0,
            },
        )
        .unwrap();

        let overlay: OverlayHandle = Arc::new(RwLock::new(None));
        assert_eq!(bootstrap_hot_bundle_inner(&temp, "0.2.0", &overlay), None);
        assert!(!temp.join(ACTIVE_FILE).exists());
        assert!(!bundle_dir.exists());
        let _ = std::fs::remove_dir_all(&temp);
    }

    #[test]
    fn decodes_real_tauri_conf_updater_pubkey() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let pubkey = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
        assert!(decode_tauri_pubkey(pubkey).is_ok());
    }
}
