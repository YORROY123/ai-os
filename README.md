<div align="center">

# 🪐 AI OS

**用一句話操作你真正的 Windows 電腦，而且每一步都能復原。**

*Tell your real Windows PC what to do in plain language: organize folders, launch apps, close windows.<br>Every change needs your approval, and every change can be undone.*

![node](https://img.shields.io/badge/node-%E2%89%A518-3c873a) ![platform](https://img.shields.io/badge/platform-Windows-0078d4) ![Claude](https://img.shields.io/badge/powered%20by-Claude-d97757) ![license](https://img.shields.io/badge/license-MIT-blue)

![整理下載資料夾](docs/organize.png)

</div>

## 為什麼是 AI OS？ / Why

大部分 AI 助理只會「回答」，AI OS 會**直接動手**。它的核心是一個敢碰你真實檔案、又讓你完全放心的設計：

| | |
|---|---|
| 🗂 **一句話整理資料夾** | 「幫我整理下載資料夾」→ Nova 先分析內容、提出分類計畫，你**一次核准**就搬好 |
| ⏪ **AI 時光機** | Nova 做過的每一次搬移、建立資料夾都記錄下來，**一鍵復原** |
| 🛡 **先問再做** | 搬移、刪除、關閉程式前都會跳出確認視窗，列出完整計畫 |
| 🚀 **開關真的程式** | 「打開記事本和 Chrome」「現在開著哪些程式？」「幫我關掉小畫家」 |
| 🔍 **找檔案** | 「找出文件裡所有的 PDF」「桌面上最大的檔案是什麼？」 |
| 🌌 **星空桌面** | 滿天閃爍的星星和流星，Ctrl + K 隨時叫出 Nova |

![Ctrl+K 指令列](docs/palette.png)

## 🚀 快速開始 / Quick start

需要 **Windows** 和 **Node.js 18 以上**。

```bash
git clone https://github.com/<you>/ai-os.git
cd ai-os
npm install

# 設定 Claude 憑證（擇一）
ant auth login                    # 建議：用瀏覽器登入 Claude Console
# set ANTHROPIC_API_KEY=sk-ant-...  # 或使用 API key

npm start
```

打開 **http://localhost:3000**，按 **Ctrl + K**，試試看：

- 幫我整理「下載」資料夾
- 我的桌面上有什麼？
- 找出文件裡所有的 PDF，搬到「文件/PDF」
- 打開小算盤
- 復原剛剛的整理

## 🛡 安全設計 / Safety

讓 AI 操作真實電腦，安全是第一優先：

- **只能動你的資料夾**：桌面、文件、下載、圖片、音樂、影片（含 OneDrive 重新導向）。`C:\Windows`、`Program Files`、`AppData` 一律拒絕。路徑會先解析捷徑和連結再檢查，`..` 也跳不出去。
- **改變前一定先問**：搬移、刪除、關閉程式都要你按「允許」。
- **不覆蓋、不永久刪除**：遇到同名檔案就停下來；刪除只會移到**資源回收筒**。
- **不執行程式檔**：`.exe`、`.bat`、`.ps1` 等不能被「開啟」，只能啟動開始功能表裡已安裝的程式。
- **時光機**：所有搬移和新建資料夾都能復原；復原時只會移除**空的**資料夾。
- **只接受本機連線**：伺服器只綁定 `127.0.0.1`，並檢查 Host、Origin 和自訂標頭，其他網站沒辦法偷偷呼叫。
- **系統程式受保護**：`explorer`、`svchost` 等不能被關閉；關閉程式用的是溫和關閉，有未儲存的內容時程式會先問你。

想多開放一個資料夾，例如 D 槽的專案資料夾：

```bash
set AI_OS_ROOTS=D:\Projects;E:\Photos
npm start
```

## 🧰 內建程式 / Apps

| 程式 | 說明 |
|---|---|
| ✨ **AI 助理 Nova** | 會即時打字的對話，能呼叫 20 多個系統工具 |
| 💻 **我的電腦** | 瀏覽真實資料夾，雙擊開檔，「✨ 讓 Nova 整理」 |
| ⏪ **時光機** | 可復原的變更清單 + 所有活動紀錄 |
| 📝 **記事本** | AI 一鍵潤飾、摘要、續寫 |
| 📁 **檔案總管** | 瀏覽器內的虛擬檔案（跟真實電腦分開） |
| ⌨ **終端機** | `ls` `cat` `open` `theme` … 以及 `ai <問題>` |
| ⚙ **設定** / 🧮 **計算機** | 7 種桌布、深色和淺色主題 |

## 🧠 運作方式 / How it works

```
瀏覽器 (public/)                         伺服器 (server.js, 127.0.0.1)          Claude
┌───────────────────────────┐  /api/chat   ┌─────────────────────────┐ stream ┌──────────┐
│ 桌面、視窗、程式           │ ───────────▶ │ 系統提示 + 工具定義      │ ─────▶ │ Opus 5.5 │
│ ai.js：工具迴圈            │ ◀─── SSE ─── │                         │ ◀───── │          │
│   ├ 虛擬工具：在瀏覽器執行 │              │ win-tools.js            │        └──────────┘
│   └ win_* 工具：先確認 ──▶ │ ─ /api/win ▶ │   檔案、程式、視窗、時光機│ ──▶ 你的 Windows
└───────────────────────────┘              └─────────────────────────┘
```

- 對話紀錄存在瀏覽器；伺服器不保存對話，API 金鑰也不會到前端。
- Claude 要用工具時（`tool_use`），瀏覽器會先問你，再請本機伺服器執行，結果送回 Claude，一直重複到任務完成。
- 使用官方 `@anthropic-ai/sdk`：adaptive thinking、prompt caching，並開啟 refusal fallback。

| 環境變數 | 預設 | 說明 |
|---|---|---|
| `PORT` | `3000` | 連接埠 |
| `AI_OS_MODEL` | `claude-opus-5-5` | Claude 模型 |
| `AI_OS_EFFORT` | `medium` | `low` / `medium` / `high` / `xhigh` / `max` |
| `AI_OS_ROOTS` | （無） | 額外開放的資料夾，用 `;` 分隔 |

時光機的紀錄存在 `%USERPROFILE%\.ai-os-journal.json`。

## 🗺 Roadmap

- [ ] 一鍵打包成 Windows 程式（.exe）+ 系統匣常駐
- [ ] 語音指令（「嘿 Nova」）
- [ ] 排程任務：每週自動整理下載資料夾
- [ ] 視窗排版：「把 Chrome 放左邊、VS Code 放右邊」
- [ ] 重複檔案偵測和大檔案清理建議
- [ ] macOS / Linux 支援

歡迎發 issue 和 PR。如果這個專案對你有幫助，請給它一顆 ⭐！

## 📄 License

MIT
