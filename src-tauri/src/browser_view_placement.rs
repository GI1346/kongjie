use super::{ViewBounds, Webview};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use tauri::{LogicalPosition, LogicalSize, Rect};

pub(super) static VIEWS: LazyLock<Mutex<HashMap<String, Placement>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Copy)]
pub(super) struct Placement {
    pub bounds: ViewBounds,
    pub visible: bool,
    run: Option<u64>,
}

impl Default for Placement {
    fn default() -> Self {
        Self {
            bounds: ViewBounds { x: 0.0, y: 0.0, width: 1280.0, height: 800.0 },
            visible: false,
            run: None,
        }
    }
}

impl Placement {
    pub fn begin(&mut self, token: u64) -> Result<(), String> {
        if self.run.is_some() {
            return Err("此浏览器标签已有网页任务正在运行".into());
        }
        self.run = Some(token);
        Ok(())
    }

    fn finish(&mut self, token: u64) -> bool {
        if self.run != Some(token) {
            return false;
        }
        self.run = None;
        true
    }

    fn parked(self) -> bool {
        !self.visible && self.run.is_some()
    }

    pub fn rect(self) -> Rect {
        if self.parked() {
            Rect {
                position: LogicalPosition::new(-1281.0, 0.0).into(),
                size: LogicalSize::new(1280.0, 800.0).into(),
            }
        } else {
            self.bounds.rect()
        }
    }

    pub fn apply(self, view: &Webview) -> Result<(), String> {
        if !self.visible && !self.parked() {
            return view.hide().map_err(|e| e.to_string());
        }
        view.set_bounds(self.rect()).and_then(|_| view.show()).map_err(|e| e.to_string())
    }
}

// A closed tab may be recreated under the same label before an older task unwinds.
pub(super) struct RunGuard(pub Webview, pub u64);

impl Drop for RunGuard {
    fn drop(&mut self) {
        let mut views = VIEWS.lock().unwrap();
        if let Some(state) = views.get_mut(self.0.label()) {
            if state.finish(self.1) {
                let _ = state.apply(&self.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_run_tracks_panel_until_download_finishes() {
        let mut state = Placement::default();
        state.begin(1).unwrap();
        assert!(state.parked());
        let rect = state.rect();
        assert!(rect.position.to_logical::<f64>(1.0).x + rect.size.to_logical::<f64>(1.0).width <= 0.0);
        state.visible = true;
        state.bounds.x = 42.0;
        assert_eq!(state.rect().position.to_logical::<f64>(1.0).x, 42.0);
        state.visible = false;
        assert!(state.parked());
        assert!(state.begin(2).is_err());
        assert!(!state.finish(2));
        assert!(state.finish(1));
        assert!(!state.parked());
        assert!(!state.visible);
    }
}
