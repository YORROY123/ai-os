// Built-in applications.
import { h, on, api, fs, notify, confirmAction, settings, setTheme, setWallpaper, setUsername, WALLPAPERS, renderMarkdown, fmtTime } from "./system.js";
import { registerApp, openApp } from "./wm.js";
import * as ai from "./ai.js";

// ============ AI 助理 ============
registerApp({
  id: "assistant", title: "AI 助理 Nova", icon: "✨", width: 520, height: 620,
  mount(body) {
    const log = h("div", { class: "chat-log" });
    const input = h("textarea", { placeholder: "跟 Nova 說話…（Enter 送出，Shift+Enter 換行）" });
    const sendBtn = h("button", { class: "btn primary" }, "送出");
    const clearBtn = h("button", { class: "btn", title: "清除對話" }, "🗑");
    body.append(h("div", { class: "chat" }, log, h("div", { class: "chat-input" }, input, clearBtn, sendBtn)));

    let current = null; // { el, text }
    const scroll = () => { log.scrollTop = log.scrollHeight; };

    const SUGGESTIONS = ["幫我整理「下載」資料夾", "打開記事本和小算盤", "我的桌面上有什麼？", "現在開著哪些程式？", "找出文件裡所有的 PDF", "復原剛剛的整理"];
    function renderEmpty() {
      log.replaceChildren(h("div", { class: "chat-empty" },
        h("div", { class: "big" }, "🪐"),
        h("div", {}, "嗨，我是 Nova，你的 AI OS 助理。"),
        h("div", {}, "我可以幫你開程式、管理檔案、寫東西、改設定。"),
        h("button", { class: "live-cta", onclick: () => import("./live.js").then((m) => m.startLive()) },
          h("span", { class: "live-dot" }), h("b", {}, "開始即時模式"), h("small", {}, "讓 Nova 看螢幕、動滑鼠，用說的就好")),
        h("div", { class: "suggest" }, SUGGESTIONS.map((s) => h("button", { class: "btn", onclick: () => submit(s) }, s))),
      ));
    }

    function addUser(text) {
      log.querySelector(".chat-empty")?.remove();
      log.append(h("div", { class: "msg user" }, text));
      scroll();
    }
    function aiBubble() {
      if (!current) {
        const el = h("div", { class: "msg ai typing" });
        log.append(el);
        current = { el, text: "", tools: h("div") };
        el.append(current.tools);
      }
      return current;
    }
    function paint() {
      const c = current;
      if (!c) return;
      c.el.replaceChildren(c.tools);
      const div = h("div");
      div.innerHTML = c.text ? renderMarkdown(c.text) : (c.thinking ? "<span style='opacity:.6'>思考中…</span>" : "");
      c.el.append(div);
      scroll();
    }

    function renderHistory() {
      const items = ai.transcript();
      if (!items.length) return renderEmpty();
      log.replaceChildren();
      for (const it of items) {
        if (it.role === "user") { log.append(h("div", { class: "msg user" }, it.text)); continue; }
        const el = h("div", { class: "msg ai" });
        if (it.tools.length) el.append(h("div", {}, it.tools.map((t) => h("span", { class: "chip" }, `⚙ ${ai.TOOL_LABELS[t] || t}`))));
        const div = h("div"); div.innerHTML = renderMarkdown(it.text || "（完成）");
        el.append(div);
        log.append(el);
      }
      scroll();
    }

    const offs = [
      on("chat:user", addUser),
      on("chat:onTurnStart", () => { aiBubble(); paint(); }),
      on("chat:onThinking", () => { aiBubble().thinking = true; paint(); }),
      on("chat:onText", ([t]) => { const c = aiBubble(); c.thinking = false; c.text += t; paint(); }),
      on("chat:onToolStart", ([name]) => {
        aiBubble().tools.append(h("span", { class: "chip" }, `⚙ ${ai.TOOL_LABELS[name] || name}`));
        paint();
      }),
      on("chat:onToolResult", ([, r]) => {
        if (r.is_error) { const chips = aiBubble().tools.lastChild; if (chips) chips.textContent += " ⚠"; }
      }),
      on("chat:onError", ([msg]) => { log.append(h("div", { class: "msg err" }, `⚠ ${msg}`)); scroll(); }),
      on("chat:onDone", () => {
        if (current) {
          current.el.classList.remove("typing");
          if (!current.text) { current.text = "（完成）"; current.thinking = false; paint(); }
        }
        current = null;
      }),
      on("chat:busy", (b) => { sendBtn.disabled = b; sendBtn.textContent = b ? "…" : "送出"; }),
      on("chat:reset", renderEmpty),
    ];

    function submit(text) {
      const t = (text ?? input.value).trim();
      if (!t || ai.isBusy()) return;
      input.value = "";
      ai.ask(t);
    }
    sendBtn.onclick = () => submit();
    clearBtn.onclick = () => { if (!ai.isBusy()) ai.clearHistory(); };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });

    renderHistory();
    setTimeout(() => input.focus(), 50);
    return { onClose: () => offs.forEach((f) => f()), onArgs: () => input.focus() };
  },
});

// ============ 記事本 ============
registerApp({
  id: "notes", title: "記事本", icon: "📝", width: 620, height: 480,
  mount(body, args, win) {
    let path = null;
    let dirty = false;
    const pathField = h("input", { class: "field grow", placeholder: "/文件/新筆記.txt" });
    const area = h("textarea", { placeholder: "開始輸入…" });
    const status = h("div", { class: "status" }, "未儲存的新文件");

    function load(p) {
      try {
        path = fs.exists(p) ? p : null;
        area.value = path ? fs.read(p) : "";
        pathField.value = p;
        dirty = false;
        win.setTitle(`記事本 — ${p}`);
        status.textContent = path ? `已開啟 ${p}` : `新檔案 ${p}（尚未儲存）`;
      } catch (err) { notify("無法開啟", err.message); }
    }
    function saveFile() {
      const p = pathField.value.trim() || "/文件/新筆記.txt";
      try {
        path = fs.write(p, area.value);
        pathField.value = path;
        dirty = false;
        win.setTitle(`記事本 — ${path}`);
        status.textContent = `已儲存 ${new Date().toLocaleTimeString("zh-TW")}`;
      } catch (err) { notify("儲存失敗", err.message); }
    }
    function askAi(kind) {
      saveFile();
      const prompts = {
        polish: `請潤飾 ${path} 的文字（讓它更通順、更好讀，保持原意），直接寫回同一個檔案，然後告訴我改了什麼。`,
        summary: `請讀取 ${path} 並用三點摘要它的內容。`,
        continue: `請讀取 ${path}，接著原本的內容與風格續寫一段，寫回同一個檔案。`,
      };
      openApp("assistant");
      ai.ask(prompts[kind]);
    }

    area.addEventListener("input", () => { dirty = true; status.textContent = "編輯中…（Ctrl+S 儲存）"; });
    area.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); saveFile(); }
    });
    const offFs = on("fs", () => {
      if (path && !dirty && fs.exists(path)) {
        const latest = fs.read(path);
        if (latest !== area.value) { area.value = latest; status.textContent = "檔案已被更新"; }
      }
    });

    body.append(h("div", { class: "notes" },
      h("div", { class: "toolbar" },
        pathField,
        h("button", { class: "btn", onclick: saveFile }, "💾 儲存"),
        h("button", { class: "btn", onclick: () => askAi("polish") }, "✨ 潤飾"),
        h("button", { class: "btn", onclick: () => askAi("summary") }, "📋 摘要"),
        h("button", { class: "btn", onclick: () => askAi("continue") }, "✍ 續寫"),
      ),
      area, status,
    ));
    if (args.path) load(args.path); else pathField.value = "/文件/新筆記.txt";
    return { onArgs: (a) => a.path && load(a.path), onClose: offFs };
  },
});

// ============ 檔案總管 ============
registerApp({
  id: "files", title: "檔案總管", icon: "📁", width: 560, height: 440,
  mount(body) {
    const list = h("div", { class: "file-list" });
    const search = h("input", { class: "field grow", placeholder: "🔍 搜尋檔案…" });
    function render() {
      const q = search.value.trim().toLowerCase();
      const items = fs.list("/").filter((f) => !q || f.path.toLowerCase().includes(q));
      list.replaceChildren(...(items.length ? items.map((f) => h("div", {
        class: "file-row", ondblclick: () => openApp("notes", { path: f.path }), title: "雙擊開啟",
      },
        h("span", {}, "📄"),
        h("span", { class: "name" }, f.path),
        h("span", { class: "meta" }, `${f.size} 字 · ${fmtTime(f.mtime)}`),
        h("button", { class: "del", title: "刪除", onclick: (e) => {
          e.stopPropagation();
          if (confirmDelete(f.path)) fs.remove(f.path);
        } }, "🗑"),
      )) : [h("div", { class: "chat-empty" }, "沒有檔案")]));
    }
    search.addEventListener("input", render);
    const off = on("fs", render);
    body.append(h("div", { class: "files" },
      h("div", { class: "toolbar" },
        search,
        h("button", { class: "btn", onclick: () => openApp("notes", { path: `/文件/新筆記-${Date.now() % 10000}.txt` }) }, "＋ 新增"),
        h("button", { class: "btn", onclick: () => { openApp("assistant"); ai.ask("請看看我所有的檔案，幫我建議怎麼整理。"); } }, "✨ AI 整理建議"),
      ),
      list,
    ));
    render();
    return { onClose: off };
  },
});

// Inline confirm without a blocking browser dialog.
const pendingDelete = new Map();
function confirmDelete(path) {
  const t = pendingDelete.get(path);
  if (t && Date.now() - t < 3000) { pendingDelete.delete(path); return true; }
  pendingDelete.set(path, Date.now());
  notify("再按一次刪除", `3 秒內再按一次 🗑 以刪除 ${path}`, 3000);
  return false;
}

// ============ 終端機 ============
registerApp({
  id: "terminal", title: "終端機", icon: "⌨", width: 640, height: 400,
  mount(body) {
    const out = h("div");
    const input = h("input", { spellcheck: "false" });
    const term = h("div", { class: "term" }, out, h("div", { class: "in-row" }, h("span", { class: "prompt" }, "nova@ai-os:~$"), input));
    body.append(term);
    term.addEventListener("click", () => input.focus());
    const cmdHistory = []; let hi = 0;

    const print = (text, cls = "") => { out.append(h("div", { class: `line ${cls}` }, text)); term.scrollTop = term.scrollHeight; };
    print("AI OS Terminal — 輸入 help 查看指令，或用 ai <問題> 直接問 Nova");

    const COMMANDS = {
      help: () => print([
        "help                 顯示說明",
        "ls [dir]             列出檔案",
        "cat <file>           顯示檔案內容",
        "write <file> <text>  寫入檔案",
        "rm <file>            刪除檔案",
        "open <app> [file]    開啟程式 (assistant notes files terminal settings calculator)",
        "theme dark|light     切換主題",
        "wallpaper <name>     換桌布 (" + Object.keys(WALLPAPERS).join(" ") + ")",
        "ai <prompt>          問 Nova（可以叫它操作系統）",
        "date / whoami / clear / reset-fs",
      ].join("\n")),
      ls: ([d = "/"]) => { const l = fs.list(d); print(l.length ? l.map((f) => f.path).join("\n") : "(空)"); },
      cat: ([f]) => print(fs.read(f)),
      write: ([f, ...rest]) => print(`已寫入 ${fs.write(f, rest.join(" "))}`),
      rm: ([f]) => print(`已刪除 ${fs.remove(f)}`),
      open: ([app, f]) => { openApp(app, f ? { path: f } : {}); print(`已開啟 ${app}`); },
      theme: ([m]) => { setTheme(m); print(`主題：${settings.theme}`); },
      wallpaper: ([w]) => { setWallpaper(w); print(`桌布：${w}`); },
      date: () => print(new Date().toLocaleString("zh-TW")),
      whoami: () => print(settings.username),
      clear: () => out.replaceChildren(),
      "reset-fs": () => { fs.reset(); print("檔案系統已重設為預設值"); },
      ai: async (args) => {
        const prompt = args.join(" ");
        if (!prompt) return print("用法：ai <問題>");
        let line = null;
        await ai.ask(prompt, {
          onText: (t) => { if (!line) { line = h("div", { class: "line" }); out.append(line); } line.textContent += t; term.scrollTop = term.scrollHeight; },
          onToolStart: (n) => { line = null; print(`  ⚙ ${ai.TOOL_LABELS[n] || n}`, "prompt"); },
          onTurnEnd: () => { line = null; },
          onError: (m) => print(`錯誤：${m}`),
        });
      },
    };

    input.addEventListener("keydown", async (e) => {
      if (e.key === "ArrowUp") { if (hi > 0) input.value = cmdHistory[--hi]; e.preventDefault(); return; }
      if (e.key === "ArrowDown") { input.value = cmdHistory[++hi] ?? ""; hi = Math.min(hi, cmdHistory.length); e.preventDefault(); return; }
      if (e.key !== "Enter" || e.isComposing) return;
      const raw = input.value.trim();
      input.value = "";
      print(`nova@ai-os:~$ ${raw}`, "prompt");
      if (!raw) return;
      cmdHistory.push(raw); hi = cmdHistory.length;
      const [cmd, ...args] = raw.split(/\s+/);
      const fn = COMMANDS[cmd];
      if (!fn) return print(`找不到指令：${cmd}（輸入 help）`);
      input.disabled = true;
      try { await fn(args); } catch (err) { print(`錯誤：${err.message}`); }
      finally { input.disabled = false; input.focus(); }
    });
    setTimeout(() => input.focus(), 50);
    return { onArgs: () => input.focus() };
  },
});

// ============ 設定 ============
registerApp({
  id: "settings", title: "設定", icon: "⚙", width: 480, height: 520,
  mount(body) {
    const root = h("div", { class: "settings" });
    body.append(root);
    function render() {
      const name = h("input", { class: "field", value: settings.username });
      name.addEventListener("change", () => setUsername(name.value.trim()));
      root.replaceChildren(
        h("section", {}, h("h3", {}, "使用者名稱"), name),
        h("section", {}, h("h3", {}, "主題"),
          h("div", { style: "display:flex;gap:8px" },
            h("button", { class: `btn ${settings.theme === "dark" ? "primary" : ""}`, onclick: () => setTheme("dark") }, "🌙 深色"),
            h("button", { class: `btn ${settings.theme === "light" ? "primary" : ""}`, onclick: () => setTheme("light") }, "☀ 淺色"),
          )),
        h("section", {}, h("h3", {}, "桌布"),
          h("div", { class: "wp-grid" }, Object.entries(WALLPAPERS).map(([k, label]) =>
            h("div", { class: `wp-swatch wp-${k} ${settings.wallpaper === k ? "sel" : ""}`, onclick: () => setWallpaper(k) }, h("span", {}, label))))),
        h("section", {}, h("h3", {}, "AI"),
          h("div", { id: "model-info", style: "font-size:13px;color:var(--text-dim);margin-bottom:8px" }, "模型：讀取中…"),
          h("button", { class: "btn", onclick: () => { if (!ai.isBusy()) { ai.clearHistory(); notify("已清除", "Nova 的對話紀錄已清除"); } } }, "清除對話紀錄")),
        h("section", {}, h("h3", {}, "系統"),
          h("button", { class: "btn", onclick: () => { fs.reset(); notify("已重設", "檔案系統已還原為預設值"); } }, "重設檔案系統")),
      );
      api("/api/info").then((r) => r.json()).then((i) => {
        const el = root.querySelector("#model-info");
        if (el) el.textContent = `模型：${i.model} · effort：${i.effort}`;
      }).catch(() => {});
    }
    const off = on("settings", render);
    render();
    return { onClose: off };
  },
});

// ============ 計算機 ============
registerApp({
  id: "calculator", title: "計算機", icon: "🧮", width: 300, height: 440,
  mount(body) {
    let expr = "";
    const prev = h("small");
    const cur = h("span", {}, "0");
    const keys = ["C", "(", ")", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "⌫", "="];
    const press = (k) => {
      if (k === "C") expr = "";
      else if (k === "⌫") expr = expr.slice(0, -1);
      else if (k === "=") {
        try { const r = evaluate(expr); prev.textContent = `${expr} =`; expr = String(r); }
        catch { prev.textContent = "錯誤"; }
      } else expr += k;
      cur.textContent = expr || "0";
    };
    body.append(h("div", { class: "calc" },
      h("div", { class: "screen" }, prev, cur),
      h("div", { class: "keys" }, keys.map((k) => h("button", {
        class: "÷×−+".includes(k) ? "op" : k === "=" ? "eq" : "", onclick: () => press(k),
      }, k))),
    ));
    return {};
  },
});

// Safe arithmetic evaluator (no eval): + − × ÷ ( ) and decimals.
function evaluate(src) {
  const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  let i = 0;
  const peek = () => s[i];
  const num = () => {
    const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i));
    if (!m) throw new Error("bad");
    i += m[0].length; return parseFloat(m[0]);
  };
  const factor = () => {
    if (peek() === "-") { i++; return -factor(); }
    if (peek() === "(") { i++; const v = add(); if (s[i++] !== ")") throw new Error("bad"); return v; }
    return num();
  };
  const mul = () => { let v = factor(); while (peek() === "*" || peek() === "/") { const op = s[i++]; const r = factor(); v = op === "*" ? v * r : v / r; } return v; };
  const add = () => { let v = mul(); while (peek() === "+" || peek() === "-") { const op = s[i++]; const r = mul(); v = op === "+" ? v + r : v - r; } return v; };
  const v = add();
  if (i !== s.length || !isFinite(v)) throw new Error("bad");
  return Math.round(v * 1e10) / 1e10;
}

// ============ 我的電腦（真實資料夾） ============
const PLACE_LABELS = { Desktop: "🖥 桌面", Documents: "📄 文件", Downloads: "⬇ 下載", Pictures: "🖼 圖片", Music: "🎵 音樂", Videos: "🎬 影片" };
registerApp({
  id: "mycomputer", title: "我的電腦", icon: "💻", width: 760, height: 520,
  mount(body, args, win) {
    let dir = null;
    const side = h("div", { class: "places-side" });
    const crumb = h("div", { class: "crumb" }, "選擇一個資料夾");
    const list = h("div", { class: "file-list" });
    const btnUp = h("button", { class: "btn", title: "上一層", onclick: () => dir && go(dir.replace(/[\\/][^\\/]+$/, "")) }, "⬆");
    const btnAi = h("button", { class: "btn primary", onclick: () => {
      if (!dir) return;
      openApp("assistant");
      ai.ask(`幫我整理這個資料夾：${dir}。先分析內容，提出分類方式，然後一次搬好。`);
    } }, "✨ 讓 Nova 整理");
    body.append(h("div", { class: "places" }, side,
      h("div", { class: "places-main" },
        h("div", { class: "toolbar" }, btnUp, crumb,
          h("button", { class: "btn", title: "用檔案總管開啟", onclick: () => dir && ai.runWinTool("win_open", { target: dir }) }, "↗"),
          btnAi),
        list)));

    async function go(p) {
      const out = await ai.runWinTool("win_list_dir", { path: p }).catch((e) => ({ ok: false, error: e.message }));
      if (!out.ok) { notify("無法開啟", out.error); return; }
      dir = out.data.dir;
      crumb.textContent = dir;
      win.setTitle(`我的電腦 — ${dir.split(/[\\/]/).pop()}`);
      [...side.children].forEach((b) => b.classList.toggle("sel", b.dataset.path === dir));
      const rows = out.data.entries;
      list.replaceChildren(...(rows.length ? rows.map((e) => h("div", {
        class: "file-row", title: "雙擊開啟",
        ondblclick: () => {
          const full = `${dir}\\${e.name}`;
          if (e.dir) go(full);
          else ai.runWinTool("win_open", { target: full }).then((r) => !r.ok && notify("無法開啟", r.error));
        },
      },
        h("span", {}, e.dir ? "📁" : "📄"),
        h("span", { class: "name" }, e.name),
        h("span", { class: "meta" }, e.dir ? "" : `${fmtBytes(e.size)} · ${fmtTime(e.mtime)}`),
      )) : [h("div", { class: "chat-empty" }, "（空資料夾）")]));
    }

    api("/api/win/places").then((r) => r.json()).then(({ knownFolders }) => {
      for (const [k, p] of Object.entries(knownFolders)) {
        const b = h("button", { onclick: () => go(p) }, PLACE_LABELS[k] || k);
        b.dataset.path = p;
        side.append(b);
      }
      go(args.path || knownFolders.Downloads || knownFolders.Desktop);
    }).catch((e) => notify("無法讀取資料夾", e.message));

    const off = on("realfs", () => dir && go(dir));
    return { onClose: off, onArgs: (a) => a.path && go(a.path) };
  },
});

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"]; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

// ============ 時光機（復原 + 活動紀錄） ============
registerApp({
  id: "timemachine", title: "時光機", icon: "⏪", width: 620, height: 480,
  mount(body) {
    let tab = "journal";
    const tabs = h("div", { class: "tabs" });
    const content = h("div", { class: "file-list", style: "padding:0" });
    body.append(h("div", { class: "files" }, tabs, content));

    function renderTabs() {
      tabs.replaceChildren(
        h("button", { class: tab === "journal" ? "sel" : "", onclick: () => { tab = "journal"; render(); } }, "⏪ 可復原的變更"),
        h("button", { class: tab === "log" ? "sel" : "", onclick: () => { tab = "log"; render(); } }, "📜 所有活動紀錄"),
      );
    }
    async function render() {
      renderTabs();
      if (tab === "log") {
        const rows = [...ai.activity].reverse();
        content.replaceChildren(...(rows.length ? rows.map((a) => h("div", { class: "tm-row", title: a.detail },
          h("span", { class: "when" }, fmtTime(a.at)),
          h("span", { class: a.ok ? "ok" : "bad" }, a.ok ? "✓" : "✗"),
          h("span", { class: "what" }, `${a.label}　`, h("span", { style: "color:var(--text-dim)" }, (a.detail || "").split("\n")[0].slice(0, 80))),
        )) : [h("div", { class: "chat-empty" }, "還沒有任何動作")]));
        return;
      }
      const { entries } = await api("/api/win/journal").then((r) => r.json()).catch(() => ({ entries: [] }));
      const rows = [...entries].reverse();
      content.replaceChildren(...(rows.length ? rows.map((e) => h("div", { class: `tm-row ${e.undone ? "undone" : ""}` },
        h("span", { class: "when" }, fmtTime(e.at)),
        h("span", { class: "what" }, `${e.summary}（${e.count} 步）`),
        e.undone ? h("span", { class: "meta" }, "已復原") : h("button", { class: "btn", onclick: async () => {
          const ok = await confirmAction({ title: `復原「${e.summary}」？`, lines: ["檔案會搬回原本的位置，新建的空資料夾會移除"], okText: "復原" });
          if (!ok) return;
          const r = await api(`/api/win/undo/${e.id}`, { method: "POST", body: "{}" }).then((x) => x.json());
          notify(r.ok ? "⏪ 已復原" : "復原失敗", (r.result || r.error || "").slice(0, 300));
          render();
        } }, "⏪ 復原"),
      )) : [h("div", { class: "chat-empty" }, "還沒有可以復原的變更。Nova 搬移檔案或建立資料夾後，會出現在這裡。")]));
    }
    const offs = [on("realfs", render), on("activity", () => tab === "log" && render())];
    render();
    return { onClose: () => offs.forEach((f) => f()) };
  },
});
