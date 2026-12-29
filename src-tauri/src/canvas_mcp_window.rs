//! Match one client window in Z order. Never tile or resize it.
use crate::canvas_mcp_launcher::{process_names_for_client, running_processes};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongW, GetWindowRect, GetForegroundWindow, SetForegroundWindow, ShowWindowAsync, SW_RESTORE,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_OWNER,
        WS_EX_TOOLWINDOW,
    },
};

struct Search {
    processes: Vec<u32>,
    found: Option<HWND>,
}

unsafe extern "system" fn check_window(hwnd: HWND, param: LPARAM) -> i32 {
    // EnumWindows calls back synchronously with the search passed by top_window.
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
    let mut rect = RECT::default();
    if IsIconic(hwnd) == 0
        && (GetWindowRect(hwnd, &mut rect) == 0
            || rect.right - rect.left < 360
            || rect.bottom - rect.top < 280)
    {
        return 1;
    }
    search.found = Some(hwnd);
    0
}

pub fn top_window(id: &str) -> Option<HWND> {
    let names = process_names_for_client(id);
    let mut search = Search {
        processes: running_processes()
            .into_iter()
            .filter(|(pid, exe)| *pid != std::process::id() && names.contains(&exe.as_str()))
            .map(|(pid, _)| pid)
            .collect(),
        found: None,
    };
    if !search.processes.is_empty() {
        unsafe { EnumWindows(Some(check_window), &mut search as *mut Search as LPARAM) };
    }
    search.found
}

pub fn activate(hwnd: HWND) {
    unsafe {
        if IsIconic(hwnd) != 0 {
            ShowWindowAsync(hwnd, SW_RESTORE);
        }
        SetForegroundWindow(hwnd);
    }
}

pub fn active(hwnd: HWND) -> bool {
    unsafe { GetForegroundWindow() == hwnd && IsIconic(hwnd) == 0 }
}
