// Twitter Likes 自动抓取（ego-browser 脚本）
// 运行: ego-browser nodejs -e "await import('file:///C:/Users/yue/Desktop/每日ai大事/scripts/fetch_likes.mjs')"
// 说明: 复刻 Twitter Likes Organizer 的 DOM 解析逻辑，滚动 Likes 页抓取，输出到 data/incoming/
const fs = await import("node:fs/promises");
const path = await import("node:path");

const WORK = "C:/Users/yue/Desktop/每日ai大事";
const DATA = path.join(WORK, "data");
const INCOMING = path.join(DATA, "incoming");

async function readJson(p, def) {
  try { const s = await fs.readFile(p, "utf8"); return JSON.parse(s.replace(/^\uFEFF/, "")); } catch { return def; }
}

const cfg = await readJson(path.join(DATA, "config.json"), {});
const db = await readJson(path.join(DATA, "db.json"), { tweets: {} });
const knownIds = new Set(Object.keys(db.tweets || {}));
const TARGET = cfg.target || "home"; // "home" | "likes"
const MODE = cfg.mode || (TARGET === "home" ? "full" : "incremental");
const MAX_SCROLLS = Number(cfg.maxScrolls || 500);
const MAX_RUNTIME = Number(cfg.maxRuntimeMs || 300000);
const MIN_DELAY = Number(cfg.minDelayMs || 2400);
const MAX_DELAY = Number(cfg.maxDelayMs || 4400);
const PROFILE = cfg.profileId || "Profile 1";

// ── 页面内：展开被截断的长推文 ──────────────────────────────
const EXPAND_FN = () => {
  const articles = document.querySelectorAll('article[data-testid="tweet"]');
  let expanded = 0;
  articles.forEach((article) => {
    const showMore = article.querySelector('[data-testid="tweet-text-show-more-link"]');
    if (showMore) { showMore.click(); expanded++; return; }
    const clickables = article.querySelectorAll('div[role="button"], span[role="link"], a[role="link"]');
    for (const el of clickables) {
      const t = (el.textContent || "").trim();
      if (t === "Show more" || t === "显示更多" || t === "もっと見る") { el.click(); expanded++; break; }
    }
  });
  return expanded;
};

// ── 页面内：解析当前所有 article[data-testid=tweet] ─────────
const EXTRACT_FN = () => {
  const TWITTER_EPOCH = 1288834974657n;
  const extractTweetId = (url) => {
    const m = String(url || "").match(/\/(?:status|article)\/(\d+)/);
    return m ? m[1] : null;
  };
  const tsFromId = (id) => {
    try {
      if (!id || !/^\d+$/.test(String(id))) return null;
      const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH);
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    } catch { return null; }
  };

  const articles = document.querySelectorAll('article[data-testid="tweet"]');
  const out = [];
  if (!window.__TLO_SEEN) window.__TLO_SEEN = new Set();
  articles.forEach((article) => {
    try {
      const userNames = article.querySelectorAll('div[data-testid="User-Name"] a');
      let authorName = "Unknown", authorHandle = "Unknown";
      if (userNames.length >= 2) { authorName = userNames[0].innerText; authorHandle = userNames[1].innerText; }
      else if (userNames.length === 1) { authorName = userNames[0].innerText; }
      let authorAvatar = null;
      const avEl = article.querySelector('div[data-testid="Tweet-User-Avatar"] img') || article.querySelector('img[src*="profile_images"]');
      if (avEl && avEl.src) authorAvatar = avEl.src;
      let authorVerified = false;
      if (article.querySelector('[data-testid="User-Name"] svg[data-testid="icon-verified"], [data-testid="User-Name"] svg[aria-label*="Verified"], [data-testid="User-Name"] svg[aria-label*="认证"]')) authorVerified = true;

      const timeEl = article.querySelector('time');
      const linkEl = timeEl ? timeEl.closest('a') : null;
      const tweetUrl = linkEl ? linkEl.href : window.location.href;
      const tweetId = extractTweetId(tweetUrl);
      if (!tweetId) return;
      if (window.__TLO_SEEN.has(tweetId)) return;
      window.__TLO_SEEN.add(tweetId);
      const timestamp = timeEl ? timeEl.getAttribute('datetime') : (tsFromId(tweetId) || new Date().toISOString());

      let textEl = article.querySelector('div[data-testid="tweetText"]');
      let text = textEl ? textEl.innerText : "";
      let isArticle = false;

      const articleReadView = article.querySelector('[data-testid="twitterArticleReadView"]');
      const articleRichText = article.querySelector('[data-testid="twitterArticleRichTextView"]');
      const articleTitle = article.querySelector('[data-testid="twitter-article-title"]');
      const longformText = article.querySelector('[data-testid="longformRichTextComponent"]');
      if (articleReadView || articleRichText || articleTitle || longformText) {
        isArticle = true;
        const titleText = articleTitle ? articleTitle.innerText.trim() : "";
        const bodyText = longformText ? longformText.innerText.trim() : (articleRichText ? articleRichText.innerText.trim() : "");
        if (titleText && bodyText) text = `${titleText}\n\n${bodyText}`;
        else if (titleText) text = titleText;
        else if (bodyText) text = bodyText;
      }

      if (!isArticle) {
        const noteContent = article.querySelector('[data-testid="note-content"]');
        if (noteContent && noteContent.innerText.length > text.length) text = noteContent.innerText;
      }

      if (textEl && !isArticle) {
        const parent = textEl.parentElement;
        if (parent) {
          const allTextDivs = parent.querySelectorAll('div[data-testid="tweetText"]');
          if (allTextDivs.length > 1) {
            let combined = '';
            allTextDivs.forEach((d) => { combined += d.innerText + '\n'; });
            combined = combined.trim();
            if (combined.length > text.length) text = combined;
          }
        }
      }

      if (!isArticle && String(tweetUrl).includes('/article/')) isArticle = true;

      if (!text || !text.trim()) {
        const autoDirs = article.querySelectorAll('div[dir="auto"]');
        let longest = "";
        autoDirs.forEach((div) => { const t = div.innerText.trim(); if (t.length > longest.length && t.length > 10) longest = t; });
        if (longest) text = longest;
      }

      // Quote tweet
      let quotedTweet = null;
      const quoteTweetEl = article.querySelector('[data-testid="quoteTweet"]');
      if (quoteTweetEl) {
        try {
          const qtUserName = quoteTweetEl.querySelector('div[data-testid="User-Name"]');
          const qtAuthor = qtUserName ? qtUserName.innerText.split('\n')[0] : "";
          const qtHandle = qtUserName ? (qtUserName.innerText.split('\n')[1] || "") : "";
          const qtTextEl = quoteTweetEl.querySelector('[data-testid="tweetText"]');
          const qtText = qtTextEl ? qtTextEl.innerText : "";
          const qtArticleCover = quoteTweetEl.querySelector('[data-testid="article-cover-image"]');
          const qtInner = quoteTweetEl.innerText || '';
          const qtHasArticle = /\bArticle\b/.test(qtInner) || qtInner.includes('文章');
          let qtIsArticle = !!(qtArticleCover || qtHasArticle);
          let qtImage = null;
          if (qtArticleCover) { const c = qtArticleCover.querySelector('img'); qtImage = c ? c.src : null; }
          if (!qtImage) { const i = quoteTweetEl.querySelector('div[data-testid="tweetPhoto"] img'); qtImage = i ? i.src : null; }
          if (!qtImage) {
            for (const img of quoteTweetEl.querySelectorAll('img')) {
              if (img.src && !img.src.includes('profile_images') && !img.src.includes('emoji')) { qtImage = img.src; break; }
            }
          }
          const qtLink = quoteTweetEl.querySelector('a[href*="/status/"], a[href*="/article/"]');
          const qtUrl = qtLink ? qtLink.href : null;

          let qtLinkCard = null;
          const qtCard = quoteTweetEl.querySelector('div[data-testid="card.wrapper"]');
          if (qtCard) {
            const qtCardImg = qtCard.querySelector('img');
            let qtTexts = [];
            qtCard.querySelectorAll('div[dir="auto"], span').forEach((el) => {
              const t = el.innerText.trim();
              if (t && t !== "From" && !t.includes(".com") && t.length > 2 && t !== "Read more" && t !== "Article" && t !== "文章") qtTexts.push(t);
            });
            qtTexts = [...new Set(qtTexts)];
            const qtCardTitle = qtTexts[0] || "";
            const qtCardDesc = qtTexts.length > 1 ? qtTexts.slice(1).join(' ') : "";
            const qtIcon = qtCard.querySelector('svg[aria-label="Article"], svg[aria-label="文章"]');
            const qtCardInner = qtCard.innerText || '';
            const qtCardLabel = /\bArticle\b/.test(qtCardInner) || qtCardInner.includes('文章');
            let qtCardUrl = false;
            qtCard.querySelectorAll('a').forEach((a) => { if (a.href && a.href.includes('/article/')) qtCardUrl = true; });
            const qtParent = qtCard.closest('a');
            if (qtParent && qtParent.href && qtParent.href.includes('/article/')) qtCardUrl = true;
            const qtCardIsArticle = !!(qtIcon || qtCardLabel || qtArticleCover || qtCardUrl || qtCardInner.includes('Read more'));
            if (qtCardIsArticle) qtIsArticle = true;
            if (qtCardImg || qtCardTitle) qtLinkCard = { title: qtCardTitle, description: qtCardDesc, image: qtCardImg ? qtCardImg.src : null, url: (qtParent && qtParent.href) || qtUrl, isArticle: qtCardIsArticle };
            if (!qtImage && qtCardImg) qtImage = qtCardImg.src;
          }
          if (!qtIsArticle && quoteTweetEl.querySelectorAll('a[href*="/article/"]').length > 0) qtIsArticle = true;
          quotedTweet = { author: qtAuthor, handle: qtHandle, text: qtText, image: qtImage, url: qtUrl, isArticle: qtIsArticle, linkCard: qtLinkCard };
          if (qtIsArticle) isArticle = true;
        } catch {}
      }

      // Media
      const mediaUrls = [];
      let videoPoster = null;
      article.querySelectorAll('div[data-testid="tweetPhoto"] img').forEach((img) => {
        if (quoteTweetEl && quoteTweetEl.contains(img)) return;
        if (img.src) mediaUrls.push(img.src);
      });
      if (isArticle && mediaUrls.length === 0 && !quotedTweet) {
        article.querySelectorAll('[data-testid="twitterArticleReadView"] img, [data-testid="twitterArticleRichTextView"] img, [data-testid="longformRichTextComponent"] img, [data-testid="article-cover-image"] img').forEach((img) => {
          if (img.src && !img.src.includes('emoji')) mediaUrls.push(img.src);
        });
        if (mediaUrls.length === 0) {
          article.querySelectorAll('img').forEach((img) => {
            if (quoteTweetEl && quoteTweetEl.contains(img)) return;
            if (img.src && !img.src.includes('profile_images') && !img.src.includes('emoji') && !img.src.includes('hashflags') && (img.width > 100 || img.naturalWidth > 100)) mediaUrls.push(img.src);
          });
        }
      }
      const videoComponent = article.querySelector('div[data-testid="videoComponent"]');
      if (videoComponent) {
        const poster = videoComponent.querySelector('video') ? videoComponent.querySelector('video').poster : null;
        const fb = videoComponent.querySelector('img');
        videoPoster = poster || (fb ? fb.src : null);
      }

      // Link card
      let linkCard = null;
      let cardWrapper = article.querySelector('div[data-testid="card.wrapper"]');
      if (cardWrapper && quoteTweetEl && quoteTweetEl.contains(cardWrapper)) cardWrapper = null;
      if (cardWrapper) {
        try {
          const cardText = cardWrapper.innerText || '';
          const articleIcon = cardWrapper.querySelector('svg[aria-label="Article"], svg[aria-label="文章"], svg[aria-label="記事"]');
          const hasArticleLabel = /\bArticle\b/.test(cardText) || cardText.includes('文章');
          const hasCover = !!cardWrapper.querySelector('[data-testid="article-cover-image"]');
          let hasUrl = false;
          cardWrapper.querySelectorAll('a').forEach((a) => { if (a.href && a.href.includes('/article/')) hasUrl = true; });
          const parentLink = cardWrapper.closest('a');
          if (parentLink && parentLink.href && parentLink.href.includes('/article/')) hasUrl = true;
          const hasReadMore = cardText.includes('Read more');
          if (articleIcon || hasArticleLabel || hasCover || hasUrl || hasReadMore) isArticle = true;
          const cardImg = cardWrapper.querySelector('img');
          let texts = [];
          cardWrapper.querySelectorAll('div[dir="auto"], span').forEach((el) => {
            const t = el.innerText.trim();
            if (t && t !== "From" && !t.includes(".com") && t.length > 2 && t !== "Read more" && t !== "Article" && t !== "文章") texts.push(t);
          });
          texts = [...new Set(texts)];
          const cardTitle = texts[0] || "";
          const cardDesc = texts.length > 1 ? texts.slice(1).join(' ') : "";
          if (cardImg || cardTitle) linkCard = { title: cardTitle, description: cardDesc, image: cardImg ? cardImg.src : null, url: parentLink ? parentLink.href : null, isArticle: isArticle };
        } catch {}
      }
      if (!isArticle) {
        for (const link of article.querySelectorAll('a[href*="/article/"]')) {
          if (quoteTweetEl && quoteTweetEl.contains(link)) continue;
          isArticle = true;
          if (!linkCard) {
            const lp = link.closest('div') || link.parentElement;
            const ni = lp ? lp.querySelector('img') : null;
            const nt = lp ? lp.querySelector('div[dir="auto"]') : null;
            linkCard = { title: nt ? nt.innerText.trim() : "", description: "", image: ni ? ni.src : null, url: link.href, isArticle: true };
          }
          break;
        }
      }
      if (!isArticle && !cardWrapper) {
        const cover = article.querySelector('[data-testid="article-cover-image"]');
        if (cover && !(quoteTweetEl && quoteTweetEl.contains(cover))) {
          isArticle = true;
          const ci = cover.querySelector('img');
          if (ci && !linkCard) linkCard = { title: text.substring(0, 100), description: "", image: ci.src, url: tweetUrl, isArticle: true };
        }
      }
      if (linkCard && (isArticle || text.length < 20)) {
        const ct = [linkCard.title, linkCard.description].filter(Boolean).join(' - ');
        if (ct) text = text ? `${text}\n[Article] ${ct}` : ct;
      }

      const mediaUrl = mediaUrls.length > 0 ? mediaUrls[0] : (videoPoster || null);
      out.push({
        id: tweetId, authorName, authorHandle, authorAvatar, authorVerified, timestamp, text, url: tweetUrl,
        mediaUrl, mediaUrls, videoPoster, linkCard, quotedTweet, isArticle,
        scrapedAt: new Date().toISOString()
      });
    } catch {}
  });
  return out;
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function rand(a, b) { return a + Math.random() * (b - a); }

const SPACE = "tlo-fetch-" + Date.now();
let task;
try { task = await taskSpace(SPACE, { profileId: PROFILE }); }
catch (e) { task = await taskSpace(SPACE); }
let page = null;
try { const ps = await task.pages(); if (ps && ps.length) page = ps[0]; } catch {}
if (!page) page = await task.newPage();

// 采集状态（放外层，watchdog 也能落盘）
const collected = new Map();
let scrolls = 0, noChange = 0, noNew = 0, reason = "max_scrolls";
let handle = cfg.handle || null;
let result = { ok: false };
const START_TS = new Date().toISOString();

async function persist(finalReason) {
  const tweets = [...collected.values()];
  await fs.mkdir(INCOMING, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outFile = path.join(INCOMING, `fetch-${stamp}.json`);
  const payload = { meta: { source: "ego-fetch", handle, mode: MODE, reason: finalReason, scrolls, startedAt: START_TS, totalCollected: tweets.length, knownBefore: knownIds.size }, tweets };
  await fs.writeFile(outFile, JSON.stringify(payload), "utf8");
  return { outFile, count: tweets.length, newCount: tweets.filter((t) => !knownIds.has(t.id)).length };
}

// 硬超时：卡死时先把已采集数据落盘再退出，绝不空手而归
const watchdog = setTimeout(async () => {
  try {
    const r = await persist("watchdog_timeout");
    result = { ok: true, ...r, reason: "watchdog_timeout", scrolls };
    console.log("RESULT:" + JSON.stringify(result));
  } catch (e) {
    console.log("RESULT:" + JSON.stringify({ ok: false, error: "watchdog:" + e.message }));
  }
  try { await task.finish({ keep: false }); } catch {}
  process.exit(0);
}, MAX_RUNTIME);

async function go(url) {
  for (let i = 0; i < 2; i++) {
    try { await page.goto(url, { timeout: 60000 }); return; }
    catch (e) { if (i === 1) throw e; await new Promise((r) => setTimeout(r, 1500)); }
  }
}
try {
  await go("https://x.com/home");
  await page.waitForTimeout(4000);
  if (!handle) {
    handle = await page.evaluate(() => {
      const a = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
      return a ? a.getAttribute('href').replace(/^\//, '') : null;
    });
  }
  if (!handle) throw new Error("NOT_LOGGED_IN");

  let feedUrl;
  if (TARGET === "home") {
    feedUrl = "https://x.com/home";
    // 确保在“为你推荐/For You”标签
    await page.evaluate(() => {
      const tabs = document.querySelectorAll('[role="tab"], a[role="tab"], div[role="tab"]');
      for (const t of tabs) {
        const s = (t.innerText || "").trim();
        if (s === "为你推荐" || s === "For you" || s === "For You") { t.click(); return; }
      }
    });
    await page.waitForTimeout(1500);
  } else {
    feedUrl = `https://x.com/${handle}/likes`;
  }
  console.log("open", feedUrl);
  await go(feedUrl);
  await page.waitForTimeout(5000);

  while (scrolls < MAX_SCROLLS) {
    const heightBefore = await page.evaluate(() => document.body.scrollHeight);
    await page.evaluate(EXPAND_FN);
    const batch = await page.evaluate(EXTRACT_FN);
    let addedNewToStore = 0, addedTotal = 0;
    for (const t of batch) {
      if (!collected.has(t.id)) { collected.set(t.id, t); addedTotal++; }
      if (!knownIds.has(t.id)) addedNewToStore++;
    }
    // incremental: 连续多轮没有“库里没有的新推”则判定已追平
    if (MODE === "incremental") {
      if (addedNewToStore === 0) noNew++; else noNew = 0;
      if (noNew >= 3 && scrolls > 3) { reason = "incremental_done"; break; }
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(rand(MIN_DELAY, MAX_DELAY));
    const heightAfter = await page.evaluate(() => document.body.scrollHeight);
    if (heightAfter <= heightBefore) noChange++; else noChange = 0;
    scrolls++;
    if (scrolls % 10 === 0) console.log(`scroll ${scrolls}, collected=${collected.size}, noChange=${noChange}`);
    if (noChange >= 3) { reason = "end_of_feed"; break; }
  }

  const r = await persist(reason);
  result = { ok: true, ...r, reason, scrolls };
} catch (e) {
  try {
    if (collected.size > 0) { const r = await persist("error_partial"); result = { ok: true, ...r, reason: "error_partial", scrolls, warning: (e && e.message) || String(e) }; }
    else { result = { ok: false, error: (e && e.message) || String(e) }; }
  } catch { result = { ok: false, error: (e && e.message) || String(e) }; }
} finally {
  clearTimeout(watchdog);
  try { await task.finish({ keep: false }); } catch {}
}
console.log("RESULT:" + JSON.stringify(result));
