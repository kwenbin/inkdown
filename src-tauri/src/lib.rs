use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::Manager;

const MAX_LIST_DEPTH: usize = 6;
const MAX_LIST_FILES: usize = 500;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarkdownDocument {
    path: String,
    name: String,
    content: String,
    size: u64,
    modified: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileMetadata {
    path: String,
    name: String,
    size: u64,
    modified: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    path: String,
    name: String,
    parent: String,
    size: u64,
    modified: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderContents {
    path: String,
    name: String,
    files: Vec<FileEntry>,
    truncated: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceRef {
    path: String,
    #[serde(default)]
    name: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceState {
    #[serde(default)]
    workspaces: Vec<WorkspaceRef>,
    #[serde(default)]
    active_workspace_path: Option<String>,
}

fn workspace_state_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法定位应用配置目录：{error}"))?;
    fs::create_dir_all(&config_dir).map_err(|error| format!("无法创建应用配置目录：{error}"))?;
    Ok(config_dir.join("workspaces.json"))
}

#[tauri::command]
fn load_workspace_state(app: tauri::AppHandle) -> Result<WorkspaceState, String> {
    let state_file = workspace_state_file(&app)?;
    match fs::read_to_string(&state_file) {
        Ok(raw) => serde_json::from_str(&raw)
            .map_err(|error| format!("工作区记录格式无效：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(WorkspaceState::default())
        }
        Err(error) => Err(format!("无法读取工作区记录：{error}")),
    }
}

#[tauri::command]
fn save_workspace_state(
    app: tauri::AppHandle,
    state: WorkspaceState,
) -> Result<(), String> {
    let state_file = workspace_state_file(&app)?;
    let serialized = serde_json::to_string_pretty(&state)
        .map_err(|error| format!("无法序列化工作区记录：{error}"))?;
    fs::write(&state_file, serialized.as_bytes())
        .map_err(|error| format!("无法保存工作区记录：{error}"))
}

fn validate_markdown_path(path: &Path) -> Result<(), String> {
    let is_markdown = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        })
        .unwrap_or(false);

    if is_markdown {
        Ok(())
    } else {
        Err("仅支持读取和保存 .md 或 .markdown 文件。".into())
    }
}

fn modified_timestamp(metadata: &fs::Metadata) -> Option<u64> {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名.md".into())
}

#[tauri::command]
fn read_markdown_file(path: String) -> Result<MarkdownDocument, String> {
    let file_path = PathBuf::from(&path);
    validate_markdown_path(&file_path)?;

    if !file_path.is_file() {
        return Err(format!("文件不存在或不可用：{path}"));
    }

    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取文件信息：{error}"))?;
    let bytes = fs::read(&file_path).map_err(|error| format!("无法读取文件：{error}"))?;
    let mut content = String::from_utf8(bytes).map_err(|_| "文件不是有效的 UTF-8 文本。".to_string())?;

    if content.starts_with('\u{feff}') {
        content.remove(0);
    }

    Ok(MarkdownDocument {
        path,
        name: file_name(&file_path),
        content,
        size: metadata.len(),
        modified: modified_timestamp(&metadata),
    })
}

#[tauri::command]
fn write_markdown_file(path: String, content: String) -> Result<FileMetadata, String> {
    let file_path = PathBuf::from(&path);
    validate_markdown_file_path(&file_path)?;

    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
        }
    }

    fs::write(&file_path, content.as_bytes()).map_err(|error| format!("保存文件失败：{error}"))?;
    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取保存结果：{error}"))?;

    Ok(FileMetadata {
        path,
        name: file_name(&file_path),
        size: metadata.len(),
        modified: modified_timestamp(&metadata),
    })
}

fn validate_markdown_file_path(path: &Path) -> Result<(), String> {
    validate_markdown_path(path)?;
    if path.file_name().is_none() {
        return Err("请选择有效的文件名。".into());
    }
    Ok(())
}

#[tauri::command]
fn write_pdf_file(path: String, bytes: Vec<u8>) -> Result<FileMetadata, String> {
    let file_path = PathBuf::from(&path);
    let is_pdf = file_path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf || file_path.file_name().is_none() {
        return Err("请选择有效的 .pdf 文件名。".into());
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err("导出的 PDF 数据无效。".into());
    }

    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
        }
    }

    fs::write(&file_path, &bytes).map_err(|error| format!("保存 PDF 失败：{error}"))?;
    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取保存结果：{error}"))?;
    Ok(FileMetadata {
        path,
        name: file_name(&file_path),
        size: metadata.len(),
        modified: modified_timestamp(&metadata),
    })
}

#[tauri::command]
fn list_markdown_files(path: String) -> Result<FolderContents, String> {
    let folder_path = PathBuf::from(&path);
    if !folder_path.is_dir() {
        return Err(format!("文件夹不存在或不可用：{path}"));
    }

    let root = folder_path;
    let mut files = Vec::new();
    let mut truncated = false;
    collect_markdown_files(&root, &root, 0, &mut files, &mut truncated)?;

    files.sort_by(|left, right| {
        left.parent
            .cmp(&right.parent)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });

    Ok(FolderContents {
        path: root.to_string_lossy().into_owned(),
        name: file_name(&root),
        files,
        truncated,
    })
}

fn collect_markdown_files(
    root: &Path,
    directory: &Path,
    depth: usize,
    files: &mut Vec<FileEntry>,
    truncated: &mut bool,
) -> Result<(), String> {
    if depth > MAX_LIST_DEPTH || files.len() >= MAX_LIST_FILES {
        *truncated = true;
        return Ok(());
    }

    let entries = fs::read_dir(directory).map_err(|error| {
        format!("无法读取文件夹 {}：{error}", directory.to_string_lossy())
    })?;

    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        let name = entry.file_name().to_string_lossy().into_owned();

        if file_type.is_symlink() || name.starts_with('.') {
            continue;
        }

        if file_type.is_dir() {
            if matches!(name.as_str(), "node_modules" | "target" | "dist" | "build") {
                continue;
            }
            collect_markdown_files(root, &path, depth + 1, files, truncated)?;
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .map(|extension| {
                    extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
                })
                .unwrap_or(false)
        {
            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            let parent = path
                .parent()
                .and_then(|value| value.strip_prefix(root).ok())
                .map(|value| value.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            files.push(FileEntry {
                path: path.to_string_lossy().into_owned(),
                name,
                parent,
                size: metadata.len(),
                modified: modified_timestamp(&metadata),
            });

            if files.len() >= MAX_LIST_FILES {
                *truncated = true;
                break;
            }
        }
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_markdown_file,
            write_markdown_file,
            write_pdf_file,
            list_markdown_files,
            load_workspace_state,
            save_workspace_state
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkdown");
}
