//! Destructive cleanup of the active V2 store. All entry points hold the backend's exclusive lock.
use super::*;
use std::collections::{HashMap, HashSet};

const PROJECT_TABLES: &[&str] = &[
    "nodes",
    "edges",
    "tasks",
    "runRecords",
    "agentSessions",
    "agentMessages",
    "agentJobs",
    "agentEvents",
    "storyboards",
    "ecommerceTasks",
    "ecommerceResults",
    "assetSaveQueue",
    "ecommerceCanvasItems",
    "contextMemories",
    "contextMemoryRevisions",
    "projectContextBindings",
    "snapshots",
    "referenceItems",
    "referenceUsages",
];
const RETAIN_TABLES: &[&str] = &[
    "channels",
    "credentials",
    "customProtocols",
    "skills",
    "builtinSkills",
    "storageMigrations",
];
const LOG_TABLES: &[&str] = &[
    "runRecords",
    "tasks",
    "agentSessions",
    "agentMessages",
    "agentJobs",
    "agentEvents",
    "contextMemories",
    "contextMemoryRevisions",
];

fn retain_preset(id: &str) -> bool {
    matches!(
        id,
        "routing:strategy"
            | "routing:policy:v1"
            | "routing:cursor:v1"
            | "ui:modelDisplayNames"
            | "protocol:hiddenBuiltins"
            | "web-channels-v1"
            | "web-channel-accounts-v1"
            | "ui:recipeMemory"
    ) || id.starts_with("recipe:")
        || id.starts_with("workflow:entries:")
}

struct StoredRow {
    table: String,
    id: String,
    value: Value,
    bytes: u64,
}
struct MediaRow {
    hash: String,
    project: Option<String>,
    paths: Vec<String>,
}

fn rows(conn: &Connection) -> Result<Vec<StoredRow>, String> {
    let mut stmt = conn
        .prepare("SELECT table_name,id,payload_json FROM rows")
        .map_err(|e| e.to_string())?;
    let result = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .map(|r| {
            let (table, id, raw) = r.map_err(|e| e.to_string())?;
            let value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            Ok(StoredRow {
                table,
                id,
                value,
                bytes: raw.len() as u64,
            })
        })
        .collect();
    result
}
fn media_rows(conn: &Connection) -> Result<Vec<MediaRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT hash,project_id,media_rel_path,thumb_rel_path,preview_rel_path FROM assets",
        )
        .map_err(|e| e.to_string())?;
    let result = stmt
        .query_map([], |r| {
            Ok(MediaRow {
                hash: r.get(0)?,
                project: r.get(1)?,
                paths: [r.get::<_, Option<String>>(2)?, r.get(3)?, r.get(4)?]
                    .into_iter()
                    .flatten()
                    .collect(),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string());
    result
}

// Match only existing asset identities, anywhere in a structured row. This intentionally errs on
// the side of retaining an asset referenced by a new field, a snapshot, or an unknown legacy format.
fn references(value: &Value, known: &HashSet<&str>, into: &mut HashSet<String>) {
    match value {
        Value::String(text) if known.contains(text.as_str()) => {
            into.insert(text.clone());
        }
        Value::Object(map) => {
            for v in map.values() {
                references(v, known, into);
            }
        }
        Value::Array(array) => {
            for v in array {
                references(v, known, into);
            }
        }
        _ => {}
    }
}

fn reparse(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}

// Never follow a symlink/junction, including any ancestor beneath the active store root.
fn contained(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let mut current = root.to_path_buf();
    for part in relative.components() {
        if !matches!(part, std::path::Component::Normal(_)) {
            return false;
        }
        current.push(part);
        if let Ok(meta) = fs::symlink_metadata(&current) {
            if reparse(&meta) {
                return false;
            }
        }
    }
    root.canonicalize()
        .ok()
        .zip(path.canonicalize().ok())
        .is_some_and(|(base, p)| p.starts_with(base))
}

fn files_in(root: &Path, path: &Path, files: &mut Vec<PathBuf>, failures: &mut u64) {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return;
    };
    if reparse(&meta) || !contained(root, path) {
        *failures += 1;
        return;
    }
    if meta.is_file() {
        files.push(path.to_path_buf());
    } else if meta.is_dir() {
        match fs::read_dir(path) {
            Ok(entries) => {
                for entry in entries {
                    match entry {
                        Ok(entry) => files_in(root, &entry.path(), files, failures),
                        Err(_) => *failures += 1,
                    }
                }
            }
            Err(_) => *failures += 1,
        }
    }
}
fn sum_files(files: &[PathBuf]) -> u64 {
    files
        .iter()
        .map(|p| fs::metadata(p).map(|m| m.len()).unwrap_or(0))
        .sum()
}
fn delete_files(root: &Path, files: Vec<PathBuf>, failures: &mut u64) -> u64 {
    let mut freed = 0;
    for file in files.into_iter().collect::<HashSet<_>>() {
        if !contained(root, &file) {
            *failures += 1;
            continue;
        }
        let size = fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
        match fs::remove_file(&file) {
            Ok(()) => freed += size,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => *failures += 1,
        }
    }
    freed
}
fn asset_paths(root: &Path, assets: &[&MediaRow], failures: &mut u64) -> Vec<PathBuf> {
    let mut all = HashSet::new();
    for asset in assets {
        for rel in &asset.paths {
            let Ok(path) = resolve_media_path(root, rel) else {
                *failures += 1;
                continue;
            };
            if !path.exists() {
                continue;
            }
            if path.file_stem().and_then(|s| s.to_str()) != Some(asset.hash.as_str())
                || !contained(root, &path)
            {
                *failures += 1;
                continue;
            }
            all.insert(path);
        }
        // A legacy MIME change can leave an older extension behind. Match the same content identity
        // only inside the store's managed sharded media directories.
        if safe_legacy_asset_id(&asset.hash).is_ok() {
            for kind in ["images", "videos", "audio", "thumbs", "previews"] {
                let folder = root.join("media").join(kind).join(hash_prefix(&asset.hash));
                if !folder.exists() || !contained(root, &folder) {
                    continue;
                }
                let Ok(entries) = fs::read_dir(&folder) else {
                    *failures += 1;
                    continue;
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.file_stem().and_then(|s| s.to_str()) == Some(asset.hash.as_str())
                        && path.is_file()
                        && contained(root, &path)
                    {
                        all.insert(path);
                    }
                }
            }
        }
    }
    all.into_iter().collect()
}
fn db_size(root: &Path) -> u64 {
    [
        "manifest.sqlite",
        "manifest.sqlite-wal",
        "manifest.sqlite-shm",
    ]
    .iter()
    .map(|n| fs::metadata(root.join(n)).map(|m| m.len()).unwrap_or(0))
    .sum()
}

impl SqliteStore {
    pub(crate) fn project_cleanup(&self, ids: &[String], inspect: bool) -> Result<Value, String> {
        self.ensure_write_allowed()?;
        let mut conn = self.connection()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let rows = rows(&tx)?;
        let assets = media_rows(&tx)?;
        let known = assets
            .iter()
            .map(|a| a.hash.as_str())
            .collect::<HashSet<_>>();
        let requested = ids.iter().map(String::as_str).collect::<HashSet<_>>();
        let targets = rows
            .iter()
            .filter(|r| {
                r.table == "projects"
                    && requested.contains(r.id.as_str())
                    && r.value
                        .get("deletedAt")
                        .and_then(Value::as_f64)
                        .is_some_and(|n| n > 0.0)
            })
            .map(|r| r.id.as_str())
            .collect::<HashSet<_>>();
        let deleted = |row: &StoredRow| {
            (row.table == "projects" && targets.contains(row.id.as_str()))
                || (PROJECT_TABLES.contains(&row.table.as_str())
                    && row
                        .value
                        .get("projectId")
                        .and_then(Value::as_str)
                        .is_some_and(|id| targets.contains(id)))
        };
        let mut candidates = HashSet::new();
        let mut keep = HashSet::new();
        let mut logs = 0;
        for row in &rows {
            if deleted(row) {
                references(&row.value, &known, &mut candidates);
                if row.table == "runRecords" {
                    logs += 1;
                }
            } else {
                references(&row.value, &known, &mut keep);
            }
        }
        for a in &assets {
            if a.project.as_deref().is_some_and(|id| targets.contains(id)) {
                candidates.insert(a.hash.clone());
            }
        }
        let orphan = assets
            .iter()
            .filter(|a| candidates.contains(&a.hash) && !keep.contains(&a.hash))
            .collect::<Vec<_>>();
        let mut failures = 0;
        let files = asset_paths(self.root_path(), &orphan, &mut failures);
        let bytes = sum_files(&files);
        let hashes = orphan.iter().map(|a| a.hash.clone()).collect::<Vec<_>>();
        if !inspect {
            for row in rows.iter().filter(|r| deleted(r)) {
                delete_on(&tx, &row.table, &row.id)?;
            }
            for hash in &hashes {
                delete_on(&tx, "assets", hash)?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        let freed = if inspect {
            0
        } else {
            delete_files(self.root_path(), files, &mut failures)
        };
        Ok(
            json!({"deletedProjects":targets.len(),"associatedAssets":candidates.len(),"deletedAssets":hashes.len(),"deletedLogs":logs,"estimatedBytes":bytes,"freedBytes":freed,"assetHashes":hashes,"fileFailures":failures}),
        )
    }

    pub(crate) fn global_cleanup(&self, inspect: bool) -> Result<Value, String> {
        self.ensure_write_allowed()?;
        let root = self.root_path();
        let before_db = db_size(root);
        let mut conn = self.connection()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let rows = rows(&tx)?;
        let assets = media_rows(&tx)?;
        let deleted = |r: &StoredRow| {
            !RETAIN_TABLES.contains(&r.table.as_str())
                && !(r.table == "presets" && retain_preset(&r.id))
        };
        let mut counts = HashMap::<String, u64>::new();
        let mut log_bytes = 0;
        let mut row_bytes = 0;
        for row in rows.iter().filter(|r| deleted(r)) {
            *counts.entry(row.table.clone()).or_default() += 1;
            row_bytes += row.bytes;
            if LOG_TABLES.contains(&row.table.as_str()) {
                log_bytes += row.bytes;
            }
        }
        counts.insert("assets".into(), assets.len() as u64);
        let mut failures = 0;
        let mut media = Vec::new();
        let mut cache = Vec::new();
        let mut logs = Vec::new();
        let media_root = root.join("media");
        let mut all_media = Vec::new();
        files_in(root, &media_root, &mut all_media, &mut failures);
        for path in all_media {
            if path.starts_with(media_root.join("thumbs"))
                || path.starts_with(media_root.join("previews"))
            {
                cache.push(path);
            } else {
                media.push(path);
            }
        }
        for name in ["logs", "outputs", "cli-out"] {
            files_in(root, &root.join(name), &mut logs, &mut failures);
        }
        let media_bytes = sum_files(&media);
        let cache_bytes = sum_files(&cache);
        let log_files = sum_files(&logs);
        let mut freed = 0;
        if !inspect {
            for row in rows.iter().filter(|r| deleted(r)) {
                delete_on(&tx, &row.table, &row.id)?;
            }
            tx.execute("DELETE FROM assets", [])
                .map_err(|e| e.to_string())?;
            // KV holds credential vault material. Only the known credential namespace is retained.
            tx.execute("DELETE FROM kv WHERE key NOT LIKE 'qinghua.cred.%'", [])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        if !inspect {
            freed = delete_files(root, [media, cache, logs].concat(), &mut failures);
            if conn
                .execute_batch(
                    "PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);",
                )
                .is_err()
            {
                failures += 1;
            }
            drop(conn);
            freed = (before_db + freed).saturating_sub(db_size(root));
        }
        Ok(
            json!({"counts":counts,"mediaBytes":media_bytes,"cacheBytes":cache_bytes,"logBytes":log_bytes+log_files,"estimatedBytes":media_bytes+cache_bytes+log_files+row_bytes,"freedBytes":freed,"fileFailures":failures}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(name: &str) -> (PathBuf, SqliteStore) {
        let root = std::env::temp_dir().join(format!(
            "kongjie-cleanup-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = SqliteStore::open(&root).unwrap();
        (root, store)
    }
    fn asset(store: &SqliteStore, bytes: &[u8], project: &str) -> String {
        let hash = sha1_hex(bytes)[..16].to_string();
        store.put("assets", &json!({"id":hash,"hash":hash,"projectId":project,"mime":"image/png","bytes":binary_marker(bytes),"thumb":binary_marker(b"thumb"),"preview":binary_marker(b"preview")})).unwrap();
        hash
    }
    fn count(store: &SqliteStore, table: &str) -> usize {
        store.query(table, &Map::new(), false, None).unwrap().len()
    }
    #[test]
    fn trash_deep_cleanup_removes_real_files_but_protects_shared_references() {
        let (root, store) = fixture("project");
        let own = asset(&store, b"owned image", "trash");
        let shared = asset(&store, b"shared image", "trash");
        let collected = asset(&store, b"collected image", "trash");
        store
            .put("projects", &json!({"id":"trash","deletedAt":1}))
            .unwrap();
        store.put("projects", &json!({"id":"live"})).unwrap();
        store
            .put("projects", &json!({"id":"other-deleted","deletedAt":2}))
            .unwrap();
        store.put("nodes",&json!({"id":"n","projectId":"trash","data":{"generationHistory":[{"assetHash":own}],"rows":[{"cells":{"c":{"assets":[{"assetHash":shared}]}}}]}})).unwrap();
        for table in [
            "runRecords",
            "snapshots",
            "referenceItems",
            "referenceUsages",
        ] {
            store
                .put(
                    table,
                    &json!({"id":table,"projectId":"trash","outputHashes":[own]}),
                )
                .unwrap();
        }
        store.put("snapshots",&json!({"id":"s","projectId":"other-deleted","nodes":[{"data":{"assetHash":shared}}]})).unwrap();
        store
            .put("assetLibrary", &json!({"id":"save","hash":collected}))
            .unwrap();
        let report = store
            .project_cleanup(&["trash".into(), "live".into()], true)
            .unwrap();
        assert_eq!(report["deletedProjects"], 1);
        assert_eq!(report["associatedAssets"], 3);
        assert_eq!(report["deletedAssets"], 1);
        assert!(store.asset_bytes(&own).is_ok());
        let result = store
            .project_cleanup(&["trash".into(), "live".into()], false)
            .unwrap();
        assert_eq!(result["deletedLogs"], 1);
        assert_eq!(result["deletedAssets"], 1);
        assert_eq!(result["fileFailures"], 0);
        assert_eq!(
            result["freedBytes"],
            b"owned image".len() + b"thumb".len() + b"preview".len()
        );
        for (kind, ext) in [("images", "png"), ("thumbs", "webp"), ("previews", "webp")] {
            assert!(!root
                .join("media")
                .join(kind)
                .join(&own[..2])
                .join(format!("{own}.{ext}"))
                .exists());
        }
        assert_eq!(count(&store, "projects"), 2);
        assert_eq!(count(&store, "runRecords"), 0);
        assert_eq!(count(&store, "nodes"), 0);
        assert_eq!(count(&store, "snapshots"), 1);
        assert_eq!(count(&store, "referenceItems"), 0);
        assert_eq!(count(&store, "referenceUsages"), 0);
        assert!(store.asset_bytes(&shared).is_ok());
        assert!(store.asset_thumb(&shared).is_ok());
        assert!(store.asset_bytes(&collected).is_ok());
        drop(store);
        let _ = fs::remove_dir_all(&root);
    }
    #[test]
    fn global_cleanup_whitelist_preserves_config_and_profiles_and_vacuums() {
        let (root, store) = fixture("global");
        let hash = asset(&store, b"media", "p");
        for table in TABLE_NAMES {
            if table != "assets" {
                store
                    .put(table, &json!({"id":"fixture","opaque":"preserve exactly"}))
                    .unwrap();
            }
        }
        for key in [
            "routing:strategy",
            "routing:policy:v1",
            "ui:modelDisplayNames",
            "web-channels-v1",
            "web-channel-accounts-v1",
            "workflow:entries:c",
            "recipe:c",
        ] {
            store
                .put("presets", &json!({"id":key,"opaque":"preserve exactly"}))
                .unwrap();
        }
        store
            .kv_put("qinghua.cred.fixture", &json!({"encrypted":"fixture"}))
            .unwrap();
        store.kv_put("unrelated", &json!(1)).unwrap();
        for folder in ["browser-profile", "browser-profiles/account"] {
            let path = root.join(folder);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("Cookies"), b"keep").unwrap();
        }
        fs::create_dir_all(root.join("logs")).unwrap();
        fs::write(root.join("logs/old.log"), vec![42; 4096]).unwrap();
        fs::write(root.join("media/orphan.tmp"), b"old cache").unwrap();
        let before = store.global_cleanup(true).unwrap();
        assert_eq!(before["counts"]["assets"], 1);
        assert_eq!(count(&store, "projects"), 1);
        let out = store.global_cleanup(false).unwrap();
        assert_eq!(out["fileFailures"], 0);
        assert_eq!(out["counts"]["projects"], 1);
        assert!(out["freedBytes"].as_u64().unwrap() > 0);
        assert!(store.asset_bytes(&hash).is_err());
        for table in TABLE_NAMES {
            if table == "presets" {
                assert_eq!(count(&store, table), 7);
            } else {
                assert_eq!(
                    count(&store, table),
                    usize::from(RETAIN_TABLES.contains(&table)),
                    "{table}"
                );
            }
        }
        assert_eq!(
            store.kv_get("qinghua.cred.fixture").unwrap(),
            json!({"encrypted":"fixture"})
        );
        assert_eq!(store.kv_get("unrelated").unwrap(), Value::Null);
        assert_eq!(
            fs::read(root.join("browser-profile/Cookies")).unwrap(),
            b"keep"
        );
        assert_eq!(
            fs::read(root.join("browser-profiles/account/Cookies")).unwrap(),
            b"keep"
        );
        assert!(!root.join("media/orphan.tmp").exists());
        assert!(!root.join("logs/old.log").exists());
        drop(store);
        let _ = fs::remove_dir_all(&root);
    }
}
