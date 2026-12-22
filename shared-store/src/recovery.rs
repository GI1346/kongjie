use std::fs::OpenOptions;
use std::io::Write;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// 仅记录时间和固定事件名，不记录项目、网络地址或凭据。
pub fn record(event: &'static str) {
    let path = crate::default_data_dir().join("recovery.log");
    let mut options = OpenOptions::new();
    options.create(true);
    if path.metadata().is_ok_and(|m| m.len() >= 128 * 1024) {
        options.write(true).truncate(true);
    } else {
        options.append(true);
    }
    if let Ok(mut file) = options.open(path) {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
        let _ = writeln!(file, "{} {event}", now.as_secs());
    }
}

type BindError = Box<dyn std::error::Error + Send + Sync>;

pub(super) fn retry_port<T>(bind: impl FnMut() -> Result<T, BindError>) -> Result<T, BindError> {
    retry(bind, |delay| {
        record("store_port_busy");
        std::thread::sleep(delay);
    })
}

// 旧进程退出时端口可能尚未释放。只重试监听，不重复打开数据库。
fn retry<T>(
    mut bind: impl FnMut() -> Result<T, BindError>,
    mut wait: impl FnMut(Duration),
) -> Result<T, BindError> {
    for ms in [100, 200, 400, 800] {
        match bind() {
            Err(e) if e.downcast_ref::<std::io::Error>()
                .is_some_and(|io| io.kind() == std::io::ErrorKind::AddrInUse) =>
                wait(Duration::from_millis(ms)),
            result => return result,
        }
    }
    bind()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::ErrorKind;

    #[test]
    fn retries_only_busy_ports_and_stops_after_a_bounded_wait() {
        let mut n = 0;
        let result = retry(|| {
            n += 1;
            if n < 3 { Err(std::io::Error::from(ErrorKind::AddrInUse).into()) }
            else { Ok(42) }
        }, |_| {});
        assert_eq!(result.unwrap(), 42);
        let mut total = Duration::ZERO;
        assert!(retry::<()>(|| Err(std::io::Error::from(ErrorKind::AddrInUse).into()), |d| total += d).is_err());
        assert_eq!(total, Duration::from_millis(1500));
        assert!(retry::<()>(|| Err(std::io::Error::from(ErrorKind::PermissionDenied).into()), |_| panic!()).is_err());
    }
}
