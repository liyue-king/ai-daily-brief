// 调用本机 llm OpenAI 兼容网关（浏览器/扩展页可用）
export function llmConfig(settings) {
  const s = settings || {};
  return {
    base: (s.llmBase || "https://api.deepseek.com/v1").replace(/\/+$/, ""),
    key: s.llmKey || "llm",
    model: s.model || "deepseek-chat",
  };
}

export async function chat(messages, opts = {}, settings = null) {
  const { base, key, model } = llmConfig(settings);
  const { max_tokens = 1500, temperature = 0.3, json = false, timeoutMs = 120000 } = opts;
  const body = { model, messages, max_tokens, temperature, stream: false };
  if (json) body.response_format = { type: "json_object" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
  } finally {
    clearTimeout(timer);
  }
}

export function extractJson(text) {
  if (!text) return null;
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try { return JSON.parse(s); } catch { return null; }
}

export async function chatJson(messages, opts = {}, settings = null) {
  const retries = opts.retries ?? 2;
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const txt = await chat(messages, { ...opts, json: true }, settings);
      const obj = extractJson(txt);
      if (obj) return obj;
      lastErr = new Error("无法解析JSON: " + String(txt).slice(0, 160));
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export async function llmPing(settings) {
  try {
    const { base, key } = llmConfig(settings);
    const res = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key } });
    return res.ok;
  } catch { return false; }
}
