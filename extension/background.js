// Service Worker：定时任务 + 打开看板（重活交给 dashboard 页，避免 SW 被回收）
import { DEFAULT_SETTINGS } from "./lib/db.js";

const DASH = "dashboard.html";
function dashUrl(auto) { return chrome.runtime.getURL(DASH) + (auto ? "?auto=1" : ""); }

async function openOrFocusDashboard(auto) {
  const base = chrome.runtime.getURL(DASH);
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => t.url && t.url.startsWith(base));
  const url = dashUrl(auto);
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true, url });
    if (existing.windowId != null) chrome.windows.update(existing.windowId, { focused: true });
    return existing.id;
  }
  const t = await chrome.tabs.create({ url, active: true });
  return t.id;
}

function nextHourTs(hour) {
  const now = new Date();
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

async function ensureAlarm() {
  const { settings } = await chrome.storage.local.get(["settings"]);
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const all = await chrome.alarms.getAll();
  for (const a of all) if (a.name === "tlo-daily") await chrome.alarms.clear("tlo-daily");
  if (s.autoDaily) {
    chrome.alarms.create("tlo-daily", { when: nextHourTs(Number(s.autoHour || 9)), periodInMinutes: 1440 });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await chrome.storage.local.get(["settings"]);
  if (!settings) await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS } });
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => { ensureAlarm(); });

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "tlo-daily") openOrFocusDashboard(true);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === "OPEN_DASHBOARD") { openOrFocusDashboard(!!msg.auto).then((id) => sendResponse({ ok: true, id })); return true; }
  if (msg.type === "RESCHEDULE") { ensureAlarm().then(() => sendResponse({ ok: true })); return true; }
  if (msg.type === "OPEN_OPTIONS") { chrome.runtime.openOptionsPage(); sendResponse({ ok: true }); return false; }
});
