// 为指定日期（默认全部日期）生成每日 AI 日报
// 用法: node scripts/digest_daily.mjs [YYYY-MM-DD ...]
import { readDb, writeDb, mergedTweet, stats, saveDigest } from "../app/lib/store.mjs";
import { buildDigest } from "../app/lib/digest.mjs";

const args = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
let dates = args;
if (!dates.length) dates = stats(readDb()).days.map((d) => d.date);

for (const date of dates) {
  const db = readDb();
  const list = Object.keys(db.tweets).map((id) => mergedTweet(db, id)).filter((t) => t.day === date);
  if (!list.length) { console.log(`[digest] ${date} 无推文，跳过`); continue; }
  const ai = list.filter((t) => t.enrich && (t.enrich.categories || []).some((c) => c && c !== "职业职场"));
  const use = ai.length >= 5 ? ai : list;
  process.stdout.write(`[digest] ${date} 生成中（共 ${list.length}，用 ${use.length}）… `);
  try {
    const dg = await buildDigest(date, use);
    dg.scope = { total: list.length, used: use.length };
    saveDigest(date, dg, db);
    writeDb(db);
    console.log(`完成，热点 ${dg.hotTopics.length} 条`);
  } catch (e) {
    console.log(`失败: ${e.message}`);
  }
}
console.log("DONE");
