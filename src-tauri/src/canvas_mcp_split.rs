// Adapted from qinghua-canvas canvas_mcp_split (b075fb25). No global hooks or persistent divider.
use std::time::{Duration, Instant};
use std::sync::atomic::{AtomicU64, Ordering};
static SESSION: AtomicU64 = AtomicU64::new(0);
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PixelRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl PixelRect {
    pub fn width(self) -> i32 {
        (self.right - self.left).max(0)
    }

    pub fn height(self) -> i32 {
        (self.bottom - self.top).max(0)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FrameInsets {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// 按黄金比例（左 ~66% 空界画布 + 右 ~34% 外部 Agent）切分所在显示器的工作区。
pub fn compute_split_rects(work: PixelRect) -> (PixelRect, PixelRect) {
    let work_w = work.width();
    if work_w <= 0 || work.height() <= 0 {
        return (work, work);
    }
    let right_w = if work_w < 900 {
        work_w / 2
    } else {
        let preferred = ((work_w as f64) * 0.34).round() as i32;
        let min_right = 440.min(work_w / 2);
        let max_right = ((work_w as f64) * 0.46).round() as i32;
        preferred.clamp(min_right, max_right.max(min_right))
    };
    let split_x = work.right - right_w;
    split_rects_for_x(work, split_x)
}

/// 按给定中缝横坐标生成左/右满高贴边分屏矩形。
pub fn split_rects_for_x(work: PixelRect, split_x: i32) -> (PixelRect, PixelRect) {
    let clamped = split_x.clamp(work.left, work.right);
    let left_rect = PixelRect {
        left: work.left,
        top: work.top,
        right: clamped,
        bottom: work.bottom,
    };
    let right_rect = PixelRect {
        left: clamped,
        top: work.top,
        right: work.right,
        bottom: work.bottom,
    };
    (left_rect, right_rect)
}

/// 若外部窗口受自身最小宽度限制被系统撑宽，重算贴齐工作区右侧与空界左边界的防重叠矩形。
pub fn reconcile_rects_for_actual_right(
    work: PixelRect,
    target_right: PixelRect,
    actual_right_visible: PixelRect,
) -> Option<(PixelRect, PixelRect)> {
    let work_w = work.width();
    let actual_w = actual_right_visible.width();
    if work_w <= 0 || actual_w <= target_right.width() + 4 {
        return None;
    }
    let max_allowed_right = ((work_w as f64) * 0.58).round() as i32;
    let clamped_w = actual_w.min(max_allowed_right);
    let split_x = (work.right - clamped_w).max(work.left + 320);
    Some(split_rects_for_x(work, split_x))
}

/// 根据 DWM 隐形阴影外扩量反推传给 SetWindowPos 的窗口外框坐标。
pub fn expand_visible_rect_for_insets(visible: PixelRect, insets: FrameInsets) -> PixelRect {
    PixelRect {
        left: visible.left - insets.left,
        top: visible.top - insets.top,
        right: visible.right + insets.right,
        bottom: visible.bottom + insets.bottom,
    }
}

/// 判断窗口标题是否属于应跳过的同进程附属/浏览器窗口（如豆包工作内置的「豆包工作浏览器」）。
pub fn should_ignore_window_title(client_id: &str, title: &str) -> bool {
    if client_id == "doubao-work" {
        let trimmed = title.trim();
        return trimmed == "新标签页"
            || trimmed.contains("豆包工作浏览器")
            || trimmed.ends_with("- 新标签页");
    }
    false
}

/// 判断窗口标题是否命中目标客户端主工作区（同进程多窗时优先选中聊天主窗）。
pub fn is_preferred_window_title(client_id: &str, title: &str) -> bool {
    if client_id == "doubao-work" {
        let trimmed = title.trim();
        return trimmed == "豆包工作"
            || (trimmed.contains("豆包工作") && !trimmed.contains("豆包工作浏览器"));
    }
    false
}

pub fn arrange_split_screen_async(app: &AppHandle, client_id: &str, draft: Option<String>) {
    #[cfg(windows)]
    {
        let Some(main_window) = app.get_webview_window("main") else {
            return;
        };
        let Ok(raw_hwnd) = main_window.hwnd() else {
            return;
        };
        let canvas_hwnd = raw_hwnd.0 as isize;
        if canvas_hwnd == 0 {
            return;
        }
        let target_client = client_id.to_string();
        let generation = SESSION.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            win32_split::tile_windows(canvas_hwnd, &target_client, generation, draft.as_deref());
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (app, client_id, draft);
    }
}

#[cfg(windows)]
mod win32_split {
    use super::*;
    use crate::canvas_mcp_launcher::process_names_for_client;
    use std::collections::HashMap;
    use std::ffi::c_void;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    const SW_RESTORE: i32 = 9;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const GW_OWNER: u32 = 4;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const DWMWA_CLOAKED: u32 = 14;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    impl From<Rect> for PixelRect {
        fn from(r: Rect) -> Self {
            PixelRect {
                left: r.left,
                top: r.top,
                right: r.right,
                bottom: r.bottom,
            }
        }
    }
    #[repr(C)]
    struct MonitorInfo {
        cb_size: u32,
        rc_monitor: Rect,
        rc_work: Rect,
        dw_flags: u32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MonitorFromWindow(hwnd: *mut c_void, dw_flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(hmonitor: *mut c_void, lpmi: *mut MonitorInfo) -> i32;
        fn GetWindowRect(hwnd: *mut c_void, lp_rect: *mut Rect) -> i32;
        fn SetWindowPos(
            hwnd: *mut c_void,
            hwnd_insert_after: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
        fn ShowWindow(hwnd: *mut c_void, n_cmd_show: i32) -> i32;
        fn IsWindow(hwnd: *mut c_void) -> i32;
        fn IsZoomed(hwnd: *mut c_void) -> i32;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn IsWindowVisible(hwnd: *mut c_void) -> i32;
        fn GetWindow(hwnd: *mut c_void, u_cmd: u32) -> *mut c_void;
        fn GetWindowLongW(hwnd: *mut c_void, n_index: i32) -> i32;
        fn GetWindowTextW(hwnd: *mut c_void, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, lpdw_process_id: *mut u32) -> u32;
        fn GetForegroundWindow() -> *mut c_void;
        fn SetForegroundWindow(hwnd: *mut c_void) -> i32;
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(*mut c_void, isize) -> i32,
            lparam: isize,
        ) -> i32;
    }
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *mut c_void,
            cb_attribute: u32,
        ) -> i32;
    }
    fn monitor_work_area(hwnd: *mut c_void) -> Option<PixelRect> {
        let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
        if monitor.is_null() {
            return None;
        }
        let mut info = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        let ok = unsafe { GetMonitorInfoW(monitor, &mut info) };
        if ok != 0 {
            Some(info.rc_work.into())
        } else {
            None
        }
    }

    fn visible_bounds(hwnd: *mut c_void) -> Option<(PixelRect, FrameInsets)> {
        let mut win_rect = Rect::default();
        if unsafe { GetWindowRect(hwnd, &mut win_rect) } == 0 {
            return None;
        }
        let mut ext_rect = win_rect;
        let hr = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                (&mut ext_rect as *mut Rect).cast::<c_void>(),
                std::mem::size_of::<Rect>() as u32,
            )
        };
        if hr == 0 {
            let insets = FrameInsets {
                left: (ext_rect.left - win_rect.left).clamp(0, 24),
                top: (ext_rect.top - win_rect.top).clamp(0, 24),
                right: (win_rect.right - ext_rect.right).clamp(0, 24),
                bottom: (win_rect.bottom - ext_rect.bottom).clamp(0, 24),
            };
            Some((ext_rect.into(), insets))
        } else {
            Some((win_rect.into(), FrameInsets::default()))
        }
    }

    fn is_window_cloaked(hwnd: *mut c_void) -> bool {
        let mut cloaked: u32 = 0;
        let hr = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                (&mut cloaked as *mut u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        hr == 0 && cloaked != 0
    }

    fn restore_if_needed(hwnd: *mut c_void) {
        let zoomed = unsafe { IsZoomed(hwnd) != 0 };
        let iconic = unsafe { IsIconic(hwnd) != 0 };
        if zoomed || iconic {
            unsafe {
                ShowWindow(hwnd, SW_RESTORE);
            }
            std::thread::sleep(Duration::from_millis(45));
        }
    }


    fn apply_visible_rect(hwnd: *mut c_void, target: PixelRect) -> bool {
        restore_if_needed(hwnd);
        let insets = visible_bounds(hwnd).map(|(_, i)| i).unwrap_or_default();
        let outer = expand_visible_rect_for_insets(target, insets);
        let ok = unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                outer.left,
                outer.top,
                outer.width(),
                outer.height(),
                SWP_NOZORDER | SWP_NOACTIVATE,
            ) != 0
        };
        if !ok {
            return false;
        }
        // 解除最大化后首帧可能尚未有 DWM 阴影外扩量，立即复测一次并消除 1~7px 细缝。
        if let Some((actual_vis, next_insets)) = visible_bounds(hwnd) {
            let drift = (actual_vis.left - target.left).abs()
                + (actual_vis.top - target.top).abs()
                + (actual_vis.right - target.right).abs()
                + (actual_vis.bottom - target.bottom).abs();
            if drift > 2 && next_insets != insets {
                let refined = expand_visible_rect_for_insets(target, next_insets);
                unsafe {
                    SetWindowPos(
                        hwnd,
                        std::ptr::null_mut(),
                        refined.left,
                        refined.top,
                        refined.width(),
                        refined.height(),
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
            }
        }
        true
    }

    fn window_title(hwnd: *mut c_void) -> String {
        let mut buf = [0u16; 256];
        let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..(len as usize).min(buf.len())])
    }

    struct EnumSearchState<'a> {
        client_id: &'a str,
        wanted_names: &'a [&'a str],
        pid_map: &'a HashMap<u32, String>,
        exclude_pid: u32,
        foreground: *mut c_void,
        best_foreground: Option<*mut c_void>,
        best_preferred: Option<*mut c_void>,
        best_visible: Option<*mut c_void>,
        best_minimized: Option<*mut c_void>,
    }

    unsafe extern "system" fn enum_window_proc(hwnd: *mut c_void, lparam: isize) -> i32 {
        let state = unsafe { &mut *(lparam as *mut EnumSearchState<'_>) };
        if unsafe { IsWindowVisible(hwnd) } == 0 {
            return 1;
        }
        if !unsafe { GetWindow(hwnd, GW_OWNER) }.is_null() {
            return 1;
        }
        let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
        if (ex_style & WS_EX_TOOLWINDOW) != 0 {
            return 1;
        }
        if is_window_cloaked(hwnd) {
            return 1;
        }

        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if pid == 0 || pid == state.exclude_pid {
            return 1;
        }
        let Some(exe_name) = state.pid_map.get(&pid) else {
            return 1;
        };
        if !state.wanted_names.iter().any(|wanted| exe_name == wanted) {
            return 1;
        }

        let title = window_title(hwnd);
        if should_ignore_window_title(state.client_id, &title) {
            return 1;
        }

        let iconic = unsafe { IsIconic(hwnd) != 0 };
        if iconic {
            if state.best_minimized.is_none() || is_preferred_window_title(state.client_id, &title)
            {
                state.best_minimized = Some(hwnd);
            }
            return 1;
        }

        let Some((rect, _)) = visible_bounds(hwnd) else {
            return 1;
        };
        if rect.width() < 360 || rect.height() < 280 {
            return 1;
        }

        if hwnd == state.foreground {
            state.best_foreground = Some(hwnd);
            return 0;
        }
        if is_preferred_window_title(state.client_id, &title) && state.best_preferred.is_none() {
            state.best_preferred = Some(hwnd);
        }
        if state.best_visible.is_none() {
            state.best_visible = Some(hwnd);
        }
        1
    }

    fn find_target_window(client_id: &str) -> Option<*mut c_void> {
        let wanted_names = process_names_for_client(client_id);
        if wanted_names.is_empty() {
            return None;
        }
        let pid_map = crate::canvas_mcp_launcher::running_processes();
        let mut state = EnumSearchState {
            client_id,
            wanted_names,
            pid_map: &pid_map,
            exclude_pid: std::process::id(),
            foreground: unsafe { GetForegroundWindow() },
            best_foreground: None,
            best_preferred: None,
            best_visible: None,
            best_minimized: None,
        };
        unsafe {
            EnumWindows(
                enum_window_proc,
                (&mut state as *mut EnumSearchState<'_>) as isize,
            );
        }
        state
            .best_foreground
            .or(state.best_preferred)
            .or(state.best_visible)
            .or(state.best_minimized)
    }

    pub(super) fn already_open(id: &str) -> bool {
        find_target_window(id).is_some()
    }

    // Wait for a real client window before changing the user's canvas.
    pub(super) fn tile_windows(main: isize, id: &str, generation: u64, draft: Option<&str>) {
        let main = main as *mut c_void;
        let deadline = Instant::now() + Duration::from_secs(12);
        let active = || SESSION.load(Ordering::SeqCst) == generation && unsafe { IsWindow(main) != 0 };
        while active() && Instant::now() < deadline {
            let Some(other) = find_target_window(id) else {
                std::thread::sleep(Duration::from_millis(180));
                continue;
            };
            std::thread::sleep(Duration::from_millis(150));
            if !active() || find_target_window(id) != Some(other) { continue; }
            let Some(work) = monitor_work_area(main) else { return };
            if work.width() < 900 || work.height() <= 0 { return; }
            let (mut left, mut right) = compute_split_rects(work);
            if !apply_visible_rect(other, right) { return; }
            // Chromium can restore a saved maximized state during startup.
            std::thread::sleep(Duration::from_millis(230));
            if !active() || unsafe { IsWindow(other) == 0 } { return; }
            if unsafe { IsZoomed(other) != 0 } { apply_visible_rect(other, right); }
            if let Some((actual, _)) = visible_bounds(other) {
                if let Some(pair) = reconcile_rects_for_actual_right(work, right, actual) {
                    (left, right) = pair;
                    apply_visible_rect(other, right);
                }
            }
            if !active() || !apply_visible_rect(main, left) { return; }
            if let Some((actual, _)) = visible_bounds(main) {
                if actual.right > left.right + 4 && work.right - actual.right >= 360 {
                    let (_, smaller) = split_rects_for_x(work, actual.right);
                    apply_visible_rect(other, smaller);
                    if let Some((visible, _)) = visible_bounds(other) {
                        if visible.right > work.right + 4 {
                            apply_visible_rect(other, right);
                        }
                    }
                }
            }
            unsafe { SetForegroundWindow(other); }
            if let Some(text) = draft {
                crate::canvas_mcp_prefill::fill_empty_chat(other, text, || {
                    active() && unsafe { GetForegroundWindow() == other }
                });
            }
            return;
        }
    }
}

#[cfg(windows)]
pub fn already_open(id: &str) -> bool {
    win32_split::already_open(id)
}
#[cfg(not(windows))]
pub fn already_open(_: &str) -> bool { false }
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_1920_and_2560_work_area_into_two_thirds_and_one_third() {
        let (left, right) = compute_split_rects(PixelRect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1032,
        });
        assert_eq!(left.left, 0);
        assert_eq!(left.right, right.left);
        assert_eq!(right.right, 1920);
        assert_eq!(left.height(), 1032);
        assert_eq!(right.height(), 1032);
        assert_eq!(left.width(), 1267);
        assert_eq!(right.width(), 653);

        let (left_2k, right_2k) = compute_split_rects(PixelRect {
            left: 1920,
            top: 0,
            right: 4480,
            bottom: 1392,
        });
        assert_eq!(left_2k.left, 1920);
        assert_eq!(left_2k.right, right_2k.left);
        assert_eq!(right_2k.right, 4480);
        assert_eq!(right_2k.width(), 870);
    }

    #[test]
    fn reconciles_left_width_when_external_window_enforces_larger_min_width() {
        let work = PixelRect {
            left: 0,
            top: 0,
            right: 1440,
            bottom: 860,
        };
        let (_left, right) = compute_split_rects(work);
        assert_eq!(right.width(), 490);

        let oversized_actual = PixelRect {
            left: right.left,
            top: 0,
            right: right.left + 620,
            bottom: 860,
        };
        let (adj_left, adj_right) =
            reconcile_rects_for_actual_right(work, right, oversized_actual).unwrap();
        assert_eq!(adj_right.width(), 620);
        assert_eq!(adj_right.right, 1440);
        assert_eq!(adj_left.right, adj_right.left);
        assert_eq!(adj_left.width(), 820);
    }

    #[test]
    fn expands_visible_rect_by_dwm_frame_insets() {
        let outer = expand_visible_rect_for_insets(
            PixelRect {
                left: 100,
                top: 0,
                right: 1000,
                bottom: 800,
            },
            FrameInsets {
                left: 7,
                top: 0,
                right: 7,
                bottom: 7,
            },
        );
        assert_eq!(
            outer,
            PixelRect {
                left: 93,
                top: 0,
                right: 1007,
                bottom: 807,
            }
        );
    }

    #[test]
    fn filters_doubao_browser_windows_and_prefers_workspace_window() {
        assert!(should_ignore_window_title("doubao-work", "新标签页"));
        assert!(should_ignore_window_title(
            "doubao-work",
            "新标签页 - 豆包工作浏览器"
        ));
        assert!(!should_ignore_window_title("doubao-work", "豆包工作"));
        assert!(!should_ignore_window_title("workbuddy", "新标签页"));

        assert!(is_preferred_window_title("doubao-work", "豆包工作"));
        assert!(!is_preferred_window_title(
            "doubao-work",
            "新标签页 - 豆包工作浏览器"
        ));
        assert!(!is_preferred_window_title("workbuddy", "豆包工作"));
    }
}
