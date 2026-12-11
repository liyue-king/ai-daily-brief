// 批量生成 AI 总结/翻译/分类/关键词，写入 db.enrich
// 用法: node scripts/enrich_all.mjs [--limit N] [--all]
import { readDb, writeDb, saveEnrich } from "../app/lib/store.mjs";
import { enrichBatch } from "../app/lib/enrich.mjs";

const args = process.argv.slice(2);
const limitArg = args.indexOf("--limit");
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;

const db = readDb();
let pending = Object.values(db.tweets).filter((t) => !db.enrich[t.id] || !db.enrich[t.id].credibility);
pending.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
if (Number.isFinite(limit)) pending = pending.slice(0, limit);

const BATCH = 10;
const CONCURRENCY = 3;
const batches = [];
for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));

let idx = 0, done = 0;
const started = Date.now();
async function worker() {
  while (idx < batches.length) {
    const b = batches[idx++];
    let rows;
    try {
      rows = await enrichBatch(b);
    } catch (e) {
      console.error("[batch error]", e.message);
      rows = b.map((t) => ({ id: t.id, summary: "", translation: "", lang: "other", categories: [], keywords: [], entities: [], credibility: "未知", credibilityReasons: [], isRumor: false, hasSource: false, error: String(e.message) }));
    }
    for (const r of rows) {
      const { id, ...rest } = r;
      if (!rest.summary && !rest.translation && (!rest.categories || !rest.categories.length)) {
        rest.summary = (db.tweets[id] && db.tweets[id].text ? "" : "（无文字，纯图片/视频内容）");
      }
      saveEnrich(id, rest, db);
    }
    writeDb(db);
    done += b.length;
    const rate = done / ((Date.now() - started) / 1000 || 1);
    console.log(`[enrich] ${done}/${pending.length}  (${rate.toFixed(2)} 条/秒)`);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length || 1) }, worker));
const remaining = Object.values(db.tweets).filter((t) => !db.enrich[t.id] || !db.enrich[t.id].credibility).length;
console.log(JSON.stringify({ ok: true, enrichedNow: done, remaining, total: Object.keys(db.tweets).length, seconds: ((Date.now() - started) / 1000).toFixed(1) }));
