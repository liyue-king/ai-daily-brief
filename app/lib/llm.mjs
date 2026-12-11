// 调用 OpenAI 兼容网关（默认不预设服务商，需通过环境变量配置）
const BASE = (process.env.LLM_BASE || process.env.LLM_BASE || "").replace(/\/+$/, "");
const KEY = process.env.LLM_KEY || process.env.LLM_KEY || "";
const MODEL = process.env.LLM_MODEL || process.env.LLM_MODEL || "deepseek-chat";

export async function chat(messages, opts = {}) {
  if (!BASE) throw new Error("未配置 AI 网关：请设置环境变量 LLM_BASE / LLM_KEY / LLM_MODEL（OpenAI 兼容）");
  const { max_tokens = 1500, temperature = 0.3, json = false, timeoutMs = 120000 } = opts;
  const body = { model: MODEL, messages, max_tokens, temperature, stream: false };
  if (json) body.response_format = { type: "json_object" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
  } finally {
    clearTimeout(timer);
  }
}

export function extractJson(text) {
  if (!text) return null;
  let s = text.trim();
  // 去掉 ```json ``` 围栏
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  // 取第一个 { 到最后一个 }
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try { return JSON.parse(s); } catch { return null; }
}

export async function chatJson(messages, opts = {}) {
  const retries = opts.retries ?? 2;
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const txt = await chat(messages, { ...opts, json: true });
      const obj = extractJson(txt);
      if (obj) return obj;
      lastErr = new Error("无法解析JSON: " + String(txt).slice(0, 200));
    } catch (e) {
      lastErr = e;
    }
    if (opts.onRetry) opts.onRetry(i + 1, lastErr);
  }
  throw lastErr;
}

export async function ping() {
  try {
    if (!BASE) return false;
    const res = await fetch(BASE + "/models", { headers: { Authorization: "Bearer " + KEY } });
    return res.ok;
  } catch { return false; }
}
