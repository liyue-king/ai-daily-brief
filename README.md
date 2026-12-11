# AI 大事记 · AI Daily Brief

> 自动抓取 X（Twitter）首页「为你推荐」信息流 → AI 总结 / 翻译 / 多标签分类 → 生成每日 AI 日报 → 完整可读看板。

[![CI](https://github.com/liyue-king/ai-daily-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/liyue-king/ai-daily-brief/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/liyue-king/ai-daily-brief)](https://github.com/liyue-king/ai-daily-brief/releases)

📦 **下载即用（Chrome 扩展）**：取 [最新 Release](https://github.com/liyue-king/ai-daily-brief/releases/latest) 里的 `ai-daily-brief-extension-*.zip`，解压后在 `chrome://extensions` 用「加载已解压的扩展程序」选中即可。

A self-hosted "daily AI news" pipeline: scrape the X home feed with your own logged-in session, summarize/translate/classify each post with an LLM, and present a clean dashboard with a daily AI briefing. Ships as a **Chrome extension (no backend)** and a **local Node dashboard**.

![preview](docs/preview.png)

## ✨ 特性

- **一键抓取**首页推荐流：内容脚本在页面内滚动 DOM 提取（复刻真人浏览节奏，非隐藏接口）。
- **真实头像**：优先抓取作者 `profile_images` 头像，历史数据用 unavatar 兜底，失败回退渐变首字母。
- **AI 增强**：每条推文生成中文一句话总结、英文自动翻译、12 类细分多标签、关键词、实体。
- **每日 AI 日报**：综述 + 3–6 条热点，热点可点击跳到相关推文。
- **完整内容**：正文可展开全文、图片/视频/引用/链接卡片、**原文出处链接**、详情弹窗。
- **检索**：搜索正文/作者/关键词，按分类、日期筛选，最新/最早排序。
- **数据本地**：扩展用 `chrome.storage`，本地版用 `data/db.json`，隐私可控。

## 📦 两种形态

### 方式一：Chrome 扩展（推荐，零后端）

1. 下载并解压 `extension/`（或打包好的 zip）。
2. 打开 `chrome://extensions` → 开启「开发者模式」。
3. 「加载已解压的扩展程序」→ 选择**含 `manifest.json` 的那一层文件夹**。
4. 工具栏点「AI」图标 →「打开看板」。
5. 看板里点「抓取新推送」（需已在浏览器登录 x.com）。

> 数据存在插件本地；首次打开若本机跑着本地服务（8787），会自动导入历史数据。

### 方式二：本地 Node 看板

要求 Node 18+，无需 npm 依赖：

```bash
node app/server.mjs
# 打开 http://127.0.0.1:8787
```

本地版抓取使用 [ego-browser](https://ego.app) 复用你的 Chrome 登录态：

```bash
ego-browser import --browser chrome --profile Default
```

或直接「导入最新导出」按钮导入插件导出的 JSON。

## 🔌 模型接入（AI 总结）

- 默认使用**本机 llm 网关**（OpenAI 兼容）：`https://api.deepseek.com/v1`，Key `llm`。
- 也可在扩展「设置 → 提供商预设」里一键切换 **DeepSeek / OpenAI / Ollama / 自定义**，填你自己的 Key 即可。
- 本地版通过环境变量配置：`LLM_BASE`、`LLM_KEY`、`LLM_MODEL`。

## ⚙️ 配置

复制 `data/config.example.json` 为 `data/config.json` 后按需修改（本地版抓取用）：

```jsonc
{
  "handle": "your_x_handle",  // 你的 X 账号；留空自动读取
  "target": "home",           // home=首页推荐流；likes=点赞页
  "maxScrolls": 20,           // 每次滚动屏数
  "minDelayMs": 2400,         // 每屏随机等待下限
  "maxDelayMs": 4400,         // 每屏随机等待上限
  "maxRuntimeMs": 480000      // 硬超时
}
```

## 🗂 项目结构

```
.
├─ extension/            # Chrome 扩展（MV3，自包含）
│  ├─ manifest.json
│  ├─ background.js      # 定时/打开看板
│  ├─ content.js         # 在 x.com 页面内滚动抓取
│  ├─ popup.* options.*  # 弹窗 / 设置
│  ├─ dashboard.*        # 看板页
│  └─ lib/               # db / llm / enrich / digest / taxonomy
├─ app/                  # 本地 Node 版（服务 + 前端）
│  ├─ server.mjs
│  ├─ lib/
│  └─ public/
├─ scripts/              # 抓取 / 导入 / 总结 / 日报 / 每日流水线
├─ data/                 # 本地数据（db.json 不入库，见 .gitignore）
└─ docs/preview.png
```

## 🛡 抓取原理与合规

- 在页面内滚动并解析 `article[data-testid="tweet"]` 等 DOM，**不调用非公开接口、不批量点赞/关注**。
- 每屏 2.4–4.4 秒随机停顿，每天抓取量级很小，接近真人浏览。
- 使用**你自己的登录会话**；请仅用于个人信息聚合与研究，并遵守 X 服务条款与当地法律。
- 头像：优先作者真实头像；历史数据用第三方 `unavatar.io` 兜底，离线则回退首字母（可在代码中关闭）。

## ❓常见问题

- **抓取提示「请先登录」**：刷新一下 x.com 再点。
- **总结/日报不生成**：AI 网关未连接，到设置里「测试连接」或填 Key。
- **扩展加载报 `Could not load icon`**：用「文件夹」方式加载，或重新解压新 zip（旧 zip 反斜杠路径问题）。
- **会封号吗**：复用你本人会话、低频、真人节奏，风险很低但不为零，请自行评估。

## 📄 License

[MIT](LICENSE)
