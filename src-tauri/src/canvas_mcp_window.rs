//! Read-only check for the "already running" notice. Never move or edit a window.
use crate::canvas_mcp_launcher::{process_names_for_client, running_processes};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_OWNER,
        WS_EX_TOOLWINDOW,
    },
};

struct Search {
    processes: Vec<u32>,
    doubao: bool,
    found: bool,
}

fn is_doubao_browser(title: &str) -> bool {
    let title = title.trim();
    title == "新标签页" || title.contains("豆包工作浏览器") || title.ends_with("- 新标签页")
}

unsafe extern "system" fn check_window(hwnd: HWND, param: LPARAM) -> i32 {
    // EnumWindows calls back synchronously with the search passed by already_open.
    let search = &mut *(param as *mut Search);
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if !search.processes.contains(&pid)
        || IsWindowVisible(hwnd) == 0
        || !GetWindow(hwnd, GW_OWNER).is_null()
        || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0
    {
        return 1;
    }
    let mut cloaked = 0u32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED as u32,
        (&mut cloaked as *mut u32).cast(),
        std::mem::size_of::<u32>() as u32,
    );
    if cloaked != 0 {
        return 1;
    }
    if search.doubao {
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if is_doubao_browser(&String::from_utf16_lossy(&buf[..len as usize])) {
            return 1;
        }
    }
    let mut rect = RECT::default();
    if IsIconic(hwnd) == 0
        && (GetWindowRect(hwnd, &mut rect) == 0
            || rect.right - rect.left < 360
            || rect.bottom - rect.top < 280)
    {
        return 1;
    }
    search.found = true;
    0
}

pub fn already_open(id: &str) -> bool {
    let names = process_names_for_client(id);
    let mut search = Search {
        processes: running_processes()
            .into_iter()
            .filter(|(pid, exe)| *pid != std::process::id() && names.contains(&exe.as_str()))
            .map(|(pid, _)| pid)
            .collect(),
        doubao: id == "doubao-work",
        found: false,
    };
    if !search.processes.is_empty() {
        unsafe { EnumWindows(Some(check_window), &mut search as *mut Search as LPARAM) };
    }
    search.found
}

#[test]
fn ignores_doubao_browser_windows() {
    assert!(is_doubao_browser("新标签页"));
    assert!(is_doubao_browser("新标签页 - 豆包工作浏览器"));
    assert!(!is_doubao_browser("豆包工作"));
}
