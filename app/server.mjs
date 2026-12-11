// 本地看板服务：静态页面 + REST API + 后台任务（抓取/总结/日报/导入）
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  ROOT, DATA, INCOMING, readDb, writeDb, upsertTweets, stats, listTweets, mergedTweet,
  dayKey, saveDigest,
} from "./lib/store.mjs";
import { CATEGORIES } from "./lib/taxonomy.mjs";
import { buildDigest } from "./lib/digest.mjs";
import { ping as llmPing } from "./lib/llm.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 8787);
const NODE = process.execPath;
function resolveEgo() {
  const cands = [
    process.env.EGO_BIN,
    "C:\\Users\\yue\\.local\\share\\ego\\active_version_dir\\ego-browser.exe",
    "C:\\Program Files\\Citro Labs\\ego lite\\Application\\0.6.4.33\\ego-browser.exe",
  ];
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return "ego-browser";
}
const EGO = resolveEgo();

const jobs = new Map();
let jobSeq = 0;
function newJob(name) {
  const id = "job" + ++jobSeq;
  const job = { id, name, status: "running", log: [], result: null, startedAt: new Date().toISOString(), finishedAt: null };
  jobs.set(id, job);
  return job;
}
function log(job, line) {
  job.log.push(String(line));
  if (job.log.length > 400) job.log.shift();
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); }
    });
  });
}

function latestDay(db) {
  const days = stats(db).days;
  return days.length ? days[0].date : null;
}

// ── 后台任务实现 ──────────────────────────────────────────
function importFile(file, sourceHint) {
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  const tweets = json.tweets || (Array.isArray(json) ? json : []);
  const source = (json.meta && json.meta.source) || sourceHint || (/incoming/i.test(file) ? "fetch" : "export");
  const db = readDb();
  const res = upsertTweets(tweets, source, db);
  writeDb(db);
  return res;
}

function runEnrichJob(job) {
  return new Promise((resolve) => {
    const child = spawn(NODE, ["scripts/enrich_all.mjs"], { cwd: ROOT });
    child.stdout.on("data", (d) => log(job, d.toString().trim()));
    child.stderr.on("data", (d) => log(job, d.toString().trim()));
    child.on("error", (e) => { log(job, "spawn error: " + e.message); job.status = "error"; job.result = { error: e.message }; job.finishedAt = new Date().toISOString(); resolve(); });
    child.on("exit", (code) => {
      job.status = code === 0 ? "done" : "error";
      job.result = { exitCode: code, remaining: stats(readDb()).pending };
      job.finishedAt = new Date().toISOString();
      resolve();
    });
  });
}

async function generateDigest(date) {
  const db = readDb();
  let list = Object.keys(db.tweets).map((id) => mergedTweet(db, id)).filter((t) => t.day === date);
  if (!list.length) throw new Error("该日期没有推文: " + date);
  const ai = list.filter((t) => t.enrich && (t.enrich.categories || []).some((c) => c && c !== "职业职场"));
  const use = ai.length >= 5 ? ai : list;
  const dg = await buildDigest(date, use);
  dg.scope = { total: list.length, used: use.length };
  saveDigest(date, dg, db);
  writeDb(db);
  return dg;
}

function runFetchJob(job) {
  return new Promise((resolve) => {
    const scriptUrl = "file:///" + path.join(ROOT, "scripts", "fetch_likes.mjs").replace(/\\/g, "/");
    const evalStr = `await import('${scriptUrl}')`;
    log(job, "启动抓取: x.com 首页 For You 推荐流…");
    const child = spawn(EGO, ["nodejs", "-e", evalStr], { cwd: ROOT });
    child.on("error", (e) => {
      log(job, "spawn error: " + e.message);
      job.status = "error"; job.result = { error: e.message }; job.finishedAt = new Date().toISOString();
      resolve();
    });
    let outBuf = "";
    child.stdout.on("data", (d) => { outBuf += d.toString(); log(job, d.toString().trim()); });
    child.stderr.on("data", (d) => { outBuf += d.toString(); log(job, d.toString().trim()); });
    child.on("exit", async (code) => {
      try {
        let fres = null;
        const m = outBuf.match(/RESULT:(\{.*\})/);
        if (m) { try { fres = JSON.parse(m[1]); } catch {} }
        // 兜底：解析不到就导入本次任务开始后生成的最新 incoming 文件
        if (!fres) {
          try {
            const files = fs.existsSync(INCOMING) ? fs.readdirSync(INCOMING).filter((f) => f.endsWith(".json")) : [];
            let best = null, bt = 0;
            for (const f of files) { const st = fs.statSync(path.join(INCOMING, f)); if (st.mtimeMs > bt) { bt = st.mtimeMs; best = f; } }
            const startMs = Date.parse(job.startedAt) - 8000;
            if (best && bt >= startMs) { fres = { ok: true, outFile: path.join(INCOMING, best) }; log(job, "兜底：使用最新抓取文件 " + best); }
          } catch {}
        }
        if (fres && fres.ok && fres.outFile) {
          const imp = importFile(fres.outFile, "fetch");
          log(job, `导入完成: 新增 ${imp.added}，更新 ${imp.updated}，库内共 ${imp.total}`);
          job.result = { fetch: fres, import: imp };
          job.status = "done";
          if (imp.added > 0) {
            log(job, "自动开始为新增推文生成 AI 总结…");
            const ej = newJob("AI 总结(抓取后)");
            await runEnrichJob(ej);
            log(job, `AI 总结完成，剩余未总结 ${ej.result ? ej.result.remaining : "?"} 条`);
          }
        } else if (fres) {
          job.status = "error";
          job.result = fres;
          log(job, "抓取失败: " + (fres.error || "unknown"));
        } else {
          job.status = code === 0 ? "error" : "error";
          job.result = { error: "未解析到抓取结果（exit=" + code + "）" };
          log(job, "未解析到抓取结果，exit=" + code);
        }
      } catch (e) {
        job.status = "error";
        job.result = { error: e.message };
        log(job, "抓取后处理异常: " + e.message);
      }
      job.finishedAt = new Date().toISOString();
      resolve();
    });
  });
}

// ── 路由 ──────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (p.startsWith("/api/")) return await handleApi(req, res, url);
    // 静态文件
    let file = p === "/" ? "/index.html" : p;
    const full = path.join(PUBLIC, decodeURIComponent(file));
    if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404); res.end("Not found"); return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

async function handleApi(req, res, url) {
  const p = url.pathname;
  const q = Object.fromEntries(url.searchParams);

  if (p === "/api/bootstrap" && req.method === "GET") {
    const db = readDb();
    const s = stats(db);
    const latest = latestDay(db);
    const catCount = {};
    for (const id of Object.keys(db.tweets)) {
      const e = db.enrich[id];
      if (!e) continue;
      for (const c of e.categories || []) catCount[c] = (catCount[c] || 0) + 1;
    }
    return sendJson(res, 200, {
      stats: s,
      categories: CATEGORIES,
      categoryCounts: catCount,
      latestDay: latest,
      latestDigest: latest ? db.digests[latest] || null : null,
      digestDays: Object.keys(db.digests || {}),
      state: db.state,
      llmOk: await llmPing(),
    });
  }

  if (p === "/api/tweets" && req.method === "GET") {
    const db = readDb();
    const data = listTweets(db, {
      q: q.q || "", category: q.category || "", date: q.date || "",
      hasMedia: q.hasMedia === "1", article: q.article === "1", aiOnly: q.ai === "1",
      ids: (q.ids || "").split(",").filter(Boolean),
      sort: q.sort || "newest", page: Number(q.page || 1), pageSize: Number(q.pageSize || 60),
    });
    return sendJson(res, 200, data);
  }

  if (p.startsWith("/api/tweet/") && req.method === "GET") {
    const id = p.split("/").pop();
    const db = readDb();
    const t = mergedTweet(db, id);
    if (!t) return sendJson(res, 404, { error: "not found" });
    return sendJson(res, 200, t);
  }

  if (p === "/api/digest" && req.method === "GET") {
    const db = readDb();
    const date = q.date || latestDay(db);
    return sendJson(res, 200, date ? db.digests[date] || null : null);
  }

  if (p === "/api/export" && req.method === "GET") {
    const db = readDb();
    const tweets = Object.values(db.tweets).map((t) => ({
      authorHandle: t.authorHandle, authorName: t.authorName, authorAvatar: t.authorAvatar || null, authorVerified: !!t.authorVerified, id: t.id, isArticle: t.isArticle,
      linkCard: t.linkCard, mediaUrl: t.mediaUrl, mediaUrls: t.mediaUrls, quotedTweet: t.quotedTweet,
      scrapedAt: t.scrapedAt, text: t.text, timestamp: t.timestamp, url: t.url, videoPoster: t.videoPoster,
      ai: db.enrich[t.id] || null,
    }));
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": "attachment; filename=ai_daily_export.json" });
    res.end(JSON.stringify({ exportedAt: new Date().toISOString(), count: tweets.length, tweets }, null, 0));
    return;
  }

  if (p === "/api/job" && req.method === "GET") {
    const job = jobs.get(q.id);
    if (!job) return sendJson(res, 404, { error: "no job" });
    return sendJson(res, 200, job);
  }

  if (p === "/api/fetch" && req.method === "POST") {
    const job = newJob("抓取首页推荐流");
    runFetchJob(job);
    return sendJson(res, 200, { jobId: job.id });
  }

  if (p === "/api/enrich" && req.method === "POST") {
    const job = newJob("AI 总结");
    runEnrichJob(job);
    return sendJson(res, 200, { jobId: job.id });
  }

  if (p === "/api/digest" && req.method === "POST") {
    const body = await readBody(req);
    const db = readDb();
    const date = body.date || latestDay(db);
    const job = newJob("生成日报 " + date);
    generateDigest(date)
      .then((dg) => { job.status = "done"; job.result = { date, hot: dg.hotTopics.length }; })
      .catch((e) => { job.status = "error"; log(job, e.message); job.result = { error: e.message }; })
      .finally(() => (job.finishedAt = new Date().toISOString()));
    return sendJson(res, 200, { jobId: job.id, date });
  }

  if (p === "/api/import-newest" && req.method === "POST") {
    const files = fs.existsSync(INCOMING) ? fs.readdirSync(INCOMING).filter((f) => f.endsWith(".json")).sort() : [];
    if (!files.length) return sendJson(res, 200, { ok: false, message: "没有可导入的抓取文件" });
    const last = path.join(INCOMING, files[files.length - 1]);
    const r = importFile(last, "fetch");
    return sendJson(res, 200, { ok: true, file: path.basename(last), ...r });
  }

  if (p === "/api/import" && req.method === "POST") {
    const body = await readBody(req);
    const file = body.path || "C:/Users/yue/Downloads/twitter_likes_export.json";
    if (!fs.existsSync(file)) return sendJson(res, 400, { ok: false, message: "文件不存在: " + file });
    const r = importFile(file);
    return sendJson(res, 200, { ok: true, file, ...r });
  }

  sendJson(res, 404, { error: "unknown api" });
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`AI 大事记看板已启动: http://127.0.0.1:${PORT}`);
  console.log("数据目录:", DATA);
});
