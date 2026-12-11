# AI 大事记 · AI Daily Brief

> 自动抓取 X（Twitter）首页「为你推荐」信息流 → AI 总结 / 翻译 / 多标签分类 → 生成每日 AI 日报 → 完整可读看板。

[![CI](https://github.com/liyue-king/ai-daily-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/liyue-king/ai-daily-brief/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/liyue-king/ai-daily-brief)](https://github.com/liyue-king/ai-daily-brief/releases)

📦 **下载即用（Chrome 扩展）**：取 [最新 Release](https://github.com/liyue-king/ai-daily-brief/releases/latest) 里的 `ai-daily-brief-extension-*.zip`，解压后在 `chrome://extensions` 用「加载已解压的扩展程序」选中即可。

A self-hosted "daily AI news" pipeline: scrape the X home feed with your own logged-in session, summarize/translate/classify each post with any OpenAI-compatible LLM, and present a clean dashboard with a daily AI briefing. Ships as a **Chrome extension (no backend)** and a **local Node dashboard**.

![preview](docs/preview.png)

## ✨ 特性

- **一键抓取**首页推荐流：内容脚本在页面内滚动 DOM 提取（真人浏览节奏，非隐藏接口）。
- **真实头像**：抓取作者 `profile_images` 头像，历史数据用 unavatar 兜底，失败回退渐变首字母。
- **AI 增强**：每条推文生成中文一句话总结、英文自动翻译、12 类细分多标签、关键词、实体。
- **信源可信度**：每条给出「官方 / 较高 / 中等 / 存疑 / 低」+ 简要理由，标记「传闻 / 含具体来源」；X 认证账号头像带蓝色 ✓（AI 评估，**非事实核查**）。
- **每日 AI 日报**：综述 + 3–6 条热点，热点可点击跳到相关推文。
- **完整内容**：正文可展开全文、图片/视频/引用/链接卡片、**原文出处链接**、详情弹窗。
- **检索**：搜索正文/作者/关键词，按分类、日期筛选，最新/最早排序。
- **数据本地**：扩展用 `chrome.storage`，本地版用 `data/db.json`，隐私可控。
- **不预设模型服务商**：抓取与看板开箱即用；AI 总结由你自己接入任意 OpenAI 兼容服务（不配置也能正常浏览）。

## 📦 两种形态

### 方式一：Chrome 扩展（推荐，零后端）

1. 下载并解压 `extension/`（或 Release 里的 zip）。
2. 打开 `chrome://extensions` → 开启「开发者模式」。
3. 「加载已解压的扩展程序」→ 选择**含 `manifest.json` 的那一层文件夹**。
4. 工具栏点「AI」图标 →「打开看板」。
5. 看板里点「抓取新推送」（需已在浏览器登录 x.com）。

> 数据存在插件本地；首次打开若本机跑着本地服务（8787），会自动导入其历史数据。

### 方式二：本地 Node 看板

要求 Node 18+，无 npm 依赖：

```bash
node app/server.mjs
# 打开 http://127.0.0.1:8787
```

本地版抓取使用 [ego-browser](https://ego.app) 复用你的 Chrome 登录态：

```bash
ego-browser import --browser chrome --profile Default
```

或用「导入最新导出」按钮导入插件导出的 JSON。

## 🔌 AI 接入（总结/翻译/分类/日报）

本项目**不内置、也不默认使用任何模型服务商**，AI 能力需要你自己接入一个 OpenAI 兼容接口：

| 提供商 | BaseURL 示例 | 模型示例 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| Ollama（本地） | `http://127.0.0.1:11434/v1` | `llama3.1` |
| 任何自建/网关 | 你的兼容地址 | 对应模型 ID |

- **扩展**：`设置 → 提供商预设` 选一个，自动填好 BaseURL 与模型，再填你的 API Key，点「测试连接」。
- **本地 Node 版**：设置环境变量后启动：

```bash
# Windows PowerShell
$env:LLM_BASE="https://api.deepseek.com/v1"
$env:LLM_KEY="sk-xxxx"
$env:LLM_MODEL="deepseek-chat"
node app/server.mjs
```

> 不配置模型也能用：抓取、去重、看板、原文链接全部可用，只是不会自动生成总结与日报；看板会提示「AI 网关未连接」并有「去设置」。

## ⚙️ 抓取配置（本地版）

复制 `data/config.example.json` 为 `data/config.json` 后按需修改：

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

## 🕵️ 信源可信度（AI 评估，非事实核查）

我们**不做「真假」的绝对断言**——大模型无法可靠核实事实，武断判定反而会误导。取而代之的是给出**可信度与风险提示**，帮你判断「该信几分」：

- **等级**：官方 / 较高 / 中等 / 存疑 / 低
- **理由**：是否官方/一手账号、是否给出具体来源（链接/机构/报告）、是否传闻口吻、是否营销夸大
- **标记**：`传闻/未证实`、`含具体来源`；作者为 X 认证账号时头像右下角有蓝色 ✓
- **交叉参考**：同一事件被多条推文提及时，可结合「日报热点」与原文出处对照

![可信度评估](docs/credibility.png)

> ⚠️ 可信度是模型依据**文本表面特征**给出的风险提示，**不代表真实性结论**。重要信息请点击「原文」自行核实。
> 早期抓取的历史数据默认不带评估；点一次「AI 总结」会对缺少评估的条目补做。

## 🗂 项目结构

```
.
├─ extension/            # Chrome 扩展（MV3，自包含）
│  ├─ manifest.json
│  ├─ background.js      # 定时 / 打开看板
│  ├─ content.js         # 在 x.com 页面内滚动抓取
│  ├─ popup.* options.*  # 弹窗 / 设置（AI 接入）
│  ├─ dashboard.*        # 看板页
│  └─ lib/               # db / llm / enrich / digest / taxonomy
├─ app/                  # 本地 Node 版（服务 + 前端）
│  ├─ server.mjs
│  ├─ lib/               # store / llm / enrich / digest / taxonomy
│  └─ public/
├─ scripts/              # 抓取 / 导入 / 总结 / 日报 / 每日流水线
├─ data/                 # 本地数据（db.json 不入库，见 .gitignore）
├─ .github/workflows/    # CI + 自动打包发布
└─ docs/preview.png
```

## 🚀 发布与自动化（GitHub Actions）

- `ci.yml`：push / PR 时对所有 JS 做 `node --check` 并校验 `manifest.json`。
- `release.yml`：**打任意 `v*` tag → 自动把 `extension/` 打包为 zip（正斜杠路径）→ 创建 GitHub Release 并挂上 zip**。

发新版：
```bash
# 1) 改代码，并把 extension/manifest.json 的 version 提升
git add -A && git commit -m "feat: ..."
git push origin main
# 2) 打 tag 触发自动发布
git tag v1.2.0 && git push origin v1.2.0
```

## 🛡 抓取原理与合规

- 在页面内滚动并解析 `article[data-testid="tweet"]` 等 DOM，**不调用非公开接口、不批量点赞/关注**。
- 每屏 2.4–4.4 秒随机停顿，每天抓取量级很小，接近真人浏览。
- 使用**你自己的登录会话**；请仅用于个人信息聚合与研究，遵守 X 服务条款与当地法律。
- 头像：优先作者真实头像；历史数据用第三方 `unavatar.io` 兜底，离线则回退首字母。

## ❓常见问题

- **抓取提示「请先登录」**：刷新一下 x.com 再点。
- **可信度准吗**：它是基于文本特征的风险提示，不是事实核查结论；请结合原文判断。
- **总结/日报不生成**：未接入或未连上模型服务，去「设置」选提供商、填 BaseURL/Key 并「测试连接」。
- **扩展加载报 `Could not load icon`**：用「文件夹」方式加载，或重新解压新 zip。
- **会封号吗**：复用你本人会话、低频、真人节奏，风险很低但不为零，请自行评估。

## 📄 License

[MIT](LICENSE)
