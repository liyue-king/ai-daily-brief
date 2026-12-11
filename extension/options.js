import { getSettings, saveSettings } from "./lib/db.js";
import { llmPing } from "./lib/llm.js";

const $ = (id) => document.getElementById(id);

const PRESETS = {
  deepseek: { base: "https://api.deepseek.com/v1", model: "deepseek-chat", key: "" },
  openai: { base: "https://api.openai.com/v1", model: "gpt-4o-mini", key: "" },
  ollama: { base: "http://127.0.0.1:11434/v1", model: "llama3.1", key: "ollama" },
  custom: null,
};
function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  $("llmBase").value = p.base;
  $("model").value = p.model;
  if (p.key) $("llmKey").value = p.key;
}

$("preset").onchange = (e) => applyPreset(e.target.value);

(async () => {
  const s = await getSettings();
  $("handle").value = s.handle || "";
  $("maxScrolls").value = s.maxScrolls;
  $("llmBase").value = s.llmBase || "";
  $("llmKey").value = s.llmKey || "";
  $("model").value = s.model || "";
  $("autoDaily").checked = !!s.autoDaily;
  $("autoHour").value = s.autoHour;
  const found = Object.keys(PRESETS).find((k) => PRESETS[k] && PRESETS[k].base === s.llmBase && PRESETS[k].model === s.model);
  $("preset").value = found || "custom";
})();

$("save").onclick = async () => {
  await saveSettings({
    handle: $("handle").value.trim(),
    maxScrolls: Math.max(3, Math.min(80, Number($("maxScrolls").value) || 20)),
    llmBase: $("llmBase").value.trim(),
    llmKey: $("llmKey").value.trim(),
    model: $("model").value.trim(),
    autoDaily: $("autoDaily").checked,
    autoHour: Math.max(0, Math.min(23, Number($("autoHour").value) || 9)),
  });
  chrome.runtime.sendMessage({ type: "RESCHEDULE" });
  $("msg").textContent = "已保存 ✓";
  setTimeout(() => ($("msg").textContent = ""), 2000);
};

$("test").onclick = async () => {
  const settings = { llmBase: $("llmBase").value.trim(), llmKey: $("llmKey").value.trim(), model: $("model").value.trim() };
  if (!settings.llmBase) { $("msg").textContent = "请先选择提供商并填写 BaseURL"; return; }
  $("msg").textContent = "测试中…";
  const ok = await llmPing(settings);
  $("msg").textContent = ok ? "连接成功 ✓" : "连接失败（检查 BaseURL / Key / 网络）";
};
