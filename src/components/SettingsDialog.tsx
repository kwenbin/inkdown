import { invoke } from "@tauri-apps/api/core";
import { Bot, Check, ChevronDown, LoaderCircle, Plus, Settings2, Trash2, X } from "lucide-react";
import { useState, type CSSProperties } from "react";
import type { AiProvider, AppSettings } from "../types";
import { MarkdownPreview } from "./MarkdownPreview";

interface SettingsDialogProps {
  settings: AppSettings;
  onSave: (settings: AppSettings) => Promise<void>;
  onClose: () => void;
}

const emptyProvider = (): AiProvider => ({
  id: crypto.randomUUID(), name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", apiKey: "", model: "deepseek-chat",
});

export function SettingsDialog({ settings, onSave, onClose }: SettingsDialogProps) {
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const active = draft.providers.find((provider) => provider.id === draft.activeProviderId) ?? draft.providers[0];
  const editing = draft.providers.find((provider) => provider.id === editingId);

  const updateProvider = (id: string, patch: Partial<AiProvider>) => {
    setDraft((current) => ({ ...current, providers: current.providers.map((provider) => provider.id === id ? { ...provider, ...patch } : provider) }));
  };
  const addProvider = () => {
    const provider = emptyProvider();
    setDraft((current) => ({ ...current, providers: [...current.providers, provider], activeProviderId: current.activeProviderId ?? provider.id }));
    setEditingId(provider.id);
    setModels([]);
    setMessage("");
  };
  const removeProvider = (id: string) => {
    setDraft((current) => {
      const providers = current.providers.filter((provider) => provider.id !== id);
      return { ...current, providers, activeProviderId: current.activeProviderId === id ? providers[0]?.id ?? null : current.activeProviderId };
    });
    if (editingId === id) setEditingId(null);
  };
  const fetchModels = async (provider: AiProvider) => {
    setTesting(true); setMessage(""); setModels([]);
    try {
      const result = await invoke<string[]>("fetch_ai_models", { baseUrl: provider.baseUrl, apiKey: provider.apiKey });
      setModels(result);
      if (!provider.model && result[0]) updateProvider(provider.id, { model: result[0] });
      setMessage(`连接成功，找到 ${result.length} 个模型。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setTesting(false); }
  };
  const save = async () => {
    setSaving(true); setMessage("");
    try { await onSave(draft); onClose(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setSaving(false); }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="settings-header">
          <div className="settings-title-icon"><Settings2 size={20} /></div>
          <div><span>INKDOWN PREFERENCES</span><h2 id="settings-title">设置</h2></div>
          <button onClick={onClose} aria-label="关闭设置"><X size={19} /></button>
        </header>
        <div className="settings-scroll">
          <section className="settings-section">
            <div className="settings-section-title"><Bot size={16} /><div><h3>AI 协作服务</h3><p>支持 DeepSeek、OpenAI 及其他 OpenAI 兼容接口</p></div></div>
            {draft.providers.length === 0 && <div className="settings-empty">尚未添加服务。添加后即可在右侧 AI 面板中阅读和修改文档。</div>}
            <div className="provider-list">
              {draft.providers.map((provider) => (
                <div className={`provider-card ${active?.id === provider.id ? "active" : ""}`} key={provider.id}>
                  <div className="provider-row">
                    <button className="provider-select" onClick={() => setDraft((current) => ({ ...current, activeProviderId: provider.id }))} title="设为当前服务">
                      <span className="provider-radio">{active?.id === provider.id && <i />}</span>
                      <span><strong>{provider.name || "未命名服务"}</strong><small>{provider.model || "未填写模型"}</small></span>
                    </button>
                    {active?.id === provider.id && <span className="provider-active">使用中</span>}
                    <button className="icon-button" onClick={() => { setEditingId(editingId === provider.id ? null : provider.id); setModels([]); setMessage(""); }} title="编辑服务"><ChevronDown size={16} /></button>
                    <button className="icon-button danger" onClick={() => removeProvider(provider.id)} title="删除服务"><Trash2 size={15} /></button>
                  </div>
                  {editing?.id === provider.id && (
                    <div className="provider-editor">
                      <label>服务名称<input value={provider.name} onChange={(event) => updateProvider(provider.id, { name: event.target.value })} /></label>
                      <label>接口地址<input value={provider.baseUrl} onChange={(event) => updateProvider(provider.id, { baseUrl: event.target.value })} placeholder="https://api.deepseek.com/v1" spellCheck={false} /></label>
                      <label>API Key<input type="password" value={provider.apiKey} onChange={(event) => updateProvider(provider.id, { apiKey: event.target.value })} placeholder="仅保存在本机应用配置中" autoComplete="off" /></label>
                      <label>模型<input value={provider.model} onChange={(event) => updateProvider(provider.id, { model: event.target.value })} list={`models-${provider.id}`} placeholder="deepseek-chat" /></label>
                      {models.length > 0 && <datalist id={`models-${provider.id}`}>{models.map((model) => <option value={model} key={model} />)}</datalist>}
                      <div className="provider-test-row">
                        <button className="secondary-button" onClick={() => void fetchModels(provider)} disabled={testing}>{testing ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}测试并拉取模型</button>
                        {models.length > 0 && <span>可在模型输入框下拉选择</span>}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <button className="add-provider" onClick={addProvider}><Plus size={15} />添加 AI 服务</button>
            <label className="settings-web-key"><span><strong>联网搜索专用 DeepSeek API Key（可选）</strong><small>留空时仅复用已配置的 DeepSeek 供应商 Key；没有 DeepSeek 供应商时需在此填写。</small></span><input type="password" value={draft.webSearchKey} onChange={(event) => setDraft((current) => ({ ...current, webSearchKey: event.target.value }))} placeholder="联网需要 DeepSeek Key" autoComplete="off" /></label>
            <label className="settings-toggle"><span><strong>应用 AI 修改前需要确认</strong><small>建议开启。所有修改先以差异卡片展示，不会直接覆盖文档。</small></span><input type="checkbox" checked={draft.confirmAiEdits} onChange={(event) => setDraft((current) => ({ ...current, confirmAiEdits: event.target.checked }))} /></label>
          </section>

          <section className="settings-section">
            <div className="settings-grid-row">
              <div><h3>编辑与预览</h3><p>字号会同时作用于源码编辑区和实时预览。</p></div>
              <label className="font-setting"><span>界面字号 <b>{draft.fontScale}%</b></span><input type="range" min="85" max="130" step="5" value={draft.fontScale} onChange={(event) => setDraft((current) => ({ ...current, fontScale: Number(event.target.value) }))} /></label>
            </div>
            <div className="settings-preview-sample" style={{ "--user-font-scale": String(draft.fontScale / 100) } as CSSProperties}>
              <span className="settings-preview-label">实时预览 · {draft.fontScale}%</span>
              <MarkdownPreview content={"### 预览示例\n支持 **加粗**、*中文斜体*、`行内代码` 与行内公式 $E=mc^2$。\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$\n\n- [x] 拖动滑块，文字与公式实时变化\n> 引用与列表会一起缩放。"} variant="preview" />
            </div>
            <div className="settings-formula-rules">
              <strong>公式与美元符号规则</strong>
              <ul>
                <li>行内公式：<code>$...$</code>，定界符内侧不留空格，例如 <code>$E=mc^2$</code>。</li>
                <li>块级公式：<code>$$...$$</code> 单独成段，可写在一行或跨多行。</li>
                <li>普通美元金额不要用裸 <code>$</code> 包裹，请写 ¥、人民币，或转义为 <code>\$5</code>。</li>
                <li>代码块和行内代码中的 <code>$</code> 不解析为公式；AI 写作规则中已同步约束。</li>
              </ul>
            </div>
          </section>
          <section className="settings-section settings-grid-section">
            <div><h3>历史版本</h3><p>手动保存和 AI 修改前自动保留快照，只存储当前设备。</p></div>
            <label className="version-setting">每个文件最多保留<input type="number" min="1" max="50" value={draft.maxVersions} onChange={(event) => setDraft((current) => ({ ...current, maxVersions: Number(event.target.value) }))} />版</label>
          </section>
          {message && <p className="settings-message" role="status">{message}</p>}
          <p className="settings-privacy">API Key 仅写入本机 Inkdown 配置目录，不会加入 Git 仓库。AI 请求会把你通过工具读取的文档内容发送给所选服务。</p>
        </div>
        <footer className="settings-footer"><button className="secondary-button" onClick={onClose}>取消</button><button className="primary-button" onClick={() => void save()} disabled={saving}>{saving ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}保存设置</button></footer>
      </section>
    </div>
  );
}
