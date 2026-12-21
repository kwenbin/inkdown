use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProvider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    pub model: String,
}

fn default_confirm() -> bool { true }
fn default_font_scale() -> u32 { 100 }
fn default_max_versions() -> usize { 10 }

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FloatingPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FloatingSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub providers: Vec<AiProvider>,
    #[serde(default)]
    pub active_provider_id: Option<String>,
    #[serde(default = "default_confirm")]
    pub confirm_ai_edits: bool,
    #[serde(default = "default_font_scale")]
    pub font_scale: u32,
    #[serde(default = "default_max_versions")]
    pub max_versions: usize,
    #[serde(default)]
    pub ai_panel_open: bool,
    #[serde(default)]
    pub ai_floating: bool,
    #[serde(default)]
    pub ai_floating_position: Option<FloatingPosition>,
    #[serde(default)]
    pub ai_floating_size: Option<FloatingSize>,
    #[serde(default)]
    pub web_search_key: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            providers: Vec::new(),
            active_provider_id: None,
            confirm_ai_edits: true,
            font_scale: 100,
            max_versions: 10,
            ai_panel_open: false,
            ai_floating: false,
            ai_floating_position: None,
            ai_floating_size: None,
            web_search_key: String::new(),
        }
    }
}

fn settings_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app.path().app_config_dir()
        .map_err(|error| format!("无法定位设置目录：{error}"))?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建设置目录：{error}"))?;
    Ok(directory.join("settings.json"))
}

pub(crate) fn read_settings(app: &tauri::AppHandle) -> Result<AppSettings, String> {
    let path = settings_file(app)?;
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|error| format!("设置文件格式无效：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(error) => Err(format!("无法读取设置：{error}")),
    }
}

#[tauri::command]
pub fn load_app_settings(app: tauri::AppHandle) -> Result<AppSettings, String> {
    read_settings(&app)
}

#[tauri::command]
pub fn save_app_settings(app: tauri::AppHandle, mut settings: AppSettings) -> Result<(), String> {
    settings.font_scale = settings.font_scale.clamp(85, 130);
    settings.max_versions = settings.max_versions.clamp(1, 50);
    settings.providers.retain(|provider| !provider.id.trim().is_empty());
    if settings.active_provider_id.as_ref().is_some_and(|id| {
        !settings.providers.iter().any(|provider| &provider.id == id)
    }) {
        settings.active_provider_id = settings.providers.first().map(|provider| provider.id.clone());
    }
    let path = settings_file(&app)?;
    let serialized = serde_json::to_string_pretty(&settings)
        .map_err(|error| format!("无法序列化设置：{error}"))?;
    fs::write(&path, serialized).map_err(|error| format!("无法保存设置：{error}"))
}
