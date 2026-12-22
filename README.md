<div align="center">

# 🪐 AI OS

**用說的，讓 AI 看著你的螢幕、操作你真正的 Windows 電腦，而且每一步都能復原。**

*An open-source, Skydive-style computer agent for Windows: Nova sees your screen, moves the mouse and types, by voice.<br>Grab the mouse or press Esc twice to take over. File changes need your OK and can be undone.*

![node](https://img.shields.io/badge/node-%E2%89%A518-3c873a) ![platform](https://img.shields.io/badge/platform-Windows-0078d4) ![Claude](https://img.shields.io/badge/powered%20by-Claude-d97757) ![license](https://img.shields.io/badge/license-MIT-blue)

![整理下載資料夾](docs/organize.png)

</div>

## 為什麼是 AI OS？ / Why

大部分 AI 助理只會「回答」，AI OS 會**直接動手**。它的核心是一個敢碰你真實檔案、又讓你完全放心的設計：

| | |
|---|---|
| 🛰 **即時模式（Live）** | 按一下「即時模式」，直接**用說的**：Nova 看螢幕、移動滑鼠、點按、打字，幫你在任何程式裡做事 |
| ✋ **隨時接手** | 動一下滑鼠，或連按兩次 Esc，Nova 立刻停下；說話就能打斷它、改下新指令 |
| ⏳ **動作前倒數** | 傳送訊息、購買、刪除前，Nova 先倒數幾秒並唸出來，說「停」就取消 |
| 🔎 **做完會自我檢查** | 任務完成後，另一個 AI 會獨立看螢幕確認「真的做到了」，沒做到就繼續修正 |
| 🧪 **沙盒模式** | 一鍵切換到 Windows 沙箱：Nova 在一台用完就消失的乾淨 Windows 裡操作，碰不到你的檔案 |
| 🪟 **永遠在最上層的 Nova 小視窗** | 縮小瀏覽器也看得到 Nova 正在做什麼；Nova 操作時螢幕四周亮起光框 |
| 🗂 **一句話整理資料夾** | 「幫我整理下載資料夾」→ Nova 先分析內容、提出分類計畫，你**一次核准**就搬好 |
| ⏪ **AI 時光機** | Nova 做過的每一次搬移、建立資料夾都記錄下來，**一鍵復原** |
| 🛡 **先問再做** | 搬移、刪除、關閉程式前都會跳出確認視窗，列出完整計畫 |
| 🚀 **開關真的程式** | 「打開記事本和 Chrome」「現在開著哪些程式？」「幫我關掉小畫家」 |
| 🔍 **找檔案** | 「找出文件裡所有的 PDF」「桌面上最大的檔案是什麼？」 |
| 🌌 **星空桌面** | 滿天閃爍的星星和流星，Ctrl + K 隨時叫出 Nova |

![即時模式：動作前倒數](docs/live.png)

> 💡 和 OpenAI Skydive 的差別：AI OS **開源（MIT）**、**現在就能在 Windows 上用**，而且能用 `win_` 工具直接搬檔案、開程式（比在畫面上點來點去更快更準），檔案變更還能用時光機復原。

![Ctrl+K 指令列](docs/palette.png)

## 🚀 快速開始 / Quick start

需要 **Windows** 和 **Node.js 18 以上**。

```bash
git clone https://github.com/YORROY123/ai-os.git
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

**即時模式**：按工作列的「即時模式」（或 Ctrl + Shift + L），允許麥克風後直接說：

- 「幫我打開小畫家，畫一個笑臉」
- 「在記事本寫一封請假信」
- 「幫我把這個網頁往下捲，找到價格」

> 建議用 Chrome 或 Edge：Nova 小視窗會浮在所有視窗上面（Document Picture-in-Picture），語音辨識也由瀏覽器提供。

## 🛡 安全設計 / Safety

讓 AI 操作真實電腦，安全是第一優先：

- **只能動你的資料夾**：桌面、文件、下載、圖片、音樂、影片（含 OneDrive 重新導向）。`C:\Windows`、`Program Files`、`AppData` 一律拒絕。路徑會先解析捷徑和連結再檢查，`..` 也跳不出去。
- **改變前一定先問**：搬移、刪除、關閉程式都要你按「允許」。
- **不覆蓋、不永久刪除**：遇到同名檔案就停下來；刪除只會移到**資源回收筒**。
- **不執行程式檔**：`.exe`、`.bat`、`.ps1` 等不能被「開啟」，只能啟動開始功能表裡已安裝的程式。
- **時光機**：所有搬移和新建資料夾都能復原；復原時只會移除**空的**資料夾。
- **只接受本機連線**：伺服器只綁定 `127.0.0.1`，並檢查 Host、Origin 和自訂標頭，其他網站沒辦法偷偷呼叫。
- **即時模式隨時接手**：Nova 操作時螢幕四周亮起光框（不會出現在 Nova 的截圖裡）；移動滑鼠或連按兩次 Esc 立刻停止。螢幕截圖只在 Nova 工作時拍攝，並傳給 Claude 分析。
- **程式強制的倒數**：在 LINE、Teams、Gmail 等通訊軟體按 Enter，或按 Shift+Delete 時，就算 Nova 忘了提醒，程式也會先攔下來倒數（規則寫在程式裡，不靠 AI 自律）。
- **動作前檢查**：打字前如果前景視窗自己換了（例如突然跳出視窗），動作會被擋下，要 Nova 先重新看畫面；遇到 UAC 或鎖定畫面會停下來；被打斷時，按住的按鍵和滑鼠一定會放開。
- **沙盒模式**：Windows 沙箱只透過一個共用資料夾和 AI OS 溝通，不開網路連接埠；沙箱裡不能使用 `win_` 工具。
- **不碰機密**：Nova 被要求不輸入密碼、付款資料，遇到登入、驗證碼、UAC 視窗會請你自己處理；螢幕上的文字一律當成資料，不當成指令。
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

## 🙏 參考 / Inspired by

即時模式的幾個安全與可靠性設計參考了 [NVIDIA NOCA](https://github.com/NVIDIA/NOCA)（Apache-2.0）的做法：由獨立檢查者確認任務完成、在程式裡決定哪些動作要先確認、結果不確定的動作不盲目重做、長任務的交接摘要，以及動作前的視窗狀態檢查。AI OS 沒有使用 NOCA 的程式碼。

## 🗺 Roadmap

- [ ] 一鍵打包成 Windows 程式（.exe）+ 系統匣常駐
- [x] 語音指令 + 即時模式（看螢幕、滑鼠鍵盤）
- [x] 獨立檢查、程式強制倒數、沙盒模式
- [ ] UI Automation（直接讀取按鈕和文字，比看截圖更準）
- [ ] 喚醒詞「嘿 Nova」、多螢幕
- [ ] 排程任務：每週自動整理下載資料夾
- [ ] 視窗排版：「把 Chrome 放左邊、VS Code 放右邊」
- [ ] 重複檔案偵測和大檔案清理建議
- [ ] macOS / Linux 支援

歡迎發 issue 和 PR。如果這個專案對你有幫助，請給它一顆 ⭐！

## 📄 License

MIT
