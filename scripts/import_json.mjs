// 把一个 JSON 文件（插件导出 or 抓取 incoming）导入 db.json
// 用法: node scripts/import_json.mjs "<file.json>"
import fs from "node:fs";
import { readDb, writeDb, upsertTweets, stats } from "../app/lib/store.mjs";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error("用法: node scripts/import_json.mjs <file.json>");
  process.exit(1);
}
const json = JSON.parse(fs.readFileSync(file, "utf8"));
const tweets = json.tweets || (Array.isArray(json) ? json : []);
const source = (json.meta && json.meta.source) || (/incoming/i.test(file) ? "fetch" : "export");
const db = readDb();
const res = upsertTweets(tweets, source, db);
writeDb(db);
const s = stats(db);
console.log(JSON.stringify({ file, source, ...res, dbTotal: s.total, days: s.days.slice(0, 8) }));
