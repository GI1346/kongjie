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
    pub prompt_prefilled: bool,
    pub was_running: bool,
    pub detail: String,
}

pub fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for &byte in input.as_bytes() {
        let unreserved = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if unreserved {
            out.push(byte as char);
        } else {
            out.push('%');
            const HEX: &[u8; 16] = b"0123456789ABCDEF";
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0F) as usize] as char);
        }
    }
    out
}

pub fn build_launch_uri(
    client_id: &str,
    prompt: Option<&str>,
    prefer_trae_cn: bool,
) -> Option<(String, bool)> {
    let clean_prompt = prompt.map(str::trim).filter(|s| !s.is_empty());
    match client_id {
        "doubao-work" => match clean_prompt {
            Some(text) => Some((
                format!(
                    "doubaowork://flow/chat/chat_page?open_new_conversation=1&input_text={}",
                    percent_encode_query(text)
                ),
                true,
            )),
            None => Some(("doubaowork://flow/chat/chat_page".to_string(), false)),
        },
        "antigravity" => match clean_prompt {
            Some(text) => Some((
                format!("antigravity://open?prompt={}", percent_encode_query(text)),
                true,
            )),
            None => Some(("antigravity://".to_string(), false)),
        },
        "claude-code" => match clean_prompt {
            Some(text) => Some((
                format!("claude://code/new?q={}", percent_encode_query(text)),
                true,
            )),
            None => Some(("claude://code/new".to_string(), false)),
        },
        "codex" => match clean_prompt {
            Some(text) => Some((
                format!("codex://threads/new?prompt={}", percent_encode_query(text)),
                true,
            )),
            None => Some(("codex://threads/new".to_string(), false)),
        },
        "workbuddy" => Some(("workbuddy://".to_string(), false)),
        "cursor" => Some(("cursor://".to_string(), false)),
        "trae" => Some((
            if prefer_trae_cn {
                "trae-cn://".to_string()
            } else {
                "trae://".to_string()
            },
            false,
        )),
        _ => None,
    }
}

pub(crate) fn process_names_for_client(client_id: &str) -> &'static [&'static str] {
    match client_id {
        "workbuddy" => &["workbuddy.exe", "workbuddy-app.exe"],
        "antigravity" => &["antigravity.exe"],
        "codex" => &["codex.exe"],
        "claude-code" => &["claude.exe"],
        "doubao-work" => &["doubaowork.exe"],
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
        "doubao-work" => &["doubaowork"],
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
        "doubao-work" => vec![local
            .join("Programs")
            .join("DoubaoWork")
            .join("DoubaoWork.exe")],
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
pub fn connect_mcp_client(
    app: tauri::AppHandle,
    client_id: String,
    allow_write: bool,
    wake_only: Option<bool>,
    prompt: String,
) -> Result<McpLaunchResult, String> {
    if uri_schemes_for_client(&client_id).is_empty() {
        return Err("该客户端需要手动启动".into());
    }
    if !valid_intro(&prompt, allow_write) {
        return Err("画布开场指令与当前权限不匹配，请重试".into());
    }
    crate::canvas_gateway::canvas_gateway_info(app.clone())?;
    let home = crate::mcp_clients::user_home_dir()?;
    let local = local_appdata_dir(&home);
    if !uri_schemes_for_client(&client_id).iter().any(|s| uri_scheme_registered(s))
        && find_msix_apps_folder_target(&client_id, &local).is_none()
        && find_fallback_exe(&client_id, &home).is_none()
    {
        return Err("未找到客户端，请安装桌面版或选择仅写入配置".into());
    }
    if client_id != "doubao-work" && !wake_only.unwrap_or(false) {
        crate::mcp_clients::install_mcp_client(app.clone(), client_id.clone())?;
    }
    let result = launch_external_client(&client_id, Some(&prompt), &home)?;
    // Protocol clients receive the draft once. Never refill after the user sends or clears it.
    let fallback = (!result.prompt_prefilled).then_some(prompt);
    crate::canvas_mcp_split::arrange_split_screen_async(&app, &client_id, fallback);
    Ok(result)
}

fn valid_intro(text: &str, allow_write: bool) -> bool {
    let mut lines = text.lines();
    let mode = if allow_write { "当前已开启「全能力操控」" } else { "当前处于「只读观察」" };
    !text.contains('\0') && text.len() <= 8192
        && lines.next().is_some_and(|s| s.starts_with("请通过已连接的空界 Canvas MCP"))
        && lines.next().is_some_and(|s| s.starts_with(mode))
        && lines.next().is_some_and(|s| s.starts_with("请先调用 pingGateway 与 readGraph"))
        && lines.next().is_none()
}

fn launch_external_client(
    client_id: &str,
    prompt: Option<&str>,
    home: &Path,
) -> Result<McpLaunchResult, String> {
    let was_running = crate::canvas_mcp_split::already_open(client_id);
    let local = local_appdata_dir(home);

    let prefer_trae_cn =
        client_id == "trae" && !uri_scheme_registered("trae") && uri_scheme_registered("trae-cn");
    let scheme_registered = uri_schemes_for_client(client_id)
        .iter()
        .any(|scheme| uri_scheme_registered(scheme));

    if scheme_registered {
        if let Some((uri, prompt_prefilled)) = build_launch_uri(client_id, prompt, prefer_trae_cn) {
            shell_open(&uri)?;
            return Ok(McpLaunchResult {
                ok: true,
                client_id: client_id.to_string(),
                launched: true,
                method: "deeplink".to_string(),
                prompt_prefilled,
                was_running,
                detail: if prompt_prefilled {
                    "已请求客户端预填画布开场指令".to_string()
                } else {
                    "已唤醒外部客户端窗口".to_string()
                },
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
            prompt_prefilled: false,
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
            prompt_prefilled: false,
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
    fn percent_encodes_utf8_and_reserved_chars() {
        assert_eq!(percent_encode_query("abc-1_2.3~"), "abc-1_2.3~");
        assert_eq!(percent_encode_query("a b&c=d"), "a%20b%26c%3Dd");
        assert_eq!(percent_encode_query("轻画"), "%E8%BD%BB%E7%94%BB");
    }

    #[test]
    fn checks_intro_mode_and_encodes_three_lines() {
        let prompt = "请通过已连接的空界 Canvas MCP 项目「夏日 & 海」\n当前已开启「全能力操控」\n请先调用 pingGateway 与 readGraph。";
        assert!(valid_intro(prompt, true));
        assert!(!valid_intro(prompt, false));
        assert!(valid_intro(&prompt.replace("当前已开启「全能力操控」", "当前处于「只读观察」"), false));
        for id in ["codex", "claude-code", "doubao-work", "antigravity"] {
            let (link, sent) = build_launch_uri(id, Some(prompt), false).unwrap();
            assert!(sent && link.contains("%26") && link.matches("%0A").count() == 2);
        }
        for id in ["workbuddy", "cursor", "trae"] {
            assert!(!build_launch_uri(id, Some(prompt), false).unwrap().1);
        }
    }

    #[test]
    fn builds_official_deeplinks_with_prompt_prefill_for_four_clients() {
        let prompt = Some("请连接轻画画布");
        let (db_uri, db_pre) = build_launch_uri("doubao-work", prompt, false).unwrap();
        assert!(db_pre);
        assert!(db_uri.starts_with("doubaowork://flow/chat/chat_page?open_new_conversation=1&input_text="));
        assert!(db_uri.contains("%E8%BD%BB%E7%94%BB"));

        let (ag_uri, ag_pre) = build_launch_uri("antigravity", prompt, false).unwrap();
        assert!(ag_pre);
        assert!(ag_uri.starts_with("antigravity://open?prompt="));

        let (cc_uri, cc_pre) = build_launch_uri("claude-code", prompt, false).unwrap();
        assert!(cc_pre);
        assert!(cc_uri.starts_with("claude://code/new?q="));

        let (cx_uri, cx_pre) = build_launch_uri("codex", prompt, false).unwrap();
        assert!(cx_pre);
        assert!(cx_uri.starts_with("codex://threads/new?prompt="));

        let (wb_uri, wb_pre) = build_launch_uri("workbuddy", prompt, false).unwrap();
        assert!(!wb_pre);
        assert_eq!(wb_uri, "workbuddy://");
    }

    #[test]
    fn doubao_work_without_prompt_targets_chat_page_not_browser() {
        let (uri_none, pre_none) = build_launch_uri("doubao-work", None, false).unwrap();
        assert!(!pre_none);
        assert_eq!(uri_none, "doubaowork://flow/chat/chat_page");

        let (uri_blank, pre_blank) = build_launch_uri("doubao-work", Some("   "), false).unwrap();
        assert!(!pre_blank);
        assert_eq!(uri_blank, "doubaowork://flow/chat/chat_page");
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
