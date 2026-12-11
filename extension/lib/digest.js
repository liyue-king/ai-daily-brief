import { chatJson } from "./llm.js";

const SYS = `你是 AI 行业日报主编。基于当天抓取到的推文清单（含一句话总结），撰写一份中文「每日 AI 大事」简报：
- overview：250-380 字，概括当天最重要的模型/产品/行业/资本动向，点出趋势与影响，要有判断。
- hotTopics：3-6 条最值得关注的热点，按重要性排序。每条：title(≤22字中文)、summary(≤90字)、ids(从输入挑选1-4个相关推文id)。
只输出 JSON：{"overview":"","hotTopics":[{"title":"","summary":"","ids":[]}]}`;

export async function buildDigest(date, tweets, settings) {
  const items = tweets.filter((t) => (t.text || "").length > 0).slice(0, 260)
    .map((t) => ({ id: t.id, handle: t.authorHandle || "", summary: (t.enrich && t.enrich.summary) || (t.text || "").slice(0, 120) }));
  const obj = await chatJson(
    [{ role: "system", content: SYS }, { role: "user", content: JSON.stringify({ date, count: tweets.length, tweets: items }) }],
    { max_tokens: 2500, temperature: 0.4, retries: 2 },
    settings
  );
  const valid = new Set(tweets.map((t) => t.id));
  const hotTopics = (Array.isArray(obj.hotTopics) ? obj.hotTopics : []).map((h) => ({
    title: String(h.title || "").trim(),
    summary: String(h.summary || "").trim(),
    ids: (Array.isArray(h.ids) ? h.ids : []).map(String).filter((id) => valid.has(id)).slice(0, 4),
  })).filter((h) => h.title);
  return { overview: String(obj.overview || "").trim(), hotTopics, stats: { count: tweets.length } };
}
