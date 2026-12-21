use crate::settings::{read_settings, AiProvider};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompletion {
    content: String,
    tool_calls: Vec<AiToolCall>,
    prompt_tokens: u64,
}

fn endpoint(base_url: &str, path: &str) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("请先填写 AI 接口地址。".into());
    }
    let url = reqwest::Url::parse(base).map_err(|_| "AI 接口地址无效。".to_string())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("为保护 API Key，仅支持 HTTPS；本机服务可使用 HTTP。".into());
    }
    Ok(format!("{base}/{path}"))
}

fn client(seconds: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(seconds))
        .build()
        .map_err(|error| format!("无法创建网络请求：{error}"))
}

fn authorize(request: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
    if key.trim().is_empty() { request } else { request.bearer_auth(key.trim()) }
}

async fn response_body(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let body = response.text().await.map_err(|error| format!("读取 AI 响应失败：{error}"))?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&body).ok()
            .and_then(|value| value.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| body.chars().take(500).collect());
        return Err(format!("AI 服务返回 HTTP {}：{}", status.as_u16(), detail));
    }
    serde_json::from_str(&body).map_err(|error| format!("AI 服务返回了无效 JSON：{error}"))
}

fn active_provider(app: &tauri::AppHandle) -> Result<AiProvider, String> {
    let settings = read_settings(app)?;
    let provider = settings.active_provider_id.as_ref()
        .and_then(|id| settings.providers.iter().find(|provider| &provider.id == id))
        .or_else(|| settings.providers.first())
        .cloned()
        .ok_or_else(|| "尚未配置 AI 服务，请先打开右上角设置。".to_string())?;
    if provider.model.trim().is_empty() {
        return Err("当前 AI 服务还没有填写模型名称。".into());
    }
    Ok(provider)
}

#[tauri::command]
pub async fn fetch_ai_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    let request = authorize(client(30)?.get(endpoint(&base_url, "models")?), &api_key);
    let root = response_body(request.send().await.map_err(|error| format!("连接 AI 服务失败：{error}"))?).await?;
    let mut models = root.get("data").and_then(Value::as_array)
        .ok_or_else(|| "服务已连接，但响应中没有 models 列表。".to_string())?
        .iter().filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_owned))
        .collect::<Vec<_>>();
    models.sort();
    models.dedup();
    Ok(models)
}

#[tauri::command]
pub async fn ai_completion(
    app: tauri::AppHandle,
    messages: Vec<Value>,
    tools: Vec<Value>,
) -> Result<AiCompletion, String> {
    let provider = active_provider(&app)?;
    let mut payload = json!({
        "model": provider.model.trim(),
        "messages": messages,
        "temperature": 0.3,
        "stream": false,
    });
    if !tools.is_empty() {
        payload["tools"] = Value::Array(tools);
        payload["tool_choice"] = Value::String("auto".into());
    }
    let request = authorize(client(180)?.post(endpoint(&provider.base_url, "chat/completions")?), &provider.api_key)
        .json(&payload);
    let root = response_body(request.send().await.map_err(|error| format!("AI 请求失败：{error}"))?).await?;
    let message = root.pointer("/choices/0/message")
        .ok_or_else(|| "AI 响应中没有有效消息。".to_string())?;
    let content = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
    let tool_calls = message.get("tool_calls").and_then(Value::as_array)
        .map(|calls| calls.iter().enumerate().filter_map(|(index, call)| {
            let function = call.get("function")?;
            Some(AiToolCall {
                id: call.get("id").and_then(Value::as_str).unwrap_or("").to_string()
                    .pipe_if_empty(format!("call_{index}")),
                name: function.get("name").and_then(Value::as_str)?.to_string(),
                arguments: function.get("arguments").and_then(Value::as_str).unwrap_or("{}").to_string(),
            })
        }).collect()).unwrap_or_default();
    let prompt_tokens = root.pointer("/usage/prompt_tokens").and_then(Value::as_u64).unwrap_or(0);
    Ok(AiCompletion { content, tool_calls, prompt_tokens })
}

trait PipeIfEmpty {
    fn pipe_if_empty(self, fallback: String) -> String;
}
impl PipeIfEmpty for String {
    fn pipe_if_empty(self, fallback: String) -> String {
        if self.is_empty() { fallback } else { self }
    }
}
