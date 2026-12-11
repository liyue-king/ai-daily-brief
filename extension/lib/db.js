// 数据层：扩展内用 chrome.storage.local；被当普通网页预览时用本地服务 /api 兜底
const IS_EXT = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;
const API_BASE = location.port === "8787" ? "" : "http://127.0.0.1:8787";

export const DEFAULT_SETTINGS = {
  llmBase: "",
  llmKey: "",
  model: "",
  maxScrolls: 20,
  handle: "",
  autoDaily: true,
  autoHour: 9,
};

const mem = { tweets: {}, enrich: {}, digests: {}, state: {}, settings: { ...DEFAULT_SETTINGS }, loaded: false };

export async function getSettings() {
  if (IS_EXT) {
    const r = await chrome.storage.local.get(["settings"]);
    return { ...DEFAULT_SETTINGS, ...(r.settings || {}) };
  }
  return { ...DEFAULT_SETTINGS, ...mem.settings };
}
export async function saveSettings(s) {
  if (IS_EXT) {
    const cur = await getSettings();
    await chrome.storage.local.set({ settings: { ...cur, ...s } });
  } else {
    mem.settings = { ...mem.settings, ...s };
  }
}

export async function loadAll() {
  if (IS_EXT) {
    const r = await chrome.storage.local.get(["tweets", "enrich", "digests", "state", "settings"]);
    return {
      tweets: r.tweets || {}, enrich: r.enrich || {}, digests: r.digests || {},
      state: r.state || {}, settings: { ...DEFAULT_SETTINGS, ...(r.settings || {}) },
    };
  }
  // 预览模式：从本地服务拉
  if (!mem.loaded) {
    try {
      const ex = await fetch(API_BASE + "/api/export").then((r) => r.json());
      for (const t of ex.tweets || []) {
        const { ai, ...rest } = t;
        mem.tweets[t.id] = rest;
        if (ai) mem.enrich[t.id] = ai;
      }
      const dg = await fetch(API_BASE + "/api/digest").then((r) => r.json());
      if (dg && dg.date) mem.digests[dg.date] = dg;
      mem.loaded = true;
    } catch (e) { /* 服务未开 */ }
  }
  return { tweets: mem.tweets, enrich: mem.enrich, digests: mem.digests, state: mem.state, settings: mem.settings };
}

export async function setTweetsMap(tweets) {
  if (IS_EXT) await chrome.storage.local.set({ tweets });
  else mem.tweets = tweets;
}
export async function setEnrichMap(enrich) {
  if (IS_EXT) await chrome.storage.local.set({ enrich });
  else mem.enrich = enrich;
}
export async function setDigestsMap(digests) {
  if (IS_EXT) await chrome.storage.local.set({ digests });
  else mem.digests = digests;
}
export async function setState(patch) {
  if (IS_EXT) {
    const r = await chrome.storage.local.get(["state"]);
    await chrome.storage.local.set({ state: { ...(r.state || {}), ...patch } });
  } else { mem.state = { ...mem.state, ...patch }; }
}

export function dayKey(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

export function normalizeTweets(list, source) {
  const out = [];
  for (const raw of list || []) {
    const id = String(raw.id || "").trim();
    if (!id) continue;
    out.push({
      id,
      authorName: raw.authorName || "Unknown",
      authorHandle: raw.authorHandle || "",
      authorAvatar: raw.authorAvatar || null,
      authorVerified: !!raw.authorVerified,
      text: (raw.text || "").trim(),
      timestamp: raw.timestamp || null,
      url: raw.url || `https://x.com/i/status/${id}`,
      mediaUrl: raw.mediaUrl || null,
      mediaUrls: Array.isArray(raw.mediaUrls) ? raw.mediaUrls.filter(Boolean) : [],
      videoPoster: raw.videoPoster || null,
      linkCard: raw.linkCard || null,
      quotedTweet: raw.quotedTweet || null,
      isArticle: !!raw.isArticle,
      scrapedAt: raw.scrapedAt || null,
      source: source || "fetch",
    });
  }
  return out;
}

export async function mergeTweets(list, source) {
  const db = await loadAll();
  let added = 0, updated = 0;
  const now = new Date().toISOString();
  for (const t of normalizeTweets(list, source)) {
    if (!db.tweets[t.id]) { db.tweets[t.id] = { ...t, firstSeen: now, lastSeen: t.scrapedAt || now }; added++; }
    else { db.tweets[t.id] = { ...db.tweets[t.id], ...t, firstSeen: db.tweets[t.id].firstSeen || now, lastSeen: t.scrapedAt || now }; updated++; }
  }
  await setTweetsMap(db.tweets);
  await setState({ lastImportAt: now });
  return { added, updated, total: Object.keys(db.tweets).length };
}

export function mergedTweet(db, id) {
  const t = db.tweets[id];
  if (!t) return null;
  return { ...t, enrich: db.enrich[id] || null, day: dayKey(t.timestamp) };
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

export function listTweets(db, opts = {}) {
  const { q = "", category = "", date = "", hasMedia = false, article = false, aiOnly = false, sort = "newest", page = 1, pageSize = 48, ids = [] } = opts;
  const ql = q.trim().toLowerCase();
  let items = Object.keys(db.tweets).map((id) => mergedTweet(db, id));
  if (ids && ids.length) { const set = new Set(ids.map(String)); items = items.filter((x) => set.has(x.id)); }
  if (aiOnly) items = items.filter((x) => x.enrich && (x.enrich.categories || []).some((c) => c && c !== "职业职场"));
  if (category) items = items.filter((x) => x.enrich && (x.enrich.categories || []).includes(category));
  if (date) items = items.filter((x) => x.day === date);
  if (hasMedia) items = items.filter((x) => (x.mediaUrls && x.mediaUrls.length) || x.videoPoster || x.mediaUrl);
  if (article) items = items.filter((x) => x.isArticle);
  if (ql) items = items.filter((x) => {
    const hay = [x.text, x.authorName, x.authorHandle, (x.enrich && x.enrich.summary) || "", (x.enrich && (x.enrich.keywords || []).join(" ")) || ""].join(" ").toLowerCase();
    return hay.includes(ql);
  });
  items.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
    return sort === "oldest" ? ta - tb : tb - ta;
  });
  const total = items.length;
  const start = (page - 1) * pageSize;
  return { total, page, pageSize, items: items.slice(start, start + pageSize) };
}

// 首次安装时若本地服务在跑，把已有历史数据灌进来（一次性）
export async function seedFromServer() {
  if (!IS_EXT) return 0;
  const r = await chrome.storage.local.get(["tweets"]);
  if (r.tweets && Object.keys(r.tweets).length) return 0;
  try {
    const ex = await fetch(API_BASE + "/api/export").then((x) => x.json());
    const tweets = {}, enrich = {};
    for (const t of ex.tweets || []) { const { ai, ...rest } = t; tweets[t.id] = rest; if (ai) enrich[t.id] = ai; }
    await chrome.storage.local.set({ tweets, enrich });
    const dg = await fetch(API_BASE + "/api/digest").then((x) => x.json()).catch(() => null);
    if (dg && dg.date) { const cur = await chrome.storage.local.get(["digests"]); await chrome.storage.local.set({ digests: { ...(cur.digests || {}), [dg.date]: dg } }); }
    return Object.keys(tweets).length;
  } catch { return 0; }
}
