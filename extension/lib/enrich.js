import { chatJson } from "./llm.js";
import { CATEGORIES } from "./taxonomy.js";

const normStr = (v) => (typeof v === "string" ? v.trim() : "");
const arrStrings = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : []);

export function guessLang(text) {
  const s = text || "";
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjk / Math.max(1, s.length) > 0.15) return "zh";
  return "en";
}

const SYS = `你是资深 AI 科技资讯编辑。对每条推文产出：
- summary：中文一句话总结（≤55字），提炼事实与结论。
- translation：若原文非中文，翻译成通顺简练中文；若原文已是中文，输出空字符串。
- categories：从给定 categories 列表中多选 1-3 个最贴合的。
- keywords：2-4 个专有名词/产品名/公司名（保留原文写法）。
- entities：涉及的公司/产品/人物（最多6个）。
- lang：原文语言，zh/en/other。
只输出 JSON 对象：{"items":[{"i":序号,"summary":"","translation":"","categories":[],"keywords":[],"entities":[],"lang":""}]}
必须包含全部输入项，顺序与输入 i 对应。`;

export async function enrichBatch(items, settings) {
  const payload = {
    categories: CATEGORIES,
    tweets: items.map((t, i) => ({ i, handle: t.authorHandle || "", text: (t.text || "").slice(0, 1600) })),
  };
  const obj = await chatJson(
    [{ role: "system", content: SYS }, { role: "user", content: JSON.stringify(payload) }],
    { max_tokens: 6500, temperature: 0.2, retries: 2 },
    settings
  );
  const arr = Array.isArray(obj.items) ? obj.items : Array.isArray(obj) ? obj : [];
  const byI = new Map();
  for (const r of arr) if (typeof r.i === "number") byI.set(r.i, r);
  return items.map((t, i) => {
    const r = byI.get(i) || {};
    let cats = arrStrings(r.categories).filter((c) => CATEGORIES.includes(c));
    if (!cats.length) cats = ["观点评论"];
    return {
      id: t.id,
      summary: normStr(r.summary),
      translation: normStr(r.translation),
      lang: normStr(r.lang) || guessLang(t.text),
      categories: cats,
      keywords: arrStrings(r.keywords).slice(0, 5),
      entities: arrStrings(r.entities).slice(0, 6),
    };
  });
}

// 逐批并发处理，onBatch 回调用于即时落库
export async function enrichMany(items, { batchSize = 10, concurrency = 3, onBatch, onProgress, settings } = {}) {
  const batches = [];
  for (let i = 0; i < items.length; i += batchSize) batches.push(items.slice(i, i + batchSize));
  let idx = 0, done = 0;
  async function worker() {
    while (idx < batches.length) {
      const b = batches[idx++];
      let rows;
      try { rows = await enrichBatch(b, settings); }
      catch (e) {
        rows = b.map((t) => ({ id: t.id, summary: "", translation: "", lang: guessLang(t.text), categories: [], keywords: [], entities: [], error: String(e.message) }));
      }
      done += b.length;
      if (onBatch) await onBatch(rows);
      if (onProgress) onProgress({ done, total: items.length });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length || 1) }, worker));
  return done;
}
