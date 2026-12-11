// 数据存取层：data/db.json 单一数据源
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "../..");
export const DATA = path.join(ROOT, "data");
export const DB_PATH = path.join(DATA, "db.json");
export const INCOMING = path.join(DATA, "incoming");

const EMPTY = () => ({ version: 1, updatedAt: null, tweets: {}, enrich: {}, digests: {}, state: {} });

export function ensureDirs() {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(INCOMING, { recursive: true });
}

export function readDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
    db.tweets ||= {};
    db.enrich ||= {};
    db.digests ||= {};
    db.state ||= {};
    return db;
  } catch {
    return EMPTY();
  }
}

export function writeDb(db) {
  ensureDirs();
  db.updatedAt = new Date().toISOString();
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

export function dayKey(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

function normTweet(t, source) {
  const id = String(t.id || "").trim();
  if (!id) return null;
  return {
    id,
    authorName: t.authorName || "Unknown",
    authorHandle: t.authorHandle || "",
    authorAvatar: t.authorAvatar || null,
    authorVerified: !!t.authorVerified,
    text: (t.text || "").trim(),
    timestamp: t.timestamp || null,
    url: t.url || `https://x.com/i/status/${id}`,
    mediaUrl: t.mediaUrl || null,
    mediaUrls: Array.isArray(t.mediaUrls) ? t.mediaUrls.filter(Boolean) : [],
    videoPoster: t.videoPoster || null,
    linkCard: t.linkCard || null,
    quotedTweet: t.quotedTweet || null,
    isArticle: !!t.isArticle,
    scrapedAt: t.scrapedAt || null,
    source: source || "import",
  };
}

export function upsertTweets(list, source, db = null) {
  const own = !db;
  db = db || readDb();
  let added = 0, updated = 0;
  const now = new Date().toISOString();
  for (const raw of list || []) {
    const t = normTweet(raw, source);
    if (!t) continue;
    const ex = db.tweets[t.id];
    if (!ex) {
      db.tweets[t.id] = { ...t, firstSeen: now, lastSeen: t.scrapedAt || now };
      added++;
    } else {
      // 保留首次发现时间，更新可能有变化的字段
      db.tweets[t.id] = {
        ...ex,
        ...t,
        firstSeen: ex.firstSeen || now,
        lastSeen: t.scrapedAt || now,
      };
      updated++;
    }
  }
  db.state.lastImportAt = now;
  if (own) writeDb(db);
  return { added, updated, total: Object.keys(db.tweets).length };
}

export function setState(patch, db = null) {
  const own = !db;
  db = db || readDb();
  Object.assign(db.state, patch);
  if (own) writeDb(db);
  return db.state;
}

export function saveEnrich(id, data, db = null) {
  const own = !db;
  db = db || readDb();
  db.enrich[id] = { ...(db.enrich[id] || {}), ...data, at: new Date().toISOString() };
  db.state.lastEnrichAt = db.enrich[id].at;
  if (own) writeDb(db);
}

export function saveDigest(date, digest, db = null) {
  const own = !db;
  db = db || readDb();
  digest.date = date;
  digest.generatedAt = new Date().toISOString();
  db.digests[date] = digest;
  db.state.lastDigestAt = digest.generatedAt;
  if (own) writeDb(db);
}

export function mergedTweet(db, id) {
  const t = db.tweets[id];
  if (!t) return null;
  return { ...t, enrich: db.enrich[id] || null, day: dayKey(t.timestamp) };
}

export function listTweets(db, opts = {}) {
  const {
    q = "", category = "", date = "", hasMedia = false, article = false,
    aiOnly = false, sort = "newest", page = 1, pageSize = 60, ids = [],
  } = opts;
  const ql = q.trim().toLowerCase();
  let items = Object.keys(db.tweets).map((id) => mergedTweet(db, id));
  if (ids && ids.length) { const set = new Set(ids.map(String)); items = items.filter((x) => set.has(x.id)); }
  if (aiOnly) items = items.filter((x) => x.enrich && (x.enrich.categories || []).some((c) => c && c !== "职业职场"));
  if (category) items = items.filter((x) => x.enrich && (x.enrich.categories || []).includes(category));
  if (date) items = items.filter((x) => x.day === date);
  if (hasMedia) items = items.filter((x) => (x.mediaUrls && x.mediaUrls.length) || x.videoPoster || x.mediaUrl);
  if (article) items = items.filter((x) => x.isArticle);
  if (ql) {
    items = items.filter((x) => {
      const hay = [x.text, x.authorName, x.authorHandle, (x.enrich && x.enrich.summary) || "", (x.enrich && (x.enrich.keywords || []).join(" ")) || ""].join(" ").toLowerCase();
      return hay.includes(ql);
    });
  }
  items.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
    return sort === "oldest" ? ta - tb : tb - ta;
  });
  const total = items.length;
  const start = (page - 1) * pageSize;
  return { total, page, pageSize, items: items.slice(start, start + pageSize) };
}

export function stats(db) {
  const all = Object.values(db.tweets);
  const days = {};
  let enriched = 0;
  for (const t of all) {
    const k = dayKey(t.timestamp);
    if (k) days[k] = (days[k] || 0) + 1;
    if (db.enrich[t.id]) enriched++;
  }
  const dayList = Object.keys(days).sort().reverse().map((d) => ({ date: d, count: days[d] }));
  return { total: all.length, enriched, pending: all.length - enriched, days: dayList };
}
