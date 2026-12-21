use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersion {
    pub id: String,
    pub document_path: String,
    pub name: String,
    pub content: String,
    pub created_at: u64,
    pub source: String,
}

fn now_millis() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn history_file(app: &tauri::AppHandle, document_path: &str) -> Result<PathBuf, String> {
    let directory = app.path().app_config_dir()
        .map_err(|error| format!("无法定位历史版本目录：{error}"))?
        .join("history");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建历史版本目录：{error}"))?;
    let mut hasher = DefaultHasher::new();
    document_path.replace('\\', "/").to_lowercase().hash(&mut hasher);
    Ok(directory.join(format!("{:016x}.json", hasher.finish())))
}

fn read_versions(app: &tauri::AppHandle, document_path: &str) -> Result<Vec<DocumentVersion>, String> {
    let path = history_file(app, document_path)?;
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|error| format!("历史版本格式无效：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(format!("无法读取历史版本：{error}")),
    }
}

fn write_versions(app: &tauri::AppHandle, document_path: &str, versions: &[DocumentVersion]) -> Result<(), String> {
    let path = history_file(app, document_path)?;
    let serialized = serde_json::to_string_pretty(versions)
        .map_err(|error| format!("无法序列化历史版本：{error}"))?;
    fs::write(path, serialized).map_err(|error| format!("无法保存历史版本：{error}"))
}

#[tauri::command]
pub fn list_document_versions(app: tauri::AppHandle, path: String) -> Result<Vec<DocumentVersion>, String> {
    let mut versions = read_versions(&app, &path)?;
    versions.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(versions)
}

#[tauri::command]
pub fn save_document_version(
    app: tauri::AppHandle,
    path: String,
    name: String,
    content: String,
    source: String,
    max_versions: usize,
) -> Result<(), String> {
    if path.trim().is_empty() { return Ok(()); }
    let mut versions = read_versions(&app, &path)?;
    if versions.first().is_some_and(|version| version.content == content) { return Ok(()); }
    versions.insert(0, DocumentVersion {
        id: format!("{}-{}", now_millis(), std::process::id()),
        document_path: path.clone(),
        name,
        content,
        created_at: now_millis(),
        source,
    });
    versions.truncate(max_versions.clamp(1, 50));
    write_versions(&app, &path, &versions)
}

#[tauri::command]
pub fn move_document_history(app: tauri::AppHandle, old_path: String, new_path: String) -> Result<(), String> {
    if old_path == new_path { return Ok(()); }
    let old_file = history_file(&app, &old_path)?;
    let mut versions = read_versions(&app, &new_path)?;
    let mut previous = read_versions(&app, &old_path)?;
    previous.iter_mut().for_each(|version| version.document_path = new_path.clone());
    previous.append(&mut versions);
    previous.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    write_versions(&app, &new_path, &previous)?;
    if old_file.is_file() { let _ = fs::remove_file(old_file); }
    Ok(())
}

#[tauri::command]
pub fn delete_document_version(app: tauri::AppHandle, path: String, id: String) -> Result<(), String> {
    let versions = read_versions(&app, &path)?;
    let remaining = versions.into_iter().filter(|version| version.id != id).collect::<Vec<_>>();
    write_versions(&app, &path, &remaining)
}
