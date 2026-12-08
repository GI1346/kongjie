use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

fn sanitize_export_folder_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 32
            {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        "空界导出".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

/// 批量导出到独立子文件夹：只弹一次系统目录选择框，在所选位置新建不重名子文件夹并递归授权写盘。
#[tauri::command]
pub async fn pick_export_folder(
    app: tauri::AppHandle,
    folder_name: String,
) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.dialog()
        .file()
        .set_title("选择导出保存位置")
        .pick_folder(move |picked| {
            let _ = tx.blocking_send(picked.map(|p| p.to_string()));
        });
    let Some(parent) = rx.recv().await.flatten() else {
        return Ok(None);
    };
    let parent_path = std::path::PathBuf::from(&parent);
    let base = sanitize_export_folder_name(&folder_name);
    let mut target = parent_path.join(&base);
    let mut suffix = 2usize;
    while target.exists() {
        target = parent_path.join(format!("{base} ({suffix})"));
        suffix += 1;
    }
    std::fs::create_dir_all(&target).map_err(|err| format!("创建导出文件夹失败：{err}"))?;
    app.fs_scope()
        .allow_directory(&target, true)
        .map_err(|err| format!("授权导出文件夹失败：{err}"))?;
    Ok(Some(target.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::sanitize_export_folder_name;

    #[test]
    fn sanitizes_windows_illegal_chars_and_blank_names() {
        assert_eq!(sanitize_export_folder_name("主图组:1/2*"), "主图组-1-2-");
        assert_eq!(sanitize_export_folder_name("   ... "), "空界导出");
    }
}
