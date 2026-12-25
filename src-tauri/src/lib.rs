mod ai;
mod chats;
mod history;
mod settings;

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalImageAsset {
    path: String,
    name: String,
    mime: String,
    data_url: String,
    bytes: u64,
}

#[tauri::command]
fn read_local_image(image_path: String, base_path: Option<String>) -> Result<LocalImageAsset, String> {
    use base64::Engine;
    let raw = image_path.trim();
    if raw.is_empty() {
        return Err("图片路径为空。".into());
    }
    let candidate = PathBuf::from(raw);
    let file_path = if candidate.is_absolute() {
        candidate
    } else {
        let parent = base_path
            .as_deref()
            .and_then(|value| Path::new(value).parent())
            .map(Path::to_path_buf)
            .unwrap_or_default();
        parent.join(candidate)
    };
    let extension = file_path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return Err("仅支持 png、jpg、jpeg、gif、webp、bmp、svg、ico、avif 图片。".into()),
    };
    if !file_path.is_file() {
        return Err(format!("找不到图片：{}", file_path.to_string_lossy()));
    }
    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取图片信息：{error}"))?;
    if metadata.len() > 30 * 1024 * 1024 {
        return Err("图片超过 30 MB，已取消加载。".into());
    }
    let bytes = fs::read(&file_path).map_err(|error| format!("无法读取图片：{error}"))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{mime};base64,{encoded}");
    Ok(LocalImageAsset {
        path: file_path.to_string_lossy().into_owned(),
        name: file_name(&file_path),
        mime: mime.into(),
        data_url,
        bytes: metadata.len(),
    })
}

#[tauri::command]
fn write_export_html(path: String, content: String) -> Result<FileMetadata, String> {
    let file_path = PathBuf::from(&path);
    let is_html = file_path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case("html") || value.eq_ignore_ascii_case("htm"))
        .unwrap_or(false);
    if !is_html || file_path.file_name().is_none() {
        return Err("请选择有效的 .html 文件名。".into());
    }
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
        }
    }
    fs::write(&file_path, content.as_bytes()).map_err(|error| format!("保存 HTML 失败：{error}"))?;
    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取导出结果：{error}"))?;
    Ok(FileMetadata { path, name: file_name(&file_path), size: metadata.len(), modified: modified_timestamp(&metadata) })
}

#[tauri::command]
fn write_export_png(path: String, png_base64: String) -> Result<FileMetadata, String> {
    use base64::Engine;
    let file_path = PathBuf::from(&path);
    let is_png = file_path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case("png"))
        .unwrap_or(false);
    if !is_png || file_path.file_name().is_none() {
        return Err("请选择有效的 .png 文件名。".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|_| "导出的图片数据无效。".to_string())?;
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Err("导出的长图不是有效的 PNG 文件。".into());
    }
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
        }
    }
    fs::write(&file_path, &bytes).map_err(|error| format!("保存长图失败：{error}"))?;
    let metadata = fs::metadata(&file_path).map_err(|error| format!("无法读取导出结果：{error}"))?;
    Ok(FileMetadata { path, name: file_name(&file_path), size: metadata.len(), modified: modified_timestamp(&metadata) })
}

#[tauri::command]
fn remove_replaced_markdown_file(old_path: String, new_path: String) -> Result<(), String> {
    let old_file = PathBuf::from(&old_path);
    let new_file = PathBuf::from(&new_path);
    validate_markdown_file_path(&old_file)?;
    validate_markdown_file_path(&new_file)?;
    if normalize_for_compare(&old_file) == normalize_for_compare(&new_file) {
        return Ok(());
    }
    if !new_file.is_file() {
        return Err("新文件尚未保存成功，不能移除旧文件。".into());
    }
    let old_parent = old_file.parent().map(normalize_for_compare).unwrap_or_default();
    let new_parent = new_file.parent().map(normalize_for_compare).unwrap_or_default();
    if old_parent != new_parent || !old_file.is_file() {
        return Err("仅允许替换同一文件夹中已另存成功的 Markdown 文件。".into());
    }
    fs::remove_file(&old_file).map_err(|error| format!("新文件已保存，但移除旧文件名失败：{error}"))
}

fn normalize_for_compare(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase()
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
fn write_markdown_file(path: String, content: String, create_new: Option<bool>) -> Result<FileMetadata, String> {
    let file_path = PathBuf::from(&path);
    validate_markdown_file_path(&file_path)?;

    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
        }
    }

    if create_new.unwrap_or(false) {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file_path)
            .map_err(|error| {
                if error.kind() == std::io::ErrorKind::AlreadyExists {
                    "目标文件名已存在，请更换文件名后再保存。".to_string()
                } else {
                    format!("保存文件失败：{error}")
                }
            })?;
        file.write_all(content.as_bytes()).map_err(|error| format!("写入文件失败：{error}"))?;
        file.sync_all().map_err(|error| format!("同步文件失败：{error}"))?;
    } else {
        fs::write(&file_path, content.as_bytes()).map_err(|error| format!("保存文件失败：{error}"))?;
    }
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

#[cfg(windows)]
async fn export_pdf_with_webview2(
    window: &tauri::WebviewWindow,
    output_path: &Path,
) -> Result<(), String> {
    use std::sync::mpsc;
    use std::time::Duration;
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7},
        PrintToPdfCompletedHandler,
    };
    use windows::core::{HSTRING, Interface};

    let output = output_path.to_string_lossy().into_owned();
    let (sender, receiver) = mpsc::channel::<Result<(), String>>();
    let sender_for_call = sender.clone();

    window
        .with_webview(move |webview| {
            let result = (|| -> Result<(), String> {
                unsafe {
                    let environment: ICoreWebView2Environment6 = webview
                        .environment()
                        .cast()
                        .map_err(|error| format!("当前 WebView2 版本不支持原生 PDF 导出：{error}"))?;
                    let settings = environment
                        .CreatePrintSettings()
                        .map_err(|error| format!("无法创建打印设置：{error}"))?;

                    settings
                        .SetPageWidth(210.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 页面宽度：{error}"))?;
                    settings
                        .SetPageHeight(297.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 页面高度：{error}"))?;
                    settings
                        .SetMarginTop(18.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 上边距：{error}"))?;
                    settings
                        .SetMarginBottom(18.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 下边距：{error}"))?;
                    settings
                        .SetMarginLeft(15.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 左边距：{error}"))?;
                    settings
                        .SetMarginRight(15.0 / 25.4)
                        .map_err(|error| format!("无法设置 PDF 右边距：{error}"))?;
                    settings
                        .SetScaleFactor(1.0)
                        .map_err(|error| format!("无法设置 PDF 缩放比例：{error}"))?;
                    settings
                        .SetShouldPrintBackgrounds(true)
                        .map_err(|error| format!("无法启用 PDF 背景打印：{error}"))?;
                    settings
                        .SetShouldPrintHeaderAndFooter(false)
                        .map_err(|error| format!("无法关闭 PDF 页眉页脚：{error}"))?;

                    let core = webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|error| format!("无法访问 WebView2 内核：{error}"))?;
                    let core7: ICoreWebView2_7 = core
                        .cast()
                        .map_err(|error| format!("当前 WebView2 缺少 PrintToPdf 接口：{error}"))?;

                    let output_wide = HSTRING::from(output.as_str());
                    let completion_sender = sender_for_call.clone();
                    let handler = PrintToPdfCompletedHandler::create(Box::new(
                        move |result_code, success| {
                            let outcome = if result_code.is_ok() && success {
                                Ok(())
                            } else {
                                Err(format!(
                                    "WebView2 未能完成 PDF 导出：{result_code:?}"
                                ))
                            };
                            let _ = completion_sender.send(outcome);
                            Ok(())
                        },
                    ));

                    core7
                        .PrintToPdf(&output_wide, &settings, &handler)
                        .map_err(|error| format!("无法启动原生 PDF 导出：{error}"))?;
                }
                Ok(())
            })();

            if let Err(error) = result {
                let _ = sender_for_call.send(Err(error));
            }
        })
        .map_err(|error| format!("无法访问应用窗口：{error}"))?;

    let waiting = tauri::async_runtime::spawn_blocking(move || {
        receiver.recv_timeout(Duration::from_secs(120))
    })
    .await
    .map_err(|error| format!("等待 PDF 导出任务失败：{error}"))?;

    match waiting {
        Ok(result) => result,
        Err(_) => Err("生成 PDF 超时，请重试。".into()),
    }
}

#[cfg(not(windows))]
async fn export_pdf_with_webview2(
    _window: &tauri::WebviewWindow,
    _output_path: &Path,
) -> Result<(), String> {
    Err("原生 PDF 导出目前仅支持 Windows WebView2。".into())
}

#[tauri::command]
async fn export_webview_pdf(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<FileMetadata, String> {
    let selected_path = PathBuf::from(&path);
    let is_pdf = selected_path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf || selected_path.file_name().is_none() {
        return Err("请选择有效的 .pdf 文件名。".into());
    }

    let absolute_path = std::path::absolute(&selected_path)
        .map_err(|error| format!("无法解析 PDF 保存路径：{error}"))?;
    let parent = absolute_path
        .parent()
        .ok_or_else(|| "请选择有效的 PDF 保存目录。".to_string())?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|error| format!("无法创建目标文件夹：{error}"))?;
    }

    let stem = absolute_path
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document".into());
    let temporary_path = parent.join(format!(
        ".{stem}.{}.inkdown-export.tmp.pdf",
        std::process::id()
    ));
    let _ = fs::remove_file(&temporary_path);

    if let Err(error) = export_pdf_with_webview2(&window, &temporary_path).await {
        let _ = fs::remove_file(&temporary_path);
        return Err(error);
    }

    if !temporary_path.is_file() {
        return Err("WebView2 未生成 PDF 输出文件。".into());
    }
    if let Err(error) = fs::rename(&temporary_path, &absolute_path) {
        let _ = fs::remove_file(&temporary_path);
        return Err(format!("无法写入目标 PDF 文件：{error}"));
    }

    let metadata = fs::metadata(&absolute_path)
        .map_err(|error| format!("无法读取 PDF 保存结果：{error}"))?;
    Ok(FileMetadata {
        path,
        name: file_name(&selected_path),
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
            read_local_image,
            write_export_html,
            write_export_png,
            export_webview_pdf,
            list_markdown_files,
            load_workspace_state,
            save_workspace_state,
            settings::load_app_settings,
            settings::save_app_settings,
            ai::fetch_ai_models,
            ai::ai_completion_stream,
            ai::web_search,
            ai::web_fetch,
            remove_replaced_markdown_file,
            history::list_document_versions,
            history::save_document_version,
            history::move_document_history,
            history::delete_document_version,
            chats::load_ai_chat,
            chats::save_ai_chat,
            chats::delete_ai_chat,
            chats::move_ai_chat
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkdown");
}
