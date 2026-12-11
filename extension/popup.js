import { loadAll, stats } from "./lib/db.js";

(async () => {
  const db = await loadAll();
  const s = stats(db);
  document.getElementById("total").textContent = s.total;
  document.getElementById("enriched").textContent = s.enriched;
  document.getElementById("days").textContent = s.days.length;
  const last = db.state && db.state.lastImportAt;
  document.getElementById("last").textContent = last ? "上次抓取：" + new Date(last).toLocaleString("zh-CN") : "尚未抓取";
})();

const open = (auto) => chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD", auto }).then(() => window.close());
document.getElementById("fetch").onclick = () => open("fetch");
document.getElementById("open").onclick = () => open("");
document.getElementById("digest").onclick = () => open("digest");
document.getElementById("options").onclick = () => chrome.runtime.openOptionsPage();
