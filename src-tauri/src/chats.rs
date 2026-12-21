use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

type ChatStore = HashMap<String, Vec<Value>>;

fn chat_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app.path().app_config_dir()
        .map_err(|error| format!("无法定位 AI 对话目录：{error}"))?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建 AI 对话目录：{error}"))?;
    Ok(directory.join("ai-chats.json"))
}

fn read_store(app: &tauri::AppHandle) -> Result<ChatStore, String> {
    let path = chat_file(app)?;
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|error| format!("AI 对话记录格式无效：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(ChatStore::new()),
        Err(error) => Err(format!("无法读取 AI 对话记录：{error}")),
    }
}

fn write_store(app: &tauri::AppHandle, store: &ChatStore) -> Result<(), String> {
    let serialized = serde_json::to_string(store).map_err(|error| format!("无法序列化 AI 对话：{error}"))?;
    fs::write(chat_file(app)?, serialized).map_err(|error| format!("无法保存 AI 对话：{error}"))
}

#[tauri::command]
pub fn load_ai_chat(app: tauri::AppHandle, path: String) -> Result<Vec<Value>, String> {
    let mut store = read_store(&app)?;
    Ok(store.remove(&path).unwrap_or_default())
}

#[tauri::command]
pub fn save_ai_chat(app: tauri::AppHandle, path: String, messages: Vec<Value>) -> Result<(), String> {
    if path.trim().is_empty() { return Ok(()); }
    let mut store = read_store(&app)?;
    let start = messages.len().saturating_sub(80);
    let trimmed = messages.into_iter().skip(start).collect::<Vec<_>>();
    if trimmed.is_empty() { store.remove(&path); } else { store.insert(path, trimmed); }
    write_store(&app, &store)
}

#[tauri::command]
pub fn delete_ai_chat(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let mut store = read_store(&app)?;
    if store.remove(&path).is_some() { write_store(&app, &store)?; }
    Ok(())
}

#[tauri::command]
pub fn move_ai_chat(app: tauri::AppHandle, old_path: String, new_path: String) -> Result<(), String> {
    if old_path == new_path { return Ok(()); }
    let mut store = read_store(&app)?;
    let Some(old_messages) = store.remove(&old_path) else { return Ok(()); };
    let new_messages = store.remove(&new_path).unwrap_or_default();
    let mut merged = old_messages;
    for message in new_messages {
        if !merged.contains(&message) { merged.push(message); }
    }
    let start = merged.len().saturating_sub(80);
    store.insert(new_path, merged.into_iter().skip(start).collect());
    write_store(&app, &store)
}
