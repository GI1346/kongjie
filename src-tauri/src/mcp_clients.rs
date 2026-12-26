use serde::Serialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const SERVER_KEY: &str = "kongjie-canvas";
const DSH_PLUGIN_ID: &str = "mcp-kongjie-canvas";
const DSH_SERVER_NAME: &str = "kongjie_canvas";

/// 剥离 Windows 扩展长度路径前缀：
/// - `\\?\UNC\server\share\...` → `\\server\share\...`
/// - `\\?\D:\...` → `D:\...`
/// - 普通路径原样返回
pub fn strip_win_verbatim_prefix(path: &str) -> String {
    if path.len() >= 8 && path[..8].eq_ignore_ascii_case(r"\\?\UNC\") {
        return format!(r"\\{}", &path[8..]);
    }
    if let Some(stripped) = path.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }
    path.to_string()
}

#[derive(Clone, Copy)]
struct ClientSpec {
    id: &'static str,
    name: &'static str,
    format: &'static str,
}

const BUILTIN_CLIENTS: &[ClientSpec] = &[
    ClientSpec {
        id: "antigravity",
        name: "Antigravity",
        format: "json",
    },
    ClientSpec {
        id: "deepseek-harness",
        name: "DeepSeek Harness",
        format: "yaml",
    },
    ClientSpec {
        id: "codex",
        name: "Codex",
        format: "toml",
    },
    ClientSpec {
        id: "claude-code",
        name: "Claude Code",
        format: "json",
    },
    ClientSpec {
        id: "cursor",
        name: "Cursor",
        format: "json",
    },
    ClientSpec {
        id: "trae",
        name: "TRAE",
        format: "json",
    },
    ClientSpec {
        id: "workbuddy",
        name: "WorkBuddy",
        format: "json",
    },
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClientStatus {
    pub id: String,
    pub name: String,
    pub format: String,
    pub config_path: String,
    pub installed: bool,
    pub file_exists: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpInstallResult {
    pub id: String,
    pub config_path: String,
    pub backup_path: Option<String>,
    pub script_path: String,
    pub updated: bool,
}

pub(crate) fn user_home_dir() -> Result<PathBuf, String> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "无法读取用户主目录（USERPROFILE/HOME）".to_string())
}

fn resolve_client_path(client_id: &str, home: &Path, dsh_home: Option<&str>) -> Result<PathBuf, String> {
    match client_id {
        "antigravity" => Ok(home.join(".gemini").join("config").join("mcp_config.json")),
        "deepseek-harness" => {
            let root = dsh_home
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".dsh"));
            Ok(root.join("profiles").join("web").join("cordis.patch.yml"))
        }
        "codex" => Ok(home.join(".codex").join("config.toml")),
        "claude-code" => Ok(home.join(".claude.json")),
        "cursor" => Ok(home.join(".cursor").join("mcp.json")),
        "trae" => Ok(home.join(".trae").join("mcp.json")),
        "workbuddy" => Ok(home.join(".workbuddy").join("mcp.json")),
        _ => Err(format!("不支持的 MCP 客户端：{client_id}")),
    }
}

fn is_installed_in_content(format: &str, content: &str) -> bool {
    match format {
        "json" => serde_json::from_str::<Value>(content)
            .ok()
            .and_then(|val| val.get("mcpServers")?.get(SERVER_KEY).cloned())
            .is_some(),
        "toml" => content.lines().any(|line| {
            let trimmed = line.trim();
            trimmed == format!("[mcp_servers.{SERVER_KEY}]")
                || trimmed == format!("[mcp_servers.\"{SERVER_KEY}\"]")
        }),
        "yaml" => content.lines().any(|line| {
            let trimmed = line.trim();
            trimmed == format!("id: {DSH_PLUGIN_ID}")
                || trimmed == format!("id: \"{DSH_PLUGIN_ID}\"")
                || trimmed == format!("id: '{DSH_PLUGIN_ID}'")
        }),
        _ => false,
    }
}

pub fn merge_json_mcp_config(existing: &str, args: &[String]) -> Result<String, String> {
    let mut root: Value = if existing.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(existing).map_err(|e| format!("解析既有 JSON 配置失败：{e}"))?
    };
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "既有 JSON 根节点不是对象".to_string())?;
    let servers = obj
        .entry("mcpServers")
        .or_insert_with(|| Value::Object(Map::new()));
    let servers_map = servers
        .as_object_mut()
        .ok_or_else(|| "既有 JSON 的 mcpServers 字段不是对象".to_string())?;
    servers_map.insert(
        SERVER_KEY.to_string(),
        json!({
            "command": "powershell.exe",
            "args": args,
        }),
    );
    let mut formatted =
        serde_json::to_string_pretty(&root).map_err(|e| format!("序列化 JSON 失败：{e}"))?;
    formatted.push('\n');
    Ok(formatted)
}

fn toml_quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| format!("\"{value}\""))
}

pub fn merge_codex_toml_config(existing: &str, args: &[String]) -> String {
    let args_toml = args
        .iter()
        .map(|arg| toml_quote(arg))
        .collect::<Vec<_>>()
        .join(", ");
    let block = format!(
        "[mcp_servers.{SERVER_KEY}]\ncommand = \"powershell.exe\"\nargs = [{args_toml}]"
    );

    let lines: Vec<&str> = existing.lines().collect();
    let header_a = format!("[mcp_servers.{SERVER_KEY}]");
    let header_b = format!("[mcp_servers.\"{SERVER_KEY}\"]");

    if let Some(start) = lines.iter().position(|line| {
        let trimmed = line.trim();
        trimmed == header_a || trimmed == header_b
    }) {
        let mut end = start + 1;
        while end < lines.len() {
            let trimmed = lines[end].trim();
            if trimmed.starts_with('[') && !trimmed.starts_with("[[") {
                break;
            }
            if trimmed.starts_with("[[") {
                break;
            }
            end += 1;
        }
        let mut out: Vec<String> = Vec::new();
        for line in &lines[..start] {
            out.push((*line).to_string());
        }
        out.push(block);
        if end < lines.len() && !lines[end].trim().is_empty() {
            out.push(String::new());
        }
        for line in &lines[end..] {
            out.push((*line).to_string());
        }
        let mut joined = out.join("\n");
        if !joined.ends_with('\n') {
            joined.push('\n');
        }
        return joined;
    }

    let trimmed = existing.trim_end();
    if trimmed.is_empty() {
        format!("{block}\n")
    } else {
        format!("{trimmed}\n\n{block}\n")
    }
}

fn yaml_quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| format!("\"{value}\""))
}

fn render_dsh_plugin_block(indent: usize, args: &[String]) -> Vec<String> {
    let pad = " ".repeat(indent);
    let mut lines = vec![
        format!("{pad}- name: \"@deepseek-ai/dsh-mcp-client\""),
        format!("{pad}  id: {DSH_PLUGIN_ID}"),
        format!("{pad}  config:"),
        format!("{pad}    serverName: {DSH_SERVER_NAME}"),
        format!("{pad}    transport: stdio"),
        format!("{pad}    command: powershell.exe"),
        format!("{pad}    args:"),
    ];
    for arg in args {
        lines.push(format!("{pad}      - {}", yaml_quote(arg)));
    }
    lines
}

fn leading_spaces(line: &str) -> usize {
    line.chars().take_while(|ch| *ch == ' ').count()
}

pub fn merge_dsh_cordis_yaml(existing: &str, args: &[String]) -> String {
    let lines: Vec<&str> = existing.lines().collect();

    // 1. 若已存在 id: mcp-kongjie-canvas，则精准原地替换该列表项块，保证幂等且不动其它插件
    if let Some(id_idx) = lines.iter().position(|line| {
        let trimmed = line.trim();
        trimmed == format!("id: {DSH_PLUGIN_ID}")
            || trimmed == format!("id: \"{DSH_PLUGIN_ID}\"")
            || trimmed == format!("id: '{DSH_PLUGIN_ID}'")
    }) {
        let id_indent = leading_spaces(lines[id_idx]);
        let mut start = id_idx;
        while start > 0 {
            let trimmed = lines[start].trim_start();
            let ind = leading_spaces(lines[start]);
            if trimmed.starts_with("- ") && ind <= id_indent {
                break;
            }
            start -= 1;
        }
        let item_indent = leading_spaces(lines[start]);
        let mut end = id_idx + 1;
        while end < lines.len() {
            let trimmed = lines[end].trim();
            if !trimmed.is_empty() && !trimmed.starts_with('#') {
                let ind = leading_spaces(lines[end]);
                if ind < item_indent || (ind == item_indent && trimmed.starts_with("- ")) {
                    break;
                }
                if ind == item_indent && !trimmed.starts_with("- ") && !lines[start].trim_start().starts_with("- ") {
                    break;
                }
            }
            end += 1;
        }
        let mut out: Vec<String> = lines[..start].iter().map(|s| (*s).to_string()).collect();
        out.extend(render_dsh_plugin_block(item_indent, args));
        out.extend(lines[end..].iter().map(|s| (*s).to_string()));
        let mut joined = out.join("\n");
        if !joined.ends_with('\n') {
            joined.push('\n');
        }
        return joined;
    }

    // 2. 若存在 insert: 键，则在 insert: 列表尾部追加一项，保留原有全部插件
    if let Some(insert_idx) = lines.iter().position(|line| {
        let trimmed = line.trim();
        trimmed == "insert:" || trimmed == "- insert:"
    }) {
        let base_indent = leading_spaces(lines[insert_idx]);
        let mut item_indent = base_indent + 2;
        let mut end = insert_idx + 1;
        while end < lines.len() {
            let trimmed = lines[end].trim();
            if !trimmed.is_empty() && !trimmed.starts_with('#') {
                let ind = leading_spaces(lines[end]);
                if ind <= base_indent {
                    break;
                }
                if trimmed.starts_with("- ") && ind > base_indent {
                    item_indent = ind;
                }
            }
            end += 1;
        }
        while end > insert_idx + 1 && lines[end - 1].trim().is_empty() {
            end -= 1;
        }
        let mut out: Vec<String> = lines[..end].iter().map(|s| (*s).to_string()).collect();
        out.extend(render_dsh_plugin_block(item_indent, args));
        out.extend(lines[end..].iter().map(|s| (*s).to_string()));
        let mut joined = out.join("\n");
        if !joined.ends_with('\n') {
            joined.push('\n');
        }
        return joined;
    }

    // 3. 空文件或尚无 insert: 段，直接新建 insert: 段
    let mut out = Vec::new();
    let trimmed = existing.trim_end();
    if !trimmed.is_empty() {
        out.push(trimmed.to_string());
        out.push(String::new());
    }
    out.push("insert:".to_string());
    out.extend(render_dsh_plugin_block(2, args));
    format!("{}\n", out.join("\n"))
}

pub fn write_client_config_file(
    path: &Path,
    format: &str,
    args: &[String],
) -> Result<(Option<String>, bool), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建配置目录 {} 失败：{e}", parent.display()))?;
    }
    let existed = path.exists();
    let existing = if existed {
        fs::read_to_string(path).map_err(|e| format!("读取既有配置 {} 失败：{e}", path.display()))?
    } else {
        String::new()
    };
    let backup_path = if existed {
        let bak = PathBuf::from(format!("{}.bak", path.display()));
        fs::copy(path, &bak).map_err(|e| format!("备份既有配置到 {} 失败：{e}", bak.display()))?;
        Some(strip_win_verbatim_prefix(&bak.display().to_string()))
    } else {
        None
    };

    let next_content = match format {
        "json" => merge_json_mcp_config(&existing, args)?,
        "toml" => merge_codex_toml_config(&existing, args),
        "yaml" => merge_dsh_cordis_yaml(&existing, args),
        _ => return Err(format!("未知配置格式：{format}")),
    };
    fs::write(path, next_content)
        .map_err(|e| format!("写入配置文件 {} 失败：{e}", path.display()))?;
    Ok((backup_path, existed))
}

#[tauri::command]
pub fn detect_mcp_clients(_app: AppHandle) -> Result<Vec<McpClientStatus>, String> {
    let home = user_home_dir()?;
    let dsh_home = std::env::var("DSH_HOME").ok();
    let mut list = Vec::with_capacity(BUILTIN_CLIENTS.len());
    for spec in BUILTIN_CLIENTS {
        let path = resolve_client_path(spec.id, &home, dsh_home.as_deref())?;
        let file_exists = path.exists();
        let installed = if file_exists {
            fs::read_to_string(&path)
                .map(|content| is_installed_in_content(spec.format, &content))
                .unwrap_or(false)
        } else {
            false
        };
        list.push(McpClientStatus {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            format: spec.format.to_string(),
            config_path: strip_win_verbatim_prefix(&path.display().to_string()),
            installed,
            file_exists,
        });
    }
    Ok(list)
}

#[tauri::command]
pub fn install_mcp_client(app: AppHandle, client_id: String) -> Result<McpInstallResult, String> {
    let spec = BUILTIN_CLIENTS
        .iter()
        .find(|item| item.id == client_id)
        .ok_or_else(|| format!("不支持的 MCP 客户端：{client_id}"))?;
    let home = user_home_dir()?;
    let dsh_home = std::env::var("DSH_HOME").ok();
    let target_path = resolve_client_path(spec.id, &home, dsh_home.as_deref())?;
    let (script_path, mcp_args) = super::canvas_gateway::resolved_mcp_args(&app);
    let (backup_path, updated) = write_client_config_file(&target_path, spec.format, &mcp_args)?;
    Ok(McpInstallResult {
        id: spec.id.to_string(),
        config_path: strip_win_verbatim_prefix(&target_path.display().to_string()),
        backup_path,
        script_path,
        updated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn sample_args() -> Vec<String> {
        vec![
            "-NoProfile".to_string(),
            "-ExecutionPolicy".to_string(),
            "Bypass".to_string(),
            "-File".to_string(),
            r"D:\Apps\空界\resources\canvas-mcp.ps1".to_string(),
        ]
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("kongjie-mcp-test-{tag}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn strip_win_verbatim_prefix_handles_drive_unc_and_normal_paths() {
        assert_eq!(
            strip_win_verbatim_prefix(r"\\?\D:\Codex\空界画布\resources\canvas-mcp.ps1"),
            r"D:\Codex\空界画布\resources\canvas-mcp.ps1"
        );
        assert_eq!(
            strip_win_verbatim_prefix(r"\\?\UNC\server\share\canvas-mcp.ps1"),
            r"\\server\share\canvas-mcp.ps1"
        );
        assert_eq!(
            strip_win_verbatim_prefix(r"D:\normal\canvas-mcp.ps1"),
            r"D:\normal\canvas-mcp.ps1"
        );
    }

    #[test]
    fn json_install_preserves_other_servers_creates_bak_and_is_idempotent() {
        let dir = temp_dir("json");
        let path = dir.join("mcp.json");
        let args = sample_args();

        // 首次写入
        let (bak1, upd1) = write_client_config_file(&path, "json", &args).unwrap();
        assert!(bak1.is_none());
        assert!(!upd1);
        let first = fs::read_to_string(&path).unwrap();
        assert!(first.contains("kongjie-canvas"));
        assert!(!first.contains(r"\\?\"));

        // 模拟用户已有其他配置与其他 MCP
        fs::write(
            &path,
            r#"{"theme":"dark","mcpServers":{"other":{"command":"node","args":["a.js"]}}}"#,
        )
        .unwrap();
        let (bak2, upd2) = write_client_config_file(&path, "json", &args).unwrap();
        assert!(bak2.is_some());
        assert!(upd2);
        assert!(Path::new(&bak2.unwrap()).exists());

        let merged: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(merged["theme"], "dark");
        assert_eq!(merged["mcpServers"]["other"]["command"], "node");
        assert_eq!(merged["mcpServers"]["kongjie-canvas"]["command"], "powershell.exe");

        // 重复写入幂等
        let before = fs::read_to_string(&path).unwrap();
        let _ = write_client_config_file(&path, "json", &args).unwrap();
        let after = fs::read_to_string(&path).unwrap();
        assert_eq!(before, after);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn codex_toml_install_preserves_other_sections_creates_bak_and_is_idempotent() {
        let dir = temp_dir("toml");
        let path = dir.join("config.toml");
        let args = sample_args();

        fs::write(
            &path,
            "model = \"o3\"\n\n[mcp_servers.other]\ncommand = \"npx\"\nargs = [\"-y\", \"demo\"]\n",
        )
        .unwrap();
        let (bak, upd) = write_client_config_file(&path, "toml", &args).unwrap();
        assert!(bak.is_some());
        assert!(upd);

        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("model = \"o3\""));
        assert!(content.contains("[mcp_servers.other]"));
        assert!(content.contains("[mcp_servers.kongjie-canvas]"));
        assert!(!content.contains(r"\\?\"));

        // 重复写入幂等
        let _ = write_client_config_file(&path, "toml", &args).unwrap();
        let second = fs::read_to_string(&path).unwrap();
        assert_eq!(content, second);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dsh_yaml_install_preserves_existing_plugins_creates_bak_and_is_idempotent() {
        let dir = temp_dir("yaml");
        let path = dir.join("cordis.patch.yml");
        let args = sample_args();

        // 首次写入空文件
        let (bak1, upd1) = write_client_config_file(&path, "yaml", &args).unwrap();
        assert!(bak1.is_none());
        assert!(!upd1);
        let first = fs::read_to_string(&path).unwrap();
        assert!(first.contains("id: mcp-kongjie-canvas"));
        assert!(first.contains("serverName: kongjie_canvas"));

        // 保留用户已有插件条目
        fs::write(
            &path,
            "insert:\n  - name: \"@deepseek-ai/other-plugin\"\n    id: other-plugin\n    config:\n      enabled: true\n",
        )
        .unwrap();
        let (bak2, upd2) = write_client_config_file(&path, "yaml", &args).unwrap();
        assert!(bak2.is_some());
        assert!(upd2);
        let merged = fs::read_to_string(&path).unwrap();
        assert!(merged.contains("id: other-plugin"));
        assert!(merged.contains("id: mcp-kongjie-canvas"));
        assert_eq!(merged.matches("id: mcp-kongjie-canvas").count(), 1);

        // 重复写入幂等且不产生重复条目
        let _ = write_client_config_file(&path, "yaml", &args).unwrap();
        let again = fs::read_to_string(&path).unwrap();
        assert_eq!(merged, again);
        assert_eq!(again.matches("id: mcp-kongjie-canvas").count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
