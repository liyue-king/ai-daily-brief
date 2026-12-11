import {
  loadAll, stats, listTweets, mergedTweet, mergeTweets, seedFromServer,
  dayKey, setEnrichMap, setDigestsMap, setState,
} from "./lib/db.js";
import { llmPing } from "./lib/llm.js";
import { enrichMany } from "./lib/enrich.js";
import { buildDigest } from "./lib/digest.js";

const $ = (s) => document.querySelector(s);
const IS_EXT = typeof chrome !== "undefined" && !!(chrome.tabs && chrome.runtime && chrome.runtime.id);
const CAT_STYLE = {
  模型发布: "cat-model", 产品与应用: "cat-product", 行业动态: "cat-industry", 融资并购: "cat-fund",
  开源项目: "cat-oss", 技术研究: "cat-research", 算力芯片: "cat-chip", 安全事件: "cat-security",
  政策监管: "cat-policy", 观点评论: "cat-opinion", 教程实践: "cat-guide", 职业职场: "cat-career",
};
const VIEW_TITLE = { overview: "今日概览", all: "全部推文", ai: "AI 精选", media: "含媒体", article: "长文 / 文章", hot: "热点相关" };
const CRED_STYLE = { 官方: "cred-official", 较高: "cred-high", 中等: "cred-mid", 存疑: "cred-doubt", 低: "cred-low", 未知: "cred-mid" };
const state = { view: "overview", q: "", category: "", date: "", sort: "newest", page: 1, pageSize: 48, ids: [], latestDay: null };
let DB = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── utils ──
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function avatarColor(h) { let x = 0; const s = h || "x"; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) % 360; return `hsl(${x} 55% 45%)`; }
function initial(n, h) { const s = (n || h || "?").replace(/^@/, "").trim(); return s ? s[0].toUpperCase() : "?"; }
function avatarHTML(t) {
  const color = avatarColor(t.authorHandle);
  const handle = (t.authorHandle || "").replace(/^@/, "");
  const src = t.authorAvatar || (handle ? "https://unavatar.io/twitter/" + encodeURIComponent(handle) : "");
  const init = esc(initial(t.authorName, t.authorHandle));
  const v = t.authorVerified ? `<span class="av-verify" title="官方认证账号">✓</span>` : "";
  return `<div class="avatar" style="background:${color}"><span class="av-init">${init}</span>${src ? `<img src="${esc(src)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}${v}</div>`;
}
function credBadge(e) {
  if (!e || !e.credibility) return "";
  const cls = CRED_STYLE[e.credibility] || "cred-mid";
  const tip = (e.credibilityReasons || []).join("；") || ("可信度：" + e.credibility);
  const rumor = e.isRumor ? `<span class="flag-rumor" title="含传闻/未证实口吻">传闻</span>` : "";
  return `<span class="cred-badge ${cls}" title="${esc(tip)}">信源·${esc(e.credibility)}</span>${rumor}`;
}
function credSection(e) {
  if (!e || !e.credibility) return "";
  const cls = CRED_STYLE[e.credibility] || "cred-mid";
  const reasons = (e.credibilityReasons || []).map((r) => `<li>${esc(r)}</li>`).join("");
  return `<div class="m-section-title">信源可信度（AI 评估）</div>
    <div class="cred-section"><span class="cred-badge ${cls}">${esc(e.credibility)}</span>
    ${e.isRumor ? '<span class="flag-rumor">传闻/未证实</span>' : ""}${e.hasSource ? '<span class="flag-src">含具体来源</span>' : ""}
    ${reasons ? `<ul class="cred-reasons">${reasons}</ul>` : ""}
    <div class="cred-note">AI 可信度评估仅供参考，非事实核查；请点击「原文」自行核实。</div></div>`;
}
function timeAgo(iso) { if (!iso) return ""; const ms = Date.now() - Date.parse(iso); if (isNaN(ms)) return ""; const s = ms / 1000; if (s < 60) return "刚刚"; if (s < 3600) return Math.round(s / 60) + "分钟前"; if (s < 86400) return Math.round(s / 3600) + "小时前"; const d = Math.round(s / 86400); if (d < 30) return d + "天前"; return fmtShort(iso); }
function fmtShort(iso) { try { return new Date(iso).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch { return iso; } }
function dayLabel(d) { if (!d) return ""; const [, m, dd] = d.split("-"); const wd = ["日", "一", "二", "三", "四", "五", "六"][new Date(d + "T12:00:00+08:00").getDay()]; return `${m}月${dd}日 周${wd}`; }
function toast(msg, ms = 2600) { const el = $("#toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), ms); }
function setStatus(msg, kind = "") { const el = $("#statusLine"); el.textContent = msg; el.className = "status-line " + kind; }
function setBusy(b) { ["#btnFetch", "#btnEnrich", "#btnDigest", "#btnSync"].forEach((s) => { const el = $(s); if (el) el.disabled = b; }); }

// ── data ──
async function ensureData() {
  if (IS_EXT) { try { await seedFromServer(); } catch {} }
  DB = await loadAll();
}

function renderSidebar() {
  const s = stats(DB);
  $("#statTotal").textContent = s.total;
  $("#statEnriched").textContent = s.enriched;
  $("#statDays").textContent = s.days.length;
  state.latestDay = s.days.length ? s.days[0].date : null;
  const counts = {};
  for (const id of Object.keys(DB.enrich)) for (const c of DB.enrich[id].categories || []) counts[c] = (counts[c] || 0) + 1;
  $("#catList").innerHTML = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
    .map((c) => `<span class="chip ${CAT_STYLE[c] || ""}" data-cat="${esc(c)}">${esc(c)}<span class="cnt">${counts[c]}</span></span>`).join("");
  $("#dayList").innerHTML = s.days.map((d) => `<div class="day-item" data-day="${d.date}"><span>${dayLabel(d.date)}</span><span class="d-cnt">${d.count}</span></div>`).join("");
}

async function loadDigest(date) {
  const wrap = $("#digestWrap");
  const d = date || state.date || state.latestDay;
  if (!d) { wrap.innerHTML = ""; return; }
  const dg = DB.digests[d];
  if (!dg) { wrap.innerHTML = `<div class="digest-card"><div class="digest-head"><span class="digest-badge">AI 日报</span><span class="digest-title">${dayLabel(d)}</span></div><div class="empty-digest">这一天还没有生成日报。点右上角「生成日报」自动汇总当日 AI 大事。</div></div>`; return; }
  const hot = (dg.hotTopics || []).map((h) => `<div class="hot-item" data-ids="${(h.ids || []).join(",")}"><div class="hot-title">${esc(h.title)}</div><div class="hot-sum">${esc(h.summary)}</div>${h.ids && h.ids.length ? `<div class="hot-more">查看 ${h.ids.length} 条相关推文 →</div>` : ""}</div>`).join("");
  wrap.innerHTML = `<div class="digest-card"><div class="digest-head"><span class="digest-badge">AI 日报</span><span class="digest-title">${dayLabel(d)} · 每日 AI 大事</span><span class="digest-date">${dg.stats ? dg.stats.count : ""} 条 · ${dg.generatedAt ? fmtShort(dg.generatedAt) : ""}</span></div><div class="digest-overview">${esc(dg.overview)}</div>${hot ? `<div class="hot-list">${hot}</div>` : ""}</div>`;
}

function queryOpts() {
  const o = { page: state.page, pageSize: state.pageSize, sort: state.sort, q: state.q };
  if (state.category) o.category = state.category;
  if (state.date) o.date = state.date;
  if (state.view === "ai") o.aiOnly = true;
  if (state.view === "media") o.hasMedia = true;
  if (state.view === "article") o.article = true;
  if (state.view === "hot" && state.ids.length) o.ids = state.ids;
  return o;
}
function loadTweets() {
  const data = listTweets(DB, queryOpts());
  $("#viewTitle").textContent = VIEW_TITLE[state.view] || "推文";
  const label = state.date ? dayLabel(state.date) : (state.category ? "分类：" + state.category : "");
  $("#viewSub").textContent = `${data.total} 条${label ? " · " + label : ""}`;
  const feed = $("#feed");
  if (!data.items.length) { feed.innerHTML = `<div class="empty">没有符合条件的推文</div>`; renderPager(0); return; }
  feed.innerHTML = data.items.map(cardHTML).join("");
  renderPager(data.total);
}

function cardHTML(t) {
  const e = t.enrich || {};
  const cats = (e.categories || []).map((c) => `<span class="mini-chip ${CAT_STYLE[c] || ""}">${esc(c)}</span>`).join("");
  const type = t.isArticle ? ["文章", "article"] : (t.videoPoster ? ["视频", "video"] : ((t.mediaUrls && t.mediaUrls.length) ? ["图片", "image"] : ["文本", ""]));
  const longText = (t.text || "").length > 180;
  const summary = e.summary ? `<div class="ai-sum"><span class="ai-badge">AI</span><div>${esc(e.summary)}</div></div>` : "";
  const hasTr = e.translation && e.translation.trim();
  return `<article class="card" data-id="${esc(t.id)}">
    <div class="card-head">${avatarHTML(t)}
      <div class="author"><div class="author-name">${esc(t.authorName)}</div><div class="author-handle">${esc(t.authorHandle)} · ${timeAgo(t.timestamp)}</div></div>
      <span class="type-pill ${type[1]}">${type[0]}</span></div>
    ${t.text ? `<div class="tw-text">${esc(t.text)}</div>` : ""}
    ${longText ? `<button class="expand-btn" data-act="expand">展开全文 ↓</button>` : ""}
    ${mediaHTML(t)}${summary}
    ${hasTr ? `<div class="tr-box hidden">${esc(e.translation)}</div>` : ""}
    ${t.quotedTweet ? `<div class="quote"><div class="q-name">${esc(t.quotedTweet.author || t.quotedTweet.handle || "引用")} ${esc(t.quotedTweet.handle || "")}</div>${esc((t.quotedTweet.text || "").slice(0, 220))}</div>` : ""}
    ${linkCardHTML(t.linkCard)}
    <div class="card-foot"><span class="meta">${fmtShort(t.timestamp)}</span>${credBadge(e)}<div class="card-cats">${cats}</div>
      <div class="card-actions">${hasTr ? `<button class="mini-btn" data-act="tr">译</button>` : ""}<button class="mini-btn" data-act="detail">详情</button><a class="mini-btn" href="${esc(t.url)}" target="_blank" rel="noopener">原文 ↗</a></div></div>
  </article>`;
}
function linkCardHTML(lc) { if (!lc || (!lc.title && !lc.image)) return ""; return `<a class="linkcard" href="${esc(lc.url || "#")}" target="_blank" rel="noopener">${lc.image ? `<img src="${esc(lc.image)}" loading="lazy" referrerpolicy="no-referrer">` : ""}<div><div class="lc-title">${esc(lc.title || "")}</div><div class="lc-desc">${esc((lc.description || "").slice(0, 90))}</div></div></a>`; }
function mediaHTML(t) {
  if (t.videoPoster) return `<div class="media-grid n1"><a class="media-item" href="${esc(t.url)}" target="_blank" rel="noopener"><img src="${esc(t.videoPoster)}" loading="lazy" referrerpolicy="no-referrer"><div class="video-badge"><span>▶</span></div></a></div>`;
  const urls = (t.mediaUrls && t.mediaUrls.length) ? t.mediaUrls : (t.mediaUrl ? [t.mediaUrl] : []);
  const clean = urls.filter((u) => u && !/profile_images/.test(u)).slice(0, 4);
  if (!clean.length) return "";
  return `<div class="media-grid n${clean.length}">${clean.map((u) => `<a class="media-item" href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" loading="lazy" referrerpolicy="no-referrer"></a>`).join("")}</div>`;
}
function renderPager(total) {
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  const p = $("#pager");
  if (pages <= 1) { p.innerHTML = ""; return; }
  p.innerHTML = `<button id="prevPage" ${state.page <= 1 ? "disabled" : ""}>上一页</button><span>第 ${state.page} / ${pages} 页 · 共 ${total} 条</span><button id="nextPage" ${state.page >= pages ? "disabled" : ""}>下一页</button>`;
}

async function openDetail(id) {
  const t = mergedTweet(DB, id); if (!t) return;
  const e = t.enrich || {};
  const cats = (e.categories || []).map((c) => `<span class="mini-chip ${CAT_STYLE[c] || ""}">${esc(c)}</span>`).join(" ");
  const medias = (t.mediaUrls && t.mediaUrls.length ? t.mediaUrls : (t.mediaUrl ? [t.mediaUrl] : [])).filter((u) => !/profile_images/.test(u));
  const mediaHtml = (t.videoPoster ? `<a href="${esc(t.url)}" target="_blank"><img src="${esc(t.videoPoster)}"></a>` : "") + medias.map((u) => `<a href="${esc(u)}" target="_blank"><img src="${esc(u)}" referrerpolicy="no-referrer"></a>`).join("");
  $("#modalBody").innerHTML = `<div class="m-author">${avatarHTML(t)}<div><div class="m-name">${esc(t.authorName)}</div><div class="m-handle">${esc(t.authorHandle)} · ${fmtShort(t.timestamp)}</div></div></div>
    ${cats ? `<div class="card-cats">${cats}</div>` : ""}
    <div class="m-text">${esc(t.text || "（无正文）")}</div>
    ${e.summary ? `<div class="m-section-title">AI 总结</div><div class="ai-sum"><span class="ai-badge">AI</span><div>${esc(e.summary)}</div></div>` : ""}
    ${credSection(e)}
    ${e.translation ? `<div class="m-section-title">中文翻译</div><div class="tr-box">${esc(e.translation)}</div>` : ""}
    ${e.keywords && e.keywords.length ? `<div class="m-section-title">关键词</div><div class="card-cats">${e.keywords.map((k) => `<span class="mini-chip">${esc(k)}</span>`).join(" ")}</div>` : ""}
    ${mediaHtml ? `<div class="m-section-title">媒体</div><div class="m-media">${mediaHtml}</div>` : ""}
    ${t.quotedTweet ? `<div class="m-section-title">引用推文</div><div class="quote"><div class="q-name">${esc(t.quotedTweet.author || "")} ${esc(t.quotedTweet.handle || "")}</div>${esc(t.quotedTweet.text || "")}</div>` : ""}
    <div class="m-section-title">原文</div><a class="m-link" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url)}</a>`;
  $("#modal").classList.remove("hidden");
}

async function refreshViews() { renderSidebar(); if (state.view === "overview") await loadDigest(state.date); loadTweets(); }
async function reloadAll() { DB = await loadAll(); await refreshViews(); }

// ── actions ──
async function trySend(tabId, msg) { try { return await chrome.tabs.sendMessage(tabId, msg); } catch { return null; } }
async function waitTabComplete(tabId, ms = 40000) { const end = Date.now() + ms; while (Date.now() < end) { try { const t = await chrome.tabs.get(tabId); if (t.status === "complete") return; } catch {} await sleep(700); } }

async function doFetch() {
  if (!DB) await ensureData();
  const settings = DB.settings;
  setBusy(true); setStatus("抓取中：打开 x.com 首页推荐流…", "run");
  try {
    if (!IS_EXT) { await fetchViaServer(); return; }
    const tabs = await chrome.tabs.query({});
    let tab = tabs.find((t) => /^https:\/\/(x|twitter)\.com\//.test(t.url || ""));
    if (!tab) { tab = await chrome.tabs.create({ url: "https://x.com/home", active: true }); await waitTabComplete(tab.id); }
    else {
      await chrome.tabs.update(tab.id, { active: true });
      if (!/x\.com\/home|twitter\.com\/home/.test(tab.url || "")) { await chrome.tabs.update(tab.id, { url: "https://x.com/home" }); await waitTabComplete(tab.id); }
    }
    let ping = await trySend(tab.id, { type: "TLO_PING" });
    if (!ping) { try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }); } catch {} await sleep(600); ping = await trySend(tab.id, { type: "TLO_PING" }); }
    if (!ping) throw new Error("无法连接页面脚本，请刷新 x.com 后重试");
    if (!ping.loggedIn) throw new Error("请先在浏览器登录 x.com");
    setStatus("正在滚动抓取首页推荐流（约 1-2 分钟）…", "run");
    const res = await chrome.tabs.sendMessage(tab.id, { type: "TLO_SCRAPE", opts: { maxScrolls: settings.maxScrolls, minDelay: 2400, maxDelay: 4400 } });
    if (!res || !res.ok) { if (res && res.error === "NAVIGATING_HOME") { await sleep(3000); return doFetch(); } throw new Error((res && res.error) || "抓取失败"); }
    const m = await mergeTweets(res.tweets, "extension-fetch");
    await setState({ lastImportAt: new Date().toISOString(), lastFetchReason: res.reason, lastFetchScrolls: res.scrolls });
    DB = await loadAll();
    toast(`抓取完成：新增 ${m.added}，更新 ${m.updated}`);
    setStatus(`抓取完成：新增 ${m.added} 条`, "ok");
    await refreshViews();
    // 自动总结新增
    if (DB && (await llmPing(DB.settings)) && stats(DB).pending > 0) await doEnrich();
  } catch (e) {
    toast("抓取失败：" + e.message); setStatus("抓取失败：" + e.message, "err");
  } finally { setBusy(false); }
}

async function fetchViaServer() {
  setStatus("预览模式：通过本地服务抓取…", "run");
  const r = await fetch("/api/fetch", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((x) => x.json());
  for (let i = 0; i < 120; i++) { await sleep(3000); const j = await fetch("/api/job?id=" + r.jobId).then((x) => x.json()); if (j.status !== "running") { location.reload(); return; } }
}

async function doEnrich() {
  if (!DB) await ensureData();
  const settings = DB.settings;
  if (!(await llmPing(settings))) { toast("AI 网关不可用（检查设置里的 BaseURL/Key）"); return; }
  const pending = Object.values(DB.tweets).filter((t) => !DB.enrich[t.id] || !DB.enrich[t.id].credibility);
  if (!pending.length) { toast("没有待总结的推文"); return; }
  setBusy(true);
  try {
    await enrichMany(pending, {
      batchSize: 10, concurrency: 3, settings,
      onProgress: ({ done, total }) => setStatus(`AI 总结 ${done}/${total}`, "run"),
      onBatch: async (rows) => { for (const r of rows) { const { id, ...rest } = r; DB.enrich[id] = { ...(DB.enrich[id] || {}), ...rest, at: new Date().toISOString() }; } await setEnrichMap(DB.enrich); },
    });
    await setState({ lastEnrichAt: new Date().toISOString() });
    DB = await loadAll();
    setStatus("AI 总结完成", "ok"); toast("AI 总结完成");
    await refreshViews();
  } catch (e) { toast("总结失败：" + e.message); setStatus("总结失败", "err"); }
  finally { setBusy(false); }
}

async function doDigest(date) {
  if (!DB) await ensureData();
  const d = date || state.date || state.latestDay;
  const list = Object.keys(DB.tweets).map((id) => mergedTweet(DB, id)).filter((t) => t.day === d);
  if (!list.length) { toast("该日期没有推文"); return; }
  const ai = list.filter((t) => t.enrich && (t.enrich.categories || []).some((c) => c && c !== "职业职场"));
  const use = ai.length >= 5 ? ai : list;
  setBusy(true); setStatus("生成日报…", "run");
  try {
    const dg = await buildDigest(d, use, DB.settings);
    dg.scope = { total: list.length, used: use.length };
    DB.digests[d] = dg; await setDigestsMap(DB.digests);
    DB = await loadAll(); setStatus("日报完成", "ok"); toast("日报已生成");
    await refreshViews();
  } catch (e) { toast("日报失败：" + e.message); setStatus("日报失败", "err"); }
  finally { setBusy(false); }
}

async function syncFromServer() {
  if (!IS_EXT) { location.reload(); return; }
  try {
    const ex = await fetch("http://127.0.0.1:8787/api/export").then((x) => x.json());
    const list = ex.tweets || [];
    const m = await mergeTweets(list, "server-sync");
    DB = await loadAll();
    for (const t of list) if (t.ai) DB.enrich[t.id] = { ...(DB.enrich[t.id] || {}), ...t.ai };
    await setEnrichMap(DB.enrich);
    try { const dg = await fetch("http://127.0.0.1:8787/api/digest").then((x) => x.json()); if (dg && dg.date) { DB.digests[dg.date] = dg; await setDigestsMap(DB.digests); } } catch {}
    DB = await loadAll();
    toast(`已从本地服务同步 ${list.length} 条`); await refreshViews();
  } catch { toast("本地服务未启动或不可达（可忽略）"); }
}

function exportJson() {
  const rows = Object.values(DB.tweets).map((t) => ({ ...t, ai: DB.enrich[t.id] || null }));
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, tweets: rows }, null, 0)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "ai_daily_export.json"; a.click(); URL.revokeObjectURL(a.href);
}

// ── events ──
function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active")); btn.classList.add("active");
    state.view = btn.dataset.view; state.page = 1; state.ids = []; state.category = "";
    if (state.view === "overview") state.date = state.date || state.latestDay; else state.date = "";
    if (state.view !== "overview") $("#digestWrap").innerHTML = "";
    document.querySelectorAll("#catList .chip").forEach((c) => c.classList.remove("active"));
    if (state.view === "overview") loadDigest(); loadTweets();
  }));
  $("#catList").addEventListener("click", (ev) => {
    const chip = ev.target.closest(".chip"); if (!chip) return;
    const cat = chip.dataset.cat; const active = chip.classList.contains("active");
    document.querySelectorAll("#catList .chip").forEach((c) => c.classList.remove("active"));
    if (active) state.category = ""; else { chip.classList.add("active"); state.category = cat; }
    if (state.category) { state.view = "all"; state.date = ""; $("#digestWrap").innerHTML = ""; document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === "all")); }
    state.page = 1; loadTweets();
  });
  $("#dayList").addEventListener("click", (ev) => {
    const item = ev.target.closest(".day-item"); if (!item) return;
    state.date = item.dataset.day; state.view = "overview"; state.page = 1; state.ids = []; state.category = "";
    document.querySelectorAll(".day-item").forEach((d) => d.classList.toggle("active", d.dataset.day === state.date));
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === "overview"));
    loadDigest(state.date); loadTweets();
  });
  let tmr; $("#search").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { state.q = e.target.value; state.page = 1; loadTweets(); }, 260); });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; state.page = 1; loadTweets(); });
  $("#feed").addEventListener("click", (ev) => {
    const card = ev.target.closest(".card"); if (!card) return; const id = card.dataset.id; const act = ev.target.closest("[data-act]");
    if (act) {
      const a = act.dataset.act;
      if (a === "expand") { const tw = card.querySelector(".tw-text"); tw.classList.toggle("expanded"); act.textContent = tw.classList.contains("expanded") ? "收起 ↑" : "展开全文 ↓"; }
      else if (a === "tr") { const tr = card.querySelector(".tr-box"); if (tr) { tr.classList.toggle("hidden"); act.classList.toggle("on"); } }
      else if (a === "detail") openDetail(id);
      return;
    }
    if (ev.target.closest("a")) return; openDetail(id);
  });
  $("#digestWrap").addEventListener("click", (ev) => {
    const hot = ev.target.closest(".hot-item"); if (!hot) return; const ids = (hot.dataset.ids || "").split(",").filter(Boolean); if (!ids.length) return;
    state.view = "hot"; state.ids = ids; state.date = ""; state.category = ""; state.page = 1;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active")); $("#digestWrap").innerHTML = ""; loadTweets(); window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#pager").addEventListener("click", (ev) => {
    if (ev.target.id === "prevPage") { state.page = Math.max(1, state.page - 1); loadTweets(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    if (ev.target.id === "nextPage") { state.page++; loadTweets(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  });
  $("#modalClose").addEventListener("click", () => $("#modal").classList.add("hidden"));
  $("#modal").addEventListener("click", (ev) => { if (ev.target.id === "modal") $("#modal").classList.add("hidden"); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#modal").classList.add("hidden"); });
  $("#btnFetch").addEventListener("click", doFetch);
  $("#btnEnrich").addEventListener("click", doEnrich);
  $("#btnDigest").addEventListener("click", () => doDigest(state.date || state.latestDay));
  $("#btnSync").addEventListener("click", syncFromServer);
  $("#btnExport").addEventListener("click", exportJson);
  $("#btnOptions").addEventListener("click", () => { if (IS_EXT) chrome.runtime.openOptionsPage(); else toast("扩展中可打开设置"); });
}

// ── init ──
(async function init() {
  bindEvents();
  try {
    await ensureData();
    renderSidebar();
    state.date = state.latestDay || "";
    if (!state.date) state.view = "all";
    document.querySelectorAll(".day-item").forEach((d) => d.classList.toggle("active", d.dataset.day === state.date));
    if (state.view === "overview") await loadDigest(state.date);
    loadTweets();
    const llm = IS_EXT ? await llmPing(DB.settings) : false;
    setStatus(llm ? "就绪 · AI 网关在线" : "就绪 · AI 网关离线（可在设置里配置）", llm ? "ok" : "");
    if (!llm) {
      const b = document.createElement("div");
      b.className = "setup-banner";
      b.innerHTML = `<span>⚡ <b>AI 网关未连接</b>：总结/日报需要模型服务。到「设置」选择提供商（DeepSeek / OpenAI / Ollama / 自定义）并填写 BaseURL 与 Key。</span><button id="goOpts">去设置</button>`;
      $("#digestWrap").prepend(b);
      const go = document.getElementById("goOpts");
      if (go) go.onclick = () => { if (IS_EXT) chrome.runtime.openOptionsPage(); else toast("扩展中打开设置"); };
    }
    const auto = new URLSearchParams(location.search).get("auto");
    if (auto === "fetch") await doFetch();
    else if (auto === "digest") await doDigest(state.date || state.latestDay);
    else if (auto) {
      const lastMs = DB.state && DB.state.lastImportAt ? Date.parse(DB.state.lastImportAt) : 0;
      const stale = Date.now() - lastMs > 18 * 3600 * 1000;
      const today = dayKey(new Date().toISOString());
      if (stale) await doFetch();
      else if (!DB.digests[today]) await doDigest(today);
    }
  } catch (e) {
    setStatus("加载失败: " + e.message, "err");
    $("#feed").innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
})();
