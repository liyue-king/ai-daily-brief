import { chatJson } from "./llm.mjs";
import { CATEGORIES } from "./taxonomy.mjs";

const normStr = (v) => (typeof v === "string" ? v.trim() : "");
const arrStrings = (v) =>
  Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : [];

export function guessLang(text) {
  const s = text || "";
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjk / Math.max(1, s.length) > 0.15) return "zh";
  return "en";
}

const SYS = `你是资深 AI 科技资讯编辑。对每条推文产出：
- summary：中文一句话总结（≤55字），提炼事实与结论，不要"这条推文说"。
- translation：若原文非中文，翻译成通顺简练中文；若原文已是中文，输出空字符串。
- categories：从给定 categories 列表中多选 1-3 个最贴合的。
- keywords：2-4 个专有名词/产品名/公司名（保留原文写法）。
- entities：涉及的公司/产品/人物（最多6个）。
- lang：原文语言，zh/en/other。
- credibility：信源可信度，从 ["官方","较高","中等","存疑","低"] 选一个。依据：是否官方/一手账号、是否给出具体来源(链接/机构/报告)、是否传闻口吻、是否营销夸大。仅评估可信度，不做绝对真伪断言。
- credibilityReasons：1-3 条简短理由（每条≤18字），说明判断依据。
- isRumor：true/false，是否为传闻/未证实/爆料口吻。
- hasSource：true/false，文中是否含具体出处（链接/机构名/报告名）。
只输出 JSON 对象：{"items":[{"i":序号,"summary":"","translation":"","categories":[],"keywords":[],"entities":[],"lang":"","credibility":"","credibilityReasons":[],"isRumor":false,"hasSource":false}]}
必须包含全部输入项，顺序与输入 i 对应，不要遗漏。`;

const CREDS = ["官方", "较高", "中等", "存疑", "低"];

export async function enrichBatch(items) {
  const payload = {
    categories: CATEGORIES,
    tweets: items.map((t, i) => ({ i, handle: t.authorHandle || "", text: (t.text || "").slice(0, 1600) })),
  };
  const obj = await chatJson(
    [
      { role: "system", content: SYS },
      { role: "user", content: JSON.stringify(payload) },
    ],
    { max_tokens: 6500, temperature: 0.2, retries: 2 }
  );
  const arr = Array.isArray(obj.items) ? obj.items : Array.isArray(obj) ? obj : [];
  const byI = new Map();
  for (const r of arr) if (typeof r.i === "number") byI.set(r.i, r);
  return items.map((t, i) => {
    const r = byI.get(i) || {};
    const cats = arrStrings(r.categories).filter((c) => CATEGORIES.includes(c));
    let cred = normStr(r.credibility);
    if (!CREDS.includes(cred)) cred = "中等";
    return {
      id: t.id,
      summary: normStr(r.summary),
      translation: normStr(r.translation),
      lang: normStr(r.lang) || guessLang(t.text),
      categories: cats.length ? cats : ["观点评论"],
      keywords: arrStrings(r.keywords).slice(0, 5),
      entities: arrStrings(r.entities).slice(0, 6),
      credibility: cred,
      credibilityReasons: arrStrings(r.credibilityReasons).slice(0, 3),
      isRumor: !!r.isRumor,
      hasSource: !!r.hasSource,
    };
  });
}

export async function enrichMany(items, opts = {}) {
  const { batchSize = 10, concurrency = 3, onProgress } = opts;
  const batches = [];
  for (let i = 0; i < items.length; i += batchSize) batches.push(items.slice(i, i + batchSize));
  const results = [];
  let done = 0;
  let idx = 0;
  const total = items.length;

  async function worker() {
    while (idx < batches.length) {
      const my = idx++;
      let rows;
      try {
        rows = await enrichBatch(batches[my]);
      } catch (e) {
        // 失败则该批标记错误，继续其它批
        rows = batches[my].map((t) => ({
          id: t.id,
          summary: "",
          translation: "",
          lang: guessLang(t.text),
          categories: [],
          keywords: [],
          entities: [],
          credibility: "未知",
          credibilityReasons: [],
          isRumor: false,
          hasSource: false,
          error: String((e && e.message) || e),
        }));
      }
      done += batches[my].length;
      results.push(...rows);
      if (onProgress) onProgress({ done, total, batch: my + 1, batches: batches.length });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
  return results;
}
