use crate::settings::{read_settings, AiProvider};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;
use tauri::ipc::Channel;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompletion {
    content: String,
    tool_calls: Vec<AiToolCall>,
    prompt_tokens: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEvent {
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    completion: Option<AiCompletion>,
}

impl AiStreamEvent {
    fn delta(kind: &str, text: String) -> Self {
        Self { kind: kind.into(), delta: Some(text), reasoning: None, completion: None }
    }
    fn reasoning(text: String) -> Self {
        Self { kind: "reasoning".into(), delta: None, reasoning: Some(text), completion: None }
    }
    fn done(completion: AiCompletion) -> Self {
        Self { kind: "done".into(), delta: None, reasoning: None, completion: Some(completion) }
    }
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

fn error_detail(body: &str) -> String {
    serde_json::from_str::<Value>(body).ok()
        .and_then(|value| value.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| body.chars().take(500).collect())
}

async fn response_body(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let body = response.text().await.map_err(|error| format!("读取 AI 响应失败：{error}"))?;
    if !status.is_success() {
        return Err(format!("AI 服务返回 HTTP {}：{}", status.as_u16(), error_detail(&body)));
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

#[derive(Default)]
struct PartialToolCall {
    id: String,
    name: String,
    arguments: String,
}

#[derive(Default)]
struct StreamingState {
    content: String,
    reasoning: String,
    calls: BTreeMap<u64, PartialToolCall>,
    prompt_tokens: u64,
}

impl StreamingState {
    fn consume(&mut self, value: &Value, emit: bool, on_event: &Channel<AiStreamEvent>) -> Result<bool, String> {
        if let Some(tokens) = value.pointer("/usage/prompt_tokens").and_then(Value::as_u64) {
            self.prompt_tokens = tokens;
        }
        let Some(delta) = value.pointer("/choices/0/delta") else {
            return Ok(false);
        };
        if let Some(content) = delta.get("content").and_then(Value::as_str) {
            if !content.is_empty() {
                self.content.push_str(content);
                if emit {
                    on_event.send(AiStreamEvent::delta("delta", content.into()))
                        .map_err(|error| format!("发送流式内容失败：{error}"))?;
                }
            }
        }
        if let Some(reasoning) = delta.get("reasoning_content").and_then(Value::as_str)
            .or_else(|| delta.get("reasoning").and_then(Value::as_str))
        {
            if !reasoning.is_empty() {
                self.reasoning.push_str(reasoning);
                if emit {
                    on_event.send(AiStreamEvent::reasoning(reasoning.into()))
                        .map_err(|error| format!("发送思考内容失败：{error}"))?;
                }
            }
        }
        if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
            for (fallback, call) in calls.iter().enumerate() {
                let index = call.get("index").and_then(Value::as_u64).unwrap_or(fallback as u64);
                let entry = self.calls.entry(index).or_default();
                if let Some(id) = call.get("id").and_then(Value::as_str) {
                    if !id.is_empty() { entry.id = id.to_string(); }
                }
                if let Some(function) = call.get("function") {
                    if let Some(name) = function.get("name").and_then(Value::as_str) {
                        if !name.is_empty() { entry.name.push_str(name); }
                    }
                    if let Some(arguments) = function.get("arguments").and_then(Value::as_str) {
                        entry.arguments.push_str(arguments);
                    }
                }
            }
            return Ok(true);
        }
        Ok(false)
    }

    fn finish(self) -> AiCompletion {
        let tool_calls = self.calls.into_values().enumerate().filter_map(|(index, call)| {
            let name = if call.name.is_empty() { "unknown".into() } else { call.name };
            let id = if call.id.is_empty() { format!("call_{index}") } else { call.id };
            Some(AiToolCall { id, name, arguments: if call.arguments.is_empty() { "{}".into() } else { call.arguments } })
        }).collect();
        AiCompletion { content: self.content, tool_calls, prompt_tokens: self.prompt_tokens }
    }
}

#[tauri::command]
pub async fn ai_completion_stream(
    app: tauri::AppHandle,
    messages: Vec<Value>,
    tools: Vec<Value>,
    thinking: bool,
    on_event: Channel<AiStreamEvent>,
) -> Result<(), String> {
    let provider = active_provider(&app)?;
    let mut payload = json!({
        "model": provider.model.trim(),
        "messages": messages,
        "temperature": 0.3,
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if !tools.is_empty() {
        payload["tools"] = Value::Array(tools);
        payload["tool_choice"] = Value::String("auto".into());
    }
    if thinking {
        // DeepSeek's OpenAI-compatible switch for enabling thinking.
        payload["thinking"] = json!({ "type": "enabled" });
    } else {
        // There is no unified "disable thinking" field across OpenAI-compatible
        // servers, so cover the known implementations; these three fields are
        // sent only when thinking is off.
        payload["enable_thinking"] = json!(false);
        payload["chat_template_kwargs"] = json!({ "enable_thinking": false });
        payload["reasoning_effort"] = json!("none");
    }
    let request = authorize(client(180)?.post(endpoint(&provider.base_url, "chat/completions")?), &provider.api_key)
        .header("Accept", "text/event-stream")
        .json(&payload);
    let response = request.send().await.map_err(|error| format!("AI 请求失败：{error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("AI 服务返回 HTTP {}：{}", status.as_u16(), error_detail(&body)));
    }

    let is_sse = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok()).is_some_and(|value| value.to_lowercase().contains("text/event-stream"));
    if !is_sse {
        let body = response.text().await.map_err(|error| format!("读取 AI 响应失败：{error}"))?;
        let root: Value = serde_json::from_str(&body).map_err(|error| format!("AI 服务返回了无效响应：{error}"))?;
        let message = root.pointer("/choices/0/message").ok_or_else(|| "AI 响应中没有有效消息。".to_string())?;
        let mut state = StreamingState::default();
        state.prompt_tokens = root.pointer("/usage/prompt_tokens").and_then(Value::as_u64).unwrap_or(0);
        state.content = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
        if let Some(text) = message.get("reasoning_content").and_then(Value::as_str) {
            state.reasoning = text.to_string();
            if !text.is_empty() { let _ = on_event.send(AiStreamEvent::reasoning(text.into())); }
        }
        if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
            for (index, call) in calls.iter().enumerate() {
                let function = call.get("function");
                state.calls.insert(index as u64, PartialToolCall {
                    id: call.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
                    name: function.and_then(|item| item.get("name")).and_then(Value::as_str).unwrap_or("").to_string(),
                    arguments: function.and_then(|item| item.get("arguments")).and_then(Value::as_str).unwrap_or("{}").to_string(),
                });
            }
        }
        if !state.content.is_empty() { let _ = on_event.send(AiStreamEvent::delta("delta", state.content.clone())); }
        let completion = state.finish();
        on_event.send(AiStreamEvent::done(completion)).map_err(|error| format!("发送完成事件失败：{error}"))?;
        return Ok(());
    }

    let mut stream = response.bytes_stream();
    let mut buffer = Vec::<u8>::new();
    let mut state = StreamingState::default();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|error| format!("读取流式响应中断：{error}"))?;
        buffer.extend_from_slice(&bytes);
        while let Some(position) = buffer.iter().position(|byte| *byte == b'\n') {
            let line = String::from_utf8_lossy(&buffer[..position]).trim().to_string();
            buffer.drain(..=position);
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if data.is_empty() || data == "[DONE]" { continue; }
                if let Ok(value) = serde_json::from_str::<Value>(data) {
                    if let Some(error) = value.get("error") {
                        let detail = error.get("message").and_then(Value::as_str).unwrap_or("未知错误");
                        return Err(format!("AI 流式响应错误：{detail}"));
                    }
                    state.consume(&value, true, &on_event)?;
                }
            }
        }
    }
    let completion = state.finish();
    on_event.send(AiStreamEvent::done(completion)).map_err(|error| format!("发送完成事件失败：{error}"))?;
    Ok(())
}

async fn post_web(request: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = request.send().await.map_err(|error| format!("联网请求失败：{error}"))?;
    let status = response.status();
    let body = response.text().await.map_err(|error| format!("读取联网响应失败：{error}"))?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&body).ok()
            .and_then(|value| value.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| body.chars().take(300).collect());
        let hint = match status.as_u16() {
            401 => "API Key 无效", 402 => "余额不足", 403 => "请求被拒绝",
            429 => "请求过于频繁", 404 => "未获取到内容", _ => "服务暂时不可用",
        };
        return Err(format!("联网服务{}（{}）：{}", hint, status.as_u16(), detail));
    }
    serde_json::from_str(&body).map_err(|error| format!("联网服务返回无效 JSON：{error}"))
}

fn web_key(app: &tauri::AppHandle) -> Result<String, String> {
    let settings = read_settings(app)?;
    if !settings.web_search_key.trim().is_empty() {
        return Ok(settings.web_search_key.trim().to_string());
    }
    let is_deepseek = |provider: &AiProvider| provider.base_url.to_lowercase().contains("deepseek") && !provider.api_key.trim().is_empty();
    let active_same = settings.active_provider_id.as_ref()
        .and_then(|id| settings.providers.iter().find(|provider| &provider.id == id))
        .filter(|provider| is_deepseek(provider));
    let provider = active_same
        .or_else(|| settings.providers.iter().find(|provider| is_deepseek(provider)))
        .ok_or_else(|| "联网搜索需要使用 DeepSeek 接口。当前没有可用的 DeepSeek 供应商，请在设置中填写联网搜索专用 DeepSeek API Key。".to_string())?;
    Ok(provider.api_key.trim().to_string())
}

#[tauri::command]
pub async fn web_search(app: tauri::AppHandle, query: String, count: usize) -> Result<String, String> {
    let key = web_key(&app)?;
    let body = json!({ "query": query.trim(), "count": count.clamp(1, 50) });
    let root = post_web(authorize(client(60)?.post("https://api.deepseek.com/v1/tools/search"), &key).json(&body)).await?;
    let results = root.get("results").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    if results.is_empty() { return Ok("没有搜索到结果。".into()); }
    let mut output = format!("搜索「{}」返回 {} 条结果：\n", query.trim(), results.len());
    for (index, item) in results.iter().take(count).enumerate() {
        let field = |name: &str| item.get(name).and_then(Value::as_str).unwrap_or("").trim();
        output.push_str(&format!("{}. {}\n   {}\n", index + 1, field("title"), field("url")));
        let date = field("date");
        if !date.is_empty() { output.push_str(&format!("   日期：{date}\n")); }
        let summary = field("summary");
        let snippet = field("snippet");
        let description = if !summary.is_empty() { summary } else { snippet };
        if !description.is_empty() { output.push_str(&format!("   摘要：{}\n", description.chars().take(500).collect::<String>())); }
    }
    output.push_str("需要正文时调用 web_fetch(url)。");
    Ok(output)
}

#[tauri::command]
pub async fn web_fetch(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("url 必须以 http:// 或 https:// 开头。".into());
    }
    let key = web_key(&app)?;
    let root = post_web(authorize(client(70)?.post("https://api.deepseek.com/v1/tools/fetch"), &key).json(&json!({ "url": url }))).await?;
    let title = root.get("title").and_then(Value::as_str).unwrap_or("").trim();
    let content = root.get("content").and_then(Value::as_str).unwrap_or("").trim();
    if content.is_empty() { return Ok(format!("未获取到网页正文：{url}")); }
    Ok(format!("标题：{}\n\n{}", title, content.chars().take(8000).collect::<String>()))
}
