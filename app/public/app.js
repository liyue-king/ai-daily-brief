"use strict";

const $ = (sel) => document.querySelector(sel);
const CAT_STYLE = {
  模型发布: "cat-model", 产品与应用: "cat-product", 行业动态: "cat-industry", 融资并购: "cat-fund",
  开源项目: "cat-oss", 技术研究: "cat-research", 算力芯片: "cat-chip", 安全事件: "cat-security",
  政策监管: "cat-policy", 观点评论: "cat-opinion", 教程实践: "cat-guide", 职业职场: "cat-career",
};
const VIEW_TITLE = { overview: "今日概览", all: "全部推文", ai: "AI 精选", media: "含媒体", article: "长文 / 文章", hot: "热点相关" };
const CRED_STYLE = { 官方: "cred-official", 较高: "cred-high", 中等: "cred-mid", 存疑: "cred-doubt", 低: "cred-low", 未知: "cred-mid" };

const state = { view: "overview", q: "", category: "", date: "", sort: "newest", page: 1, pageSize: 48, ids: [], latestDay: null, digestCache: {} };
let boot = null;

// ── utils ────────────────────────────────
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function avatarColor(handle) {
  let h = 0;
  const s = handle || "x";
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return `hsl(${h} 55% 45%)`;
}
function initial(name, handle) {
  const s = (name || handle || "?").replace(/^@/, "").trim();
  return s ? s[0].toUpperCase() : "?";
}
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
function timeAgo(iso) {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const s = ms / 1000;
  if (s < 60) return "刚刚";
  if (s < 3600) return Math.round(s / 60) + "分钟前";
  if (s < 86400) return Math.round(s / 3600) + "小时前";
  const d = Math.round(s / 86400);
  if (d < 30) return d + "天前";
  return fmtShort(iso);
}
function fmtShort(iso) {
  try { return new Date(iso).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}
function dayLabel(d) {
  if (!d) return "";
  const [y, m, dd] = d.split("-");
  const wd = ["日", "一", "二", "三", "四", "五", "六"][new Date(d + "T12:00:00+08:00").getDay()];
  return `${m}月${dd}日 周${wd}`;
}
function toast(msg, ms = 2600) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), ms);
}
function setStatus(msg, kind = "") {
  const el = $("#statusLine");
  el.textContent = msg;
  el.className = "status-line " + kind;
}
async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error((await res.text()).slice(0, 200));
  return res.json();
}

// ── bootstrap / sidebar ──────────────────
async function loadBootstrap() {
  boot = await api("/api/bootstrap");
  const s = boot.stats;
  $("#statTotal").textContent = s.total;
  $("#statEnriched").textContent = s.enriched;
  $("#statDays").textContent = s.days.length;
  state.latestDay = boot.latestDay;

  // categories
  const catList = $("#catList");
  catList.innerHTML = (boot.categories || [])
    .filter((c) => (boot.categoryCounts[c] || 0) > 0)
    .sort((a, b) => (boot.categoryCounts[b] || 0) - (boot.categoryCounts[a] || 0))
    .map((c) => `<span class="chip ${CAT_STYLE[c] || ""}" data-cat="${esc(c)}">${esc(c)}<span class="cnt">${boot.categoryCounts[c] || 0}</span></span>`)
    .join("");

  // days
  const dayList = $("#dayList");
  dayList.innerHTML = (s.days || [])
    .map((d) => `<div class="day-item" data-day="${d.date}"><span>${dayLabel(d.date)}</span><span class="d-cnt">${d.count}</span></div>`)
    .join("");

  setStatus(boot.llmOk ? "模型网关在线 · 就绪" : "模型网关离线（总结将不可用）", boot.llmOk ? "ok" : "err");
}

// ── digest ───────────────────────────────
async function loadDigest(date) {
  const wrap = $("#digestWrap");
  const d = date || state.date || state.latestDay;
  if (!d) { wrap.innerHTML = ""; return; }
  let dg = state.digestCache[d];
  if (dg === undefined) {
    dg = await api("/api/digest?date=" + encodeURIComponent(d));
    state.digestCache[d] = dg;
  }
  if (!dg) {
    wrap.innerHTML = `
      <div class="digest-card">
        <div class="digest-head"><span class="digest-badge">AI 日报</span><span class="digest-title">${dayLabel(d)}</span></div>
        <div class="empty-digest">这一天还没有生成日报。点击右上角「生成日报」自动汇总当日 AI 大事。</div>
      </div>`;
    return;
  }
  const hot = (dg.hotTopics || []).map((h) => `
    <div class="hot-item" data-ids="${(h.ids || []).join(",")}">
      <div class="hot-title">${esc(h.title)}</div>
      <div class="hot-sum">${esc(h.summary)}</div>
      ${h.ids && h.ids.length ? `<div class="hot-more">查看 ${h.ids.length} 条相关推文 →</div>` : ""}
    </div>`).join("");
  wrap.innerHTML = `
    <div class="digest-card">
      <div class="digest-head">
        <span class="digest-badge">AI 日报</span>
        <span class="digest-title">${dayLabel(d)} · 每日 AI 大事</span>
        <span class="digest-date">${dg.stats ? dg.stats.count : ""} 条 · 生成于 ${fmtShort(dg.generatedAt)}</span>
      </div>
      <div class="digest-overview">${esc(dg.overview)}</div>
      ${hot ? `<div class="hot-list">${hot}</div>` : ""}
    </div>`;
}

// ── tweets ───────────────────────────────
function queryFromState() {
  const q = new URLSearchParams();
  q.set("page", state.page); q.set("pageSize", state.pageSize); q.set("sort", state.sort);
  if (state.q) q.set("q", state.q);
  if (state.category) q.set("category", state.category);
  if (state.date) q.set("date", state.date);
  if (state.view === "ai") q.set("ai", "1");
  if (state.view === "media") q.set("hasMedia", "1");
  if (state.view === "article") q.set("article", "1");
  if (state.view === "hot" && state.ids.length) q.set("ids", state.ids.join(","));
  return q.toString();
}

async function loadTweets() {
  const feed = $("#feed");
  feed.innerHTML = `<div class="empty">加载中…</div>`;
  const data = await api("/api/tweets?" + queryFromState());
  $("#viewTitle").textContent = VIEW_TITLE[state.view] || "推文";
  const label = state.date ? dayLabel(state.date) : (state.category ? "分类：" + state.category : "");
  $("#viewSub").textContent = `${data.total} 条${label ? " · " + label : ""}`;
  if (!data.items.length) { feed.innerHTML = `<div class="empty">没有符合条件的推文</div>`; renderPager(0); return; }
  feed.innerHTML = data.items.map(cardHTML).join("");
  renderPager(data.total);
}

function cardHTML(t) {
  const e = t.enrich || {};
  const cats = (e.categories || []).map((c) => `<span class="mini-chip ${CAT_STYLE[c] || ""}">${esc(c)}</span>`).join("");
  const type = t.isArticle ? ["文章", "article"] : (t.videoPoster ? ["视频", "video"] : ((t.mediaUrls && t.mediaUrls.length) ? ["图片", "image"] : ["文本", ""]));
  const media = mediaHTML(t);
  const quote = t.quotedTweet ? `<div class="quote"><div class="q-name">${esc(t.quotedTweet.author || t.quotedTweet.handle || "引用")} ${esc(t.quotedTweet.handle || "")}</div>${esc((t.quotedTweet.text || "").slice(0, 220))}</div>` : "";
  const longText = (t.text || "").length > 180;
  const summary = e.summary ? `<div class="ai-sum"><span class="ai-badge">AI</span><div>${esc(e.summary)}</div></div>` : "";
  const hasTr = e.translation && e.translation.trim();
  return `
  <article class="card" data-id="${esc(t.id)}">
    <div class="card-head">
      ${avatarHTML(t)}
      <div class="author">
        <div class="author-name">${esc(t.authorName)}</div>
        <div class="author-handle">${esc(t.authorHandle)} · ${timeAgo(t.timestamp)}</div>
      </div>
      <span class="type-pill ${type[1]}">${type[0]}</span>
    </div>
    ${t.text ? `<div class="tw-text">${esc(t.text)}</div>` : ""}
    ${longText ? `<button class="expand-btn" data-act="expand">展开全文 ↓</button>` : ""}
    ${media}
    ${summary}
    ${hasTr ? `<div class="tr-box hidden">${esc(e.translation)}</div>` : ""}
    ${quote}
    ${linkCardHTML(t.linkCard)}
    <div class="card-foot">
      <span class="meta">${fmtShort(t.timestamp)}</span>
      ${credBadge(t.enrich)}
      <div class="card-cats">${cats}</div>
      <div class="card-actions">
        ${hasTr ? `<button class="mini-btn" data-act="tr">译</button>` : ""}
        <button class="mini-btn" data-act="detail">详情</button>
        <a class="mini-btn" href="${esc(t.url)}" target="_blank" rel="noopener">原文 ↗</a>
      </div>
    </div>
  </article>`;
}

function linkCardHTML(lc) {
  if (!lc || (!lc.title && !lc.image)) return "";
  return `<a class="linkcard" href="${esc(lc.url || "#")}" target="_blank" rel="noopener">
    ${lc.image ? `<img src="${esc(lc.image)}" loading="lazy" referrerpolicy="no-referrer">` : ""}
    <div><div class="lc-title">${esc(lc.title || "")}</div><div class="lc-desc">${esc((lc.description || "").slice(0, 90))}</div></div></a>`;
}

function mediaHTML(t) {
  if (t.videoPoster) {
    return `<div class="media-grid n1"><a class="media-item" href="${esc(t.url)}" target="_blank" rel="noopener"><img src="${esc(t.videoPoster)}" loading="lazy" referrerpolicy="no-referrer"><div class="video-badge"><span>▶</span></div></a></div>`;
  }
  const urls = (t.mediaUrls && t.mediaUrls.length) ? t.mediaUrls : (t.mediaUrl ? [t.mediaUrl] : []);
  const clean = urls.filter((u) => u && !/profile_images/.test(u)).slice(0, 4);
  if (!clean.length) return "";
  const imgs = clean.map((u) => `<a class="media-item" href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" loading="lazy" referrerpolicy="no-referrer"></a>`).join("");
  return `<div class="media-grid n${clean.length}">${imgs}</div>`;
}

function renderPager(total) {
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  const pager = $("#pager");
  if (pages <= 1) { pager.innerHTML = ""; return; }
  pager.innerHTML = `
    <button id="prevPage" ${state.page <= 1 ? "disabled" : ""}>上一页</button>
    <span>第 ${state.page} / ${pages} 页 · 共 ${total} 条</span>
    <button id="nextPage" ${state.page >= pages ? "disabled" : ""}>下一页</button>`;
}

// ── modal ────────────────────────────────
async function openDetail(id) {
  const t = await api("/api/tweet/" + encodeURIComponent(id));
  const e = t.enrich || {};
  const cats = (e.categories || []).map((c) => `<span class="mini-chip ${CAT_STYLE[c] || ""}">${esc(c)}</span>`).join(" ");
  const mediaUrls = (t.mediaUrls && t.mediaUrls.length) ? t.mediaUrls : (t.mediaUrl ? [t.mediaUrl] : []);
  const media = [];
  if (t.videoPoster) media.push(`<a href="${esc(t.url)}" target="_blank" rel="noopener"><img src="${esc(t.videoPoster)}"></a>`);
  mediaUrls.filter((u) => !/profile_images/.test(u)).forEach((u) => media.push(`<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" referrerpolicy="no-referrer"></a>`));
  $("#modalBody").innerHTML = `
    <div class="m-author">
      ${avatarHTML(t)}
      <div><div class="m-name">${esc(t.authorName)}</div><div class="m-handle">${esc(t.authorHandle)} · ${fmtShort(t.timestamp)}</div></div>
    </div>
    ${cats ? `<div class="card-cats">${cats}</div>` : ""}
    <div class="m-text">${esc(t.text || "（无正文）")}</div>
    ${e.summary ? `<div class="m-section-title">AI 总结</div><div class="ai-sum"><span class="ai-badge">AI</span><div>${esc(e.summary)}</div></div>` : ""}
    ${credSection(e)}
    ${e.translation ? `<div class="m-section-title">中文翻译</div><div class="tr-box">${esc(e.translation)}</div>` : ""}
    ${e.keywords && e.keywords.length ? `<div class="m-section-title">关键词</div><div class="card-cats">${e.keywords.map((k) => `<span class="mini-chip">${esc(k)}</span>`).join(" ")}</div>` : ""}
    ${media.length ? `<div class="m-section-title">媒体</div><div class="m-media">${media.join("")}</div>` : ""}
    ${t.quotedTweet ? `<div class="m-section-title">引用推文</div><div class="quote"><div class="q-name">${esc(t.quotedTweet.author || "")} ${esc(t.quotedTweet.handle || "")}</div>${esc(t.quotedTweet.text || "")}</div>` : ""}
    ${t.linkCard ? `<div class="m-section-title">链接卡片</div>${linkCardHTML(t.linkCard)}` : ""}
    <div class="m-section-title">原文</div>
    <a class="m-link" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url)}</a>`;
  $("#modal").classList.remove("hidden");
}

// ── jobs ─────────────────────────────────
function setBusy(busy) {
  ["#btnFetch", "#btnEnrich", "#btnDigest", "#btnImport"].forEach((s) => { const el = $(s); if (el) el.disabled = busy; });
}
async function watchJob(jobId, label) {
  setBusy(true);
  setStatus(label + " 运行中…", "run");
  const timer = setInterval(async () => {
    try {
      const j = await api("/api/job?id=" + jobId);
      if (j.log && j.log.length) setStatus(label + "：" + j.log[j.log.length - 1], "run");
      if (j.status !== "running") {
        clearInterval(timer);
        setBusy(false);
        if (j.status === "done") { toast(label + " 完成"); setStatus(label + " 完成", "ok"); }
        else { toast(label + " 失败"); setStatus(label + " 失败：" + ((j.result && j.result.error) || ""), "err"); }
        state.digestCache = {};
        await loadBootstrap();
        if (state.view === "overview") await loadDigest();
        await loadTweets();
      }
    } catch (e) { /* keep polling */ }
  }, 1500);
}

// ── events ───────────────────────────────
function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.view = btn.dataset.view; state.page = 1; state.ids = []; state.category = "";
      if (state.view === "overview") { state.date = state.date || state.latestDay; }
      else { state.date = ""; }
      if (state.view !== "overview") $("#digestWrap").innerHTML = "";
      document.querySelectorAll("#catList .chip").forEach((c) => c.classList.remove("active"));
      if (state.view === "overview") loadDigest();
      loadTweets();
    });
  });

  $("#catList").addEventListener("click", (ev) => {
    const chip = ev.target.closest(".chip"); if (!chip) return;
    const cat = chip.dataset.cat;
    const active = chip.classList.contains("active");
    document.querySelectorAll("#catList .chip").forEach((c) => c.classList.remove("active"));
    if (active) { state.category = ""; } else { chip.classList.add("active"); state.category = cat; }
    if (state.category) { state.view = "all"; state.date = ""; $("#digestWrap").innerHTML = ""; document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === "all")); }
    state.page = 1; loadTweets();
  });

  $("#dayList").addEventListener("click", (ev) => {
    const item = ev.target.closest(".day-item"); if (!item) return;
    const day = item.dataset.day;
    document.querySelectorAll(".day-item").forEach((d) => d.classList.toggle("active", d.dataset.day === day));
    state.date = day; state.view = "overview"; state.page = 1; state.ids = []; state.category = "";
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === "overview"));
    loadDigest(day); loadTweets();
  });

  let tmr;
  $("#search").addEventListener("input", (e) => {
    clearTimeout(tmr);
    tmr = setTimeout(() => { state.q = e.target.value; state.page = 1; loadTweets(); }, 260);
  });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; state.page = 1; loadTweets(); });

  $("#feed").addEventListener("click", async (ev) => {
    const card = ev.target.closest(".card"); if (!card) return;
    const id = card.dataset.id;
    const act = ev.target.closest("[data-act]");
    if (act) {
      const a = act.dataset.act;
      if (a === "expand") {
        const tw = card.querySelector(".tw-text");
        tw.classList.toggle("expanded");
        act.textContent = tw.classList.contains("expanded") ? "收起 ↑" : "展开全文 ↓";
      } else if (a === "tr") {
        const tr = card.querySelector(".tr-box");
        if (tr) { tr.classList.toggle("hidden"); act.classList.toggle("on"); }
      } else if (a === "detail") {
        openDetail(id);
      }
      return;
    }
    if (ev.target.closest("a")) return;
    openDetail(id);
  });

  $("#digestWrap").addEventListener("click", (ev) => {
    const hot = ev.target.closest(".hot-item"); if (!hot) return;
    const ids = (hot.dataset.ids || "").split(",").filter(Boolean);
    if (!ids.length) return;
    state.view = "hot"; state.ids = ids; state.date = ""; state.category = ""; state.page = 1;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    $("#digestWrap").innerHTML = "";
    loadTweets();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("#pager").addEventListener("click", (ev) => {
    if (ev.target.id === "prevPage") { state.page = Math.max(1, state.page - 1); loadTweets(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    if (ev.target.id === "nextPage") { state.page = state.page + 1; loadTweets(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  });

  $("#modalClose").addEventListener("click", () => $("#modal").classList.add("hidden"));
  $("#modal").addEventListener("click", (ev) => { if (ev.target.id === "modal") $("#modal").classList.add("hidden"); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#modal").classList.add("hidden"); });

  $("#btnFetch").addEventListener("click", async () => {
    try { const r = await api("/api/fetch", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); watchJob(r.jobId, "抓取新推送"); }
    catch (e) { toast("启动抓取失败: " + e.message); }
  });
  $("#btnEnrich").addEventListener("click", async () => {
    try { const r = await api("/api/enrich", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); watchJob(r.jobId, "AI 总结"); }
    catch (e) { toast("启动总结失败: " + e.message); }
  });
  $("#btnDigest").addEventListener("click", async () => {
    try {
      const date = state.date || state.latestDay;
      const r = await api("/api/digest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date }) });
      watchJob(r.jobId, "生成日报");
    } catch (e) { toast("启动日报失败: " + e.message); }
  });
  $("#btnImport").addEventListener("click", async () => {
    try {
      setStatus("导入最新导出…", "run");
      const r = await api("/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "C:/Users/yue/Downloads/twitter_likes_export.json" }) });
      toast(`导入完成：新增 ${r.added}，更新 ${r.updated}`);
      setStatus("导入完成", "ok");
      state.digestCache = {};
      await loadBootstrap(); await loadTweets();
    } catch (e) { toast("导入失败: " + e.message); setStatus("导入失败", "err"); }
  });
}

// ── init ─────────────────────────────────
(async function init() {
  bindEvents();
  try {
    await loadBootstrap();
    state.date = state.latestDay || "";
    if (!state.date) state.view = "all";
    document.querySelectorAll(".day-item").forEach((d) => d.classList.toggle("active", d.dataset.day === state.date));
    if (state.view === "overview") await loadDigest(state.date);
    await loadTweets();
  } catch (e) {
    setStatus("加载失败: " + e.message, "err");
    $("#feed").innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
})();
