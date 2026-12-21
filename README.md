# 🪐 AI OS

**一個由 Claude 驅動的網頁作業系統。** 用自然語言操作你的桌面：開程式、寫檔案、換桌布、整理筆記——AI 助理 Nova 會透過工具直接幫你完成。

> A web-based AI operating system powered by Claude. Talk to your desktop in natural language — the built-in agent "Nova" opens apps, manages files and changes settings for you through tool use.

![AI OS screenshot](docs/screenshot.png)

## ✨ 功能

| | |
|---|---|
| 🖥 **桌面環境** | 可拖曳、縮放、最小化 / 最大化的視窗，工作列、開始選單、通知、開機畫面 |
| ✨ **AI 助理 Nova** | 串流回覆，能呼叫系統工具（開關程式、讀寫刪檔、換桌布、切主題、發通知） |
| ⌨ **Ctrl + K 指令列** | 隨時叫出，像 Spotlight 一樣用一句話完成任務 |
| 📝 **記事本** | 一鍵「潤飾 / 摘要 / 續寫」，由 AI 直接改寫檔案 |
| 📁 **檔案總管** | 虛擬檔案系統（存在瀏覽器 localStorage），搜尋、新增、刪除 |
| 💻 **終端機** | `ls` `cat` `write` `rm` `open` `theme` … 以及 `ai <問題>` |
| ⚙ **設定** | 6 種桌布、深色 / 淺色主題、使用者名稱 |
| 🧮 **計算機** | 不使用 `eval` 的安全運算解析器 |

## 🚀 快速開始

需要 Node.js 18 以上。

```bash
git clone <this-repo>
cd ai-os
npm install

# Claude 憑證（擇一）
ant auth login                 # 建議：瀏覽器登入 Claude Console
# 或 export ANTHROPIC_API_KEY=sk-ant-...

npm start
# 打開 http://localhost:3000
```

### 環境變數

| 變數 | 預設 | 說明 |
|---|---|---|
| `PORT` | `3000` | 伺服器連接埠 |
| `AI_OS_MODEL` | `claude-opus-5-5` | 使用的 Claude 模型 |
| `AI_OS_EFFORT` | `medium` | 思考強度：`low` / `medium` / `high` / `xhigh` / `max` |

## 🧠 架構

```
瀏覽器 (public/)                         伺服器 (server.js)              Claude API
┌──────────────────────────┐  POST /api/chat  ┌────────────────┐  stream  ┌──────────┐
│ 視窗管理 wm.js            │ ───────────────▶ │ 無狀態代理      │ ───────▶ │ Opus 5.5 │
│ 系統服務 system.js        │ ◀─── SSE ─────── │ 系統提示 + 工具 │ ◀─────── │          │
│ AI 核心 ai.js（工具迴圈） │                  └────────────────┘          └──────────┘
│ 應用程式 apps.js          │
└──────────────────────────┘
```

- **伺服器是無狀態的**：對話紀錄存在瀏覽器，每一輪把完整 `messages` 送到 `/api/chat`，伺服器用 `@anthropic-ai/sdk` 串流回傳。API 金鑰永遠不會到前端。
- **工具在瀏覽器執行**：Claude 回傳 `tool_use` 後，`ai.js` 在本機執行（例如寫入虛擬檔案、換桌布），再把 `tool_result` 送回，直到 Claude 不再呼叫工具。
- 使用 adaptive thinking、prompt caching、伺服器端 refusal fallback。

### 新增一個 AI 工具

1. 在 `server.js` 的 `TOOLS` 加上工具定義。
2. 在 `public/js/ai.js` 的 `TOOL_IMPL` 與 `REQUIRED` 加上實作與必要參數。

### 新增一個應用程式

在 `public/js/apps.js` 呼叫 `registerApp({ id, title, icon, width, height, mount(body, args, win) { ... } })`，它就會出現在桌面與開始選單；若想讓 AI 也能開啟它，把 `id` 加進 `server.js` 的 `APPS`。

## 🗺 Roadmap

- [ ] 多工作區 / 虛擬桌面
- [ ] 檔案拖放上傳，讓 AI 讀圖片與 PDF
- [ ] 網頁瀏覽器 App（搭配 web search 工具）
- [ ] 使用者自訂 App（讓 AI 寫出新的 App）

## 📄 License

MIT
