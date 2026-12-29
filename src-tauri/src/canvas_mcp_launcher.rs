use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpLaunchResult {
    pub ok: bool,
    pub client_id: String,
    pub launched: bool,
    pub method: String,
    pub was_running: bool,
    pub detail: String,
}

// Use ordinary launch routes unless a client explicitly supports unsent drafts.
fn valid_prompt(text: &str) -> bool {
    text.starts_with("请通过已连接的空界 Canvas MCP") && text.len() <= 8192
        && text.lines().count() == 3 && !text.contains('\0')
}

fn cursor_draft(text: &str) -> Option<String> {
    if !valid_prompt(text) {return None;}
    let mut link = "cursor://anysphere.cursor-deeplink/prompt?text=".to_owned();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            link.push(byte as char);
        } else {
            use std::fmt::Write;
            write!(link,"%{byte:02X}").ok()?;
        }
    }
    (link.len() < 8000).then_some(link)
}

#[tauri::command]
pub async fn prefill_mcp_chat(client_id: String, prompt: String, retry: bool, verify_only: bool, new_chat: bool) -> &'static str {
    if process_names_for_client(&client_id).is_empty() || !valid_prompt(&prompt) { return "failed"; }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            crate::canvas_mcp_prefill::fill(&client_id, &prompt, retry, verify_only, new_chat)
        }).await.unwrap_or("failed")
    }
    #[cfg(not(windows))]
    { let _ = (retry, verify_only, new_chat); "failed" }
}

fn build_launch_uri(client_id: &str, prefer_trae_cn: bool) -> Option<&'static str> {
    Some(match client_id {
        "claude-code" => "claude://code/new",
        "codex" => "codex://threads/new",
        "workbuddy" => "workbuddy://",
        "cursor" => "cursor://",
        "trae" if prefer_trae_cn => "trae-cn://",
        "trae" => "trae://",
        _ => return None,
    })
}

pub(crate) fn process_names_for_client(client_id: &str) -> &'static [&'static str] {
    match client_id {
        "workbuddy" => &["workbuddy.exe", "workbuddy-app.exe"],
        "antigravity" => &["antigravity.exe"],
        "codex" => &["codex.exe"],
        "claude-code" => &["claude.exe"],
        "cursor" => &["cursor.exe"],
        "trae" => &["trae.exe", "trae cn.exe"],
        _ => &[],
    }
}

fn uri_schemes_for_client(client_id: &str) -> &'static [&'static str] {
    match client_id {
        "workbuddy" => &["workbuddy"],
        "antigravity" => &["antigravity"],
        "codex" => &["codex"],
        "claude-code" => &["claude"],
        "cursor" => &["cursor"],
        "trae" => &["trae", "trae-cn"],
        _ => &[],
    }
}

fn local_appdata_dir(home: &Path) -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData").join("Local"))
}

fn find_msix_apps_folder_target(client_id: &str, local_appdata: &Path) -> Option<String> {
    let (prefix, app_id) = match client_id {
        "codex" => ("OpenAI.Codex_", "App"),
        "claude-code" => ("Claude_", "Claude"),
        _ => return None,
    };
    let packages_dir = local_appdata.join("Packages");
    let entries = std::fs::read_dir(packages_dir).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(prefix) && !name.contains("PrimaryRuntime") {
            return Some(format!("shell:AppsFolder\\{name}!{app_id}"));
        }
    }
    None
}

fn find_fallback_exe(client_id: &str, home: &Path) -> Option<PathBuf> {
    let local = local_appdata_dir(home);
    let candidates: Vec<PathBuf> = match client_id {
        "antigravity" => vec![local
            .join("Programs")
            .join("antigravity")
            .join("Antigravity.exe")],
        "cursor" => vec![local.join("Programs").join("cursor").join("Cursor.exe")],
        "workbuddy" => vec![local
            .join("Programs")
            .join("WorkBuddy")
            .join("WorkBuddy.exe")],
        "trae" => vec![
            local.join("Programs").join("Trae").join("Trae.exe"),
            local.join("Programs").join("Trae CN").join("Trae CN.exe"),
        ],
        _ => vec![],
    };
    candidates.into_iter().find(|p| p.exists())
}

// 只允许已知桌面客户端。配置写入和启动始终共用本机空界网关。
#[tauri::command]
pub async fn connect_mcp_client(
    app: tauri::AppHandle,
    client_id: String,
    wake_only: Option<bool>,
    cursor_prompt: Option<String>,
) -> Result<McpLaunchResult, String> {
    if uri_schemes_for_client(&client_id).is_empty() {
        return Err("该客户端需要手动启动".into());
    }
    // Keep simultaneous requests out of the config writer and launcher.
    static LAST: std::sync::Mutex<Option<(String, std::time::Instant)>> = std::sync::Mutex::new(None);
    let mut last = LAST.try_lock().map_err(|_| "客户端正在启动，请稍候")?;
    if !wake_only.unwrap_or(false) && last.as_ref().is_some_and(|(id,t)| id == &client_id && t.elapsed().as_millis() < 900) {
        return Err("客户端正在启动，请稍候".into());
    }
    let result = connect_once(app, client_id.clone(), wake_only, cursor_prompt)?;
    *last = Some((client_id, std::time::Instant::now()));
    Ok(result)
}

fn connect_once(app: tauri::AppHandle, client_id: String, wake_only: Option<bool>, cursor_prompt: Option<String>)
    -> Result<McpLaunchResult, String> {
    crate::canvas_gateway::canvas_gateway_info(app.clone())?;
    let home = crate::mcp_clients::user_home_dir()?;
    let local = local_appdata_dir(&home);
    if client_id != "antigravity" && !uri_schemes_for_client(&client_id).iter().any(|s| uri_scheme_registered(s))
        && find_msix_apps_folder_target(&client_id, &local).is_none()
        && find_fallback_exe(&client_id, &home).is_none()
    {
        return Err("未找到客户端，请安装桌面版或选择仅写入配置".into());
    }
    #[cfg(windows)]
    if client_id == "antigravity" {
        return connect_antigravity(&home, || {
            if !wake_only.unwrap_or(false) {
                crate::mcp_clients::install_mcp_client(app, client_id.clone())?;
            }
            Ok(())
        });
    }
    if !wake_only.unwrap_or(false) {
        crate::mcp_clients::install_mcp_client(app, client_id.clone())?;
    }
    let draft = cursor_prompt.filter(|_| client_id == "cursor" && !wake_only.unwrap_or(false));
    launch_external_client(&client_id, &home, draft.as_deref())
}

#[cfg(windows)]
fn connect_antigravity(home: &Path, configure: impl FnOnce() -> Result<(), String>) -> Result<McpLaunchResult, String> {
    use crate::canvas_mcp_window::{activate, top_window};
    use std::time::{Duration, Instant};
    static STARTED: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
    let mut last = STARTED.lock().map_err(|_| "无法检查反重力启动状态")?;
    let id = "antigravity";
    let current = top_window(id);
    if current.is_none() && last.is_some_and(|t| t.elapsed() < Duration::from_secs(12)) {
        return Err("反重力正在启动，请稍候".into());
    }
    let exe = find_fallback_exe(id, home);
    if current.is_none() && exe.is_none() {
        return Err("未找到反重力程序，请先手动打开反重力再连接".into());
    }
    configure()?;
    let reused = if let Some(hwnd) = top_window(id) {
        activate(hwnd);
        *last = None;
        true
    } else {
        let path = exe.ok_or("反重力窗口已关闭，请重新连接")?;
        shell_open(&path.to_string_lossy())?;
        *last = Some(Instant::now());
        false
    };
    Ok(McpLaunchResult {
        ok: true, client_id: id.into(), launched: true, was_running: reused,
        method: if reused { "existing" } else { "exe" }.into(),
        detail: if reused { "已唤醒反重力窗口" } else { "已启动反重力" }.into(),
    })
}

fn launch_external_client(client_id: &str, home: &Path, draft: Option<&str>) -> Result<McpLaunchResult, String> {
    #[cfg(windows)]
    let was_running = crate::canvas_mcp_window::top_window(client_id).is_some();
    #[cfg(not(windows))]
    let was_running = false;
    let local = local_appdata_dir(home);

    let prefer_trae_cn =
        client_id == "trae" && !uri_scheme_registered("trae") && uri_scheme_registered("trae-cn");
    let scheme_registered = uri_schemes_for_client(client_id)
        .iter()
        .any(|scheme| uri_scheme_registered(scheme));

    if scheme_registered {
        if let Some(uri) = build_launch_uri(client_id, prefer_trae_cn) {
            let link = draft.and_then(cursor_draft);
            shell_open(link.as_deref().unwrap_or(uri))?;
            return Ok(McpLaunchResult {
                ok: true,
                client_id: client_id.to_string(),
                launched: true,
                method: if link.is_some() { "draft" } else { "deeplink" }.into(),
                was_running,
                detail: "已唤醒外部客户端窗口".to_string(),
            });
        }
    }

    if let Some(msix_target) = find_msix_apps_folder_target(client_id, &local) {
        shell_open(&msix_target)?;
        return Ok(McpLaunchResult {
            ok: true,
            client_id: client_id.to_string(),
            launched: true,
            method: "msix".to_string(),
            was_running,
            detail: "已通过桌面应用入口唤醒客户端窗口".to_string(),
        });
    }

    if let Some(exe) = find_fallback_exe(client_id, home) {
        shell_open(&exe.display().to_string())?;
        return Ok(McpLaunchResult {
            ok: true,
            client_id: client_id.to_string(),
            launched: true,
            method: "exe".to_string(),
            was_running,
            detail: "已启动外部客户端程序".to_string(),
        });
    }

    Err(format!(
        "本机尚未检测到「{client_id}」客户端，请确认已安装桌面版后再试"
    ))
}

#[cfg(windows)]
fn encode_wide(value: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
pub fn uri_scheme_registered(scheme: &str) -> bool {
    use std::ffi::c_void;
    const HKEY_CLASSES_ROOT: *mut c_void = 0x8000_0000usize as *mut c_void;
    const KEY_READ: u32 = 0x0002_0019;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            hkey: *mut c_void,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut *mut c_void,
        ) -> i32;
        fn RegCloseKey(hkey: *mut c_void) -> i32;
    }

    let sub_key = encode_wide(scheme);
    let mut handle: *mut c_void = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CLASSES_ROOT,
            sub_key.as_ptr(),
            0,
            KEY_READ,
            &mut handle,
        )
    };
    if status == 0 && !handle.is_null() {
        unsafe {
            RegCloseKey(handle);
        }
        true
    } else {
        false
    }
}

#[cfg(not(windows))]
pub fn uri_scheme_registered(_scheme: &str) -> bool {
    false
}

#[cfg(windows)]
pub fn running_processes() -> HashMap<u32, String> {
    use std::ffi::c_void;
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const INVALID_HANDLE_VALUE: isize = -1;

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    let mut names = HashMap::new();
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot.is_null() || (snapshot as isize) == INVALID_HANDLE_VALUE {
        return names;
    }

    let mut entry = ProcessEntry32W {
        dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
        cnt_usage: 0,
        th32_process_id: 0,
        th32_default_heap_id: 0,
        th32_module_id: 0,
        cnt_threads: 0,
        th32_parent_process_id: 0,
        pc_pri_class_base: 0,
        dw_flags: 0,
        sz_exe_file: [0u16; 260],
    };

    let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) };
    while ok != 0 {
        let len = entry
            .sz_exe_file
            .iter()
            .position(|&ch| ch == 0)
            .unwrap_or(entry.sz_exe_file.len());
        let name = String::from_utf16_lossy(&entry.sz_exe_file[..len]).to_ascii_lowercase();
        if !name.is_empty() {
            names.insert(entry.th32_process_id, name);
        }
        ok = unsafe { Process32NextW(snapshot, &mut entry) };
    }

    unsafe {
        CloseHandle(snapshot);
    }
    names
}

#[cfg(not(windows))]
pub fn running_processes() -> HashMap<u32, String> {
    HashMap::new()
}

#[cfg(windows)]
fn shell_open(target: &str) -> Result<(), String> {
    use std::ffi::c_void;
    const SW_SHOWNORMAL: i32 = 1;

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    let op = encode_wide("open");
    let file = encode_wide(target);
    let code = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if code > 32 {
        Ok(())
    } else {
        Err(format!("唤醒目标失败（ShellExecute 错误码 {code}）"))
    }
}

#[cfg(not(windows))]
fn shell_open(target: &str) -> Result<(), String> {
    let status = if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(target).status()
    } else {
        std::process::Command::new("xdg-open").arg(target).status()
    }
    .map_err(|err| format!("启动外部客户端失败：{err}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("唤醒目标返回非零退出码：{status}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursor_encodes_only_valid_unsent_drafts() {
        assert_eq!(cursor_draft("other"), None);
        let url = cursor_draft("请通过已连接的空界 Canvas MCP\nA & B\n#C").unwrap();
        assert!(url.starts_with("cursor://anysphere.cursor-deeplink/prompt?text="));
        assert!(url.ends_with("%0AA%20%26%20B%0A%23C"));
    }

    #[test]
    fn launches_only_known_clients_without_conversation_parameters() {
        for (id, uri) in [
            ("claude-code", "claude://code/new"),
            ("codex", "codex://threads/new"),
            ("workbuddy", "workbuddy://"),
            ("cursor", "cursor://"),
            ("trae", "trae://"),
        ] {
            assert_eq!(build_launch_uri(id, false), Some(uri));
        }
        assert_eq!(build_launch_uri("antigravity", false), None);
        assert_eq!(build_launch_uri("trae", true), Some("trae-cn://"));
        assert!(uri_schemes_for_client("doubao-work").is_empty());
        assert_eq!(build_launch_uri("doubao-work", false), None);
        assert_eq!(build_launch_uri("unknown", false), None);
    }

    #[cfg(windows)]
    #[test]
    fn detects_current_process_via_toolhelp_snapshot() {
        let procs = running_processes();
        let current = std::env::current_exe()
            .ok()
            .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()))
            .unwrap_or_default();
        assert!(!procs.is_empty());
        assert!(
            procs.get(&std::process::id()) == Some(&current),
            "expected current test exe {current} in running snapshot"
        );
    }
}
