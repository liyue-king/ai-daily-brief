// 内容脚本：在 x.com 页面内滚动抓取首页「For You」推荐流（复刻已验证的解析逻辑）
(() => {
  if (window.__TLO_CONTENT_LOADED) return;
  window.__TLO_CONTENT_LOADED = true;

  const TWITTER_EPOCH = 1288834974657n;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);

  function getHandle() {
    const a = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    return a ? a.getAttribute("href").replace(/^\//, "") : null;
  }
  function isLoggedIn() {
    return !!document.querySelector('a[data-testid="AppTabBar_Profile_Link"]') || !!document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  }
  function clickForYou() {
    const tabs = document.querySelectorAll('[role="tab"], a[role="tab"], div[role="tab"]');
    for (const t of tabs) {
      const s = (t.innerText || "").trim();
      if (s === "为你推荐" || s === "For you" || s === "For You") { t.click(); return; }
    }
  }

  function expandTruncated() {
    let n = 0;
    document.querySelectorAll('article[data-testid="tweet"]').forEach((article) => {
      const more = article.querySelector('[data-testid="tweet-text-show-more-link"]');
      if (more) { more.click(); n++; return; }
      for (const el of article.querySelectorAll('div[role="button"], span[role="link"], a[role="link"]')) {
        const t = (el.textContent || "").trim();
        if (t === "Show more" || t === "显示更多" || t === "もっと見る") { el.click(); n++; break; }
      }
    });
    return n;
  }

  const extractId = (url) => { const m = String(url || "").match(/\/(?:status|article)\/(\d+)/); return m ? m[1] : null; };
  const tsFromId = (id) => {
    try { if (!id || !/^\d+$/.test(id)) return null; const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH); const d = new Date(ms); return isNaN(d) ? null : d.toISOString(); } catch { return null; }
  };

  function extract() {
    const out = [];
    if (!window.__TLO_SEEN) window.__TLO_SEEN = new Set();
    document.querySelectorAll('article[data-testid="tweet"]').forEach((article) => {
      try {
        const userNames = article.querySelectorAll('div[data-testid="User-Name"] a');
        let authorName = "Unknown", authorHandle = "Unknown";
        if (userNames.length >= 2) { authorName = userNames[0].innerText; authorHandle = userNames[1].innerText; }
        else if (userNames.length === 1) authorName = userNames[0].innerText;
        let authorAvatar = null;
        const avEl = article.querySelector('div[data-testid="Tweet-User-Avatar"] img') || article.querySelector('img[src*="profile_images"]');
        if (avEl && avEl.src) authorAvatar = avEl.src;
        let authorVerified = false;
        if (article.querySelector('[data-testid="User-Name"] svg[data-testid="icon-verified"], [data-testid="User-Name"] svg[aria-label*="Verified"], [data-testid="User-Name"] svg[aria-label*="认证"]')) authorVerified = true;

        const timeEl = article.querySelector('time');
        const linkEl = timeEl ? timeEl.closest('a') : null;
        const tweetUrl = linkEl ? linkEl.href : location.href;
        const tweetId = extractId(tweetUrl);
        if (!tweetId) return;
        if (window.__TLO_SEEN.has(tweetId)) return;
        window.__TLO_SEEN.add(tweetId);
        const timestamp = timeEl ? timeEl.getAttribute('datetime') : (tsFromId(tweetId) || new Date().toISOString());

        let textEl = article.querySelector('div[data-testid="tweetText"]');
        let text = textEl ? textEl.innerText : "";
        let isArticle = false;

        const aRV = article.querySelector('[data-testid="twitterArticleReadView"]');
        const aRT = article.querySelector('[data-testid="twitterArticleRichTextView"]');
        const aTitle = article.querySelector('[data-testid="twitter-article-title"]');
        const longform = article.querySelector('[data-testid="longformRichTextComponent"]');
        if (aRV || aRT || aTitle || longform) {
          isArticle = true;
          const tt = aTitle ? aTitle.innerText.trim() : "";
          const bt = longform ? longform.innerText.trim() : (aRT ? aRT.innerText.trim() : "");
          if (tt && bt) text = `${tt}\n\n${bt}`; else if (tt) text = tt; else if (bt) text = bt;
        }
        if (!isArticle) {
          const note = article.querySelector('[data-testid="note-content"]');
          if (note && note.innerText.length > text.length) text = note.innerText;
        }
        if (textEl && !isArticle) {
          const p = textEl.parentElement;
          if (p) {
            const all = p.querySelectorAll('div[data-testid="tweetText"]');
            if (all.length > 1) { let c = ''; all.forEach((d) => { c += d.innerText + '\n'; }); c = c.trim(); if (c.length > text.length) text = c; }
          }
        }
        if (!isArticle && String(tweetUrl).includes('/article/')) isArticle = true;
        if (!text || !text.trim()) {
          let longest = "";
          article.querySelectorAll('div[dir="auto"]').forEach((d) => { const t = d.innerText.trim(); if (t.length > longest.length && t.length > 10) longest = t; });
          if (longest) text = longest;
        }

        // 引用推文
        let quotedTweet = null;
        const qEl = article.querySelector('[data-testid="quoteTweet"]');
        if (qEl) {
          try {
            const qn = qEl.querySelector('div[data-testid="User-Name"]');
            const qa = qn ? qn.innerText.split('\n')[0] : "";
            const qh = qn ? (qn.innerText.split('\n')[1] || "") : "";
            const qt = qEl.querySelector('div[data-testid="tweetText"]');
            const qLink = qEl.querySelector('a[href*="/status/"], a[href*="/article/"]');
            let qImg = null;
            const qi = qEl.querySelector('div[data-testid="tweetPhoto"] img');
            if (qi) qImg = qi.src;
            quotedTweet = { author: qa, handle: qh, text: qt ? qt.innerText : "", image: qImg, url: qLink ? qLink.href : null, isArticle: /\/article\//.test(qLink ? qLink.href : ""), linkCard: null };
            if (quotedTweet.url && quotedTweet.url.includes('/article/')) isArticle = true;
          } catch {}
        }

        // 媒体
        const mediaUrls = [];
        let videoPoster = null;
        article.querySelectorAll('div[data-testid="tweetPhoto"] img').forEach((img) => {
          if (qEl && qEl.contains(img)) return;
          if (img.src) mediaUrls.push(img.src);
        });
        if (isArticle && mediaUrls.length === 0 && !quotedTweet) {
          article.querySelectorAll('[data-testid="twitterArticleReadView"] img, [data-testid="twitterArticleRichTextView"] img, [data-testid="longformRichTextComponent"] img, [data-testid="article-cover-image"] img').forEach((img) => { if (img.src && !img.src.includes('emoji')) mediaUrls.push(img.src); });
        }
        const vc = article.querySelector('div[data-testid="videoComponent"]');
        if (vc) { const v = vc.querySelector('video'); const fb = vc.querySelector('img'); videoPoster = (v && v.poster) || (fb ? fb.src : null); }

        // 链接卡片
        let linkCard = null;
        let cw = article.querySelector('div[data-testid="card.wrapper"]');
        if (cw && qEl && qEl.contains(cw)) cw = null;
        if (cw) {
          try {
            const ct = cw.innerText || '';
            const icon = cw.querySelector('svg[aria-label="Article"], svg[aria-label="文章"]');
            const hasLabel = /\bArticle\b/.test(ct) || ct.includes('文章');
            const hasCover = !!cw.querySelector('[data-testid="article-cover-image"]');
            let hasUrl = false; cw.querySelectorAll('a').forEach((a) => { if (a.href && a.href.includes('/article/')) hasUrl = true; });
            const parent = cw.closest('a');
            if (parent && parent.href && parent.href.includes('/article/')) hasUrl = true;
            if (icon || hasLabel || hasCover || hasUrl || ct.includes('Read more')) isArticle = true;
            const img = cw.querySelector('img');
            let texts = []; cw.querySelectorAll('div[dir="auto"], span').forEach((el) => { const t = el.innerText.trim(); if (t && t !== "From" && !t.includes(".com") && t.length > 2 && t !== "Read more" && t !== "Article" && t !== "文章") texts.push(t); });
            texts = [...new Set(texts)];
            if (img || texts[0]) linkCard = { title: texts[0] || "", description: texts.length > 1 ? texts.slice(1).join(' ') : "", image: img ? img.src : null, url: parent ? parent.href : null, isArticle };
          } catch {}
        }

        const mediaUrl = mediaUrls.length ? mediaUrls[0] : (videoPoster || null);
        out.push({ id: tweetId, authorName, authorHandle, authorAvatar, authorVerified, timestamp, text, url: tweetUrl, mediaUrl, mediaUrls, videoPoster, linkCard, quotedTweet, isArticle, scrapedAt: new Date().toISOString() });
      } catch {}
    });
    return out;
  }

  async function runScrape(opts = {}) {
    const maxScrolls = Number(opts.maxScrolls || 20);
    const minDelay = Number(opts.minDelay || 2400);
    const maxDelay = Number(opts.maxDelay || 4400);
    window.__TLO_SEEN = new Set();
    const collected = new Map();
    let scrolls = 0, noChange = 0, reason = "max_scrolls";
    if (!isLoggedIn()) return { ok: false, error: "NOT_LOGGED_IN" };
    if (!location.pathname.startsWith("/home")) { location.href = "https://x.com/home"; return { ok: false, error: "NAVIGATING_HOME" }; }
    clickForYou();
    await sleep(1500);
    while (scrolls < maxScrolls) {
      const before = document.body.scrollHeight;
      expandTruncated();
      const batch = extract();
      for (const t of batch) if (!collected.has(t.id)) collected.set(t.id, t);
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(rand(minDelay, maxDelay));
      const after = document.body.scrollHeight;
      if (after <= before) noChange++; else noChange = 0;
      scrolls++;
      if (noChange >= 3) { reason = "end_of_feed"; break; }
    }
    return { ok: true, tweets: [...collected.values()], reason, scrolls, handle: getHandle(), url: location.href };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "TLO_PING") { sendResponse({ ok: true, loggedIn: isLoggedIn(), handle: getHandle(), url: location.href }); return false; }
    if (msg.type === "TLO_SCRAPE") {
      if (window.__tloScraping) { sendResponse({ ok: false, error: "already_running" }); return false; }
      window.__tloScraping = true;
      runScrape(msg.opts || {}).then((r) => sendResponse(r)).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) })).finally(() => { window.__tloScraping = false; });
      return true;
    }
  });
})();
