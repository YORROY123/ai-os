// Built-in applications.
import { h, on, api, fs, notify, confirmAction, settings, setTheme, setWallpaper, setUsername, WALLPAPERS, renderMarkdown, fmtTime } from "./system.js";
import { registerApp, openApp } from "./wm.js";
import * as ai from "./ai.js";
import { t, LOCALE } from "./i18n.js";

// ============ AI 助理 ============
registerApp({
  id: "assistant", title: t("AI 助理 Nova"), icon: "✨", width: 520, height: 620,
  mount(body) {
    const log = h("div", { class: "chat-log" });
    const input = h("textarea", { placeholder: t("跟 Nova 說話…（Enter 送出，Shift+Enter 換行）") });
    const sendBtn = h("button", { class: "btn primary" }, t("送出"));
    const clearBtn = h("button", { class: "btn", title: t("清除對話") }, "🗑");
    body.append(h("div", { class: "chat" }, log, h("div", { class: "chat-input" }, input, clearBtn, sendBtn)));

    let current = null; // { el, text }
    const scroll = () => { log.scrollTop = log.scrollHeight; };

    const SUGGESTIONS = [t("幫我整理「下載」資料夾"), t("打開記事本和小算盤"), t("我的桌面上有什麼？"), t("現在開著哪些程式？"), t("找出文件裡所有的 PDF"), t("復原剛剛的整理")];
    function renderEmpty() {
      log.replaceChildren(h("div", { class: "chat-empty" },
        h("div", { class: "big" }, "🪐"),
        h("div", {}, t("嗨，我是 Nova，你的 AI OS 助理。")),
        h("div", {}, t("我可以幫你開程式、管理檔案、寫東西、改設定。")),
        h("button", { class: "live-cta", onclick: () => import("./live.js").then((m) => m.startLive()) },
          h("span", { class: "live-dot" }), h("b", {}, t("開始即時模式")), h("small", {}, t("讓 Nova 看螢幕、動滑鼠，用說的就好"))),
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
      div.innerHTML = c.text ? renderMarkdown(c.text) : (c.thinking ? "<span style='opacity:.6'>" + t("思考中…") + "</span>" : "");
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
        const div = h("div"); div.innerHTML = renderMarkdown(it.text || t("（完成）"));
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
          if (!current.text) { current.text = t("（完成）"); current.thinking = false; paint(); }
        }
        current = null;
      }),
      on("chat:busy", (b) => { sendBtn.disabled = b; sendBtn.textContent = b ? "…" : t("送出"); }),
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
  id: "notes", title: t("記事本"), icon: "📝", width: 620, height: 480,
  mount(body, args, win) {
    let path = null;
    let dirty = false;
    const pathField = h("input", { class: "field grow", placeholder: "/文件/新筆記.txt" });
    const area = h("textarea", { placeholder: t("開始輸入…") });
    const status = h("div", { class: "status" }, t("未儲存的新文件"));

    function load(p) {
      try {
        path = fs.exists(p) ? p : null;
        area.value = path ? fs.read(p) : "";
        pathField.value = p;
        dirty = false;
        win.setTitle(t("記事本 — {p}", { p }));
        status.textContent = path ? t("已開啟 {p}", { p }) : t("新檔案 {p}（尚未儲存）", { p });
      } catch (err) { notify(t("無法開啟"), err.message); }
    }
    function saveFile() {
      const p = pathField.value.trim() || "/文件/新筆記.txt";
      try {
        path = fs.write(p, area.value);
        pathField.value = path;
        dirty = false;
        win.setTitle(t("記事本 — {p}", { p: path }));
        status.textContent = t("已儲存 {time}", { time: new Date().toLocaleTimeString(LOCALE) });
      } catch (err) { notify(t("儲存失敗"), err.message); }
    }
    function askAi(kind) {
      saveFile();
      const prompts = {
        polish: t("請潤飾 {path} 的文字（讓它更通順、更好讀，保持原意），直接寫回同一個檔案，然後告訴我改了什麼。", { path }),
        summary: t("請讀取 {path} 並用三點摘要它的內容。", { path }),
        continue: t("請讀取 {path}，接著原本的內容與風格續寫一段，寫回同一個檔案。", { path }),
      };
      openApp("assistant");
      ai.ask(prompts[kind]);
    }

    area.addEventListener("input", () => { dirty = true; status.textContent = t("編輯中…（Ctrl+S 儲存）"); });
    area.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); saveFile(); }
    });
    const offFs = on("fs", () => {
      if (path && !dirty && fs.exists(path)) {
        const latest = fs.read(path);
        if (latest !== area.value) { area.value = latest; status.textContent = t("檔案已被更新"); }
      }
    });

    body.append(h("div", { class: "notes" },
      h("div", { class: "toolbar" },
        pathField,
        h("button", { class: "btn", onclick: saveFile }, t("💾 儲存")),
        h("button", { class: "btn", onclick: () => askAi("polish") }, t("✨ 潤飾")),
        h("button", { class: "btn", onclick: () => askAi("summary") }, t("📋 摘要")),
        h("button", { class: "btn", onclick: () => askAi("continue") }, t("✍ 續寫")),
      ),
      area, status,
    ));
    if (args.path) load(args.path); else pathField.value = "/文件/新筆記.txt";
    return { onArgs: (a) => a.path && load(a.path), onClose: offFs };
  },
});

// ============ 檔案總管 ============
registerApp({
  id: "files", title: t("檔案總管"), icon: "📁", width: 560, height: 440,
  mount(body) {
    const list = h("div", { class: "file-list" });
    const search = h("input", { class: "field grow", placeholder: t("🔍 搜尋檔案…") });
    function render() {
      const q = search.value.trim().toLowerCase();
      const items = fs.list("/").filter((f) => !q || f.path.toLowerCase().includes(q));
      list.replaceChildren(...(items.length ? items.map((f) => h("div", {
        class: "file-row", ondblclick: () => openApp("notes", { path: f.path }), title: t("雙擊開啟"),
      },
        h("span", {}, "📄"),
        h("span", { class: "name" }, f.path),
        h("span", { class: "meta" }, t("{size} 字 · {time}", { size: f.size, time: fmtTime(f.mtime) })),
        h("button", { class: "del", title: t("刪除"), onclick: (e) => {
          e.stopPropagation();
          if (confirmDelete(f.path)) fs.remove(f.path);
        } }, "🗑"),
      )) : [h("div", { class: "chat-empty" }, t("沒有檔案"))]));
    }
    search.addEventListener("input", render);
    const off = on("fs", render);
    body.append(h("div", { class: "files" },
      h("div", { class: "toolbar" },
        search,
        h("button", { class: "btn", onclick: () => openApp("notes", { path: `/文件/新筆記-${Date.now() % 10000}.txt` }) }, t("＋ 新增")),
        h("button", { class: "btn", onclick: () => { openApp("assistant"); ai.ask(t("請看看我所有的檔案，幫我建議怎麼整理。")); } }, t("✨ AI 整理建議")),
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
  const ts = pendingDelete.get(path);
  if (ts && Date.now() - ts < 3000) { pendingDelete.delete(path); return true; }
  pendingDelete.set(path, Date.now());
  notify(t("再按一次刪除"), t("3 秒內再按一次 🗑 以刪除 {path}", { path }), 3000);
  return false;
}

// ============ 終端機 ============
registerApp({
  id: "terminal", title: t("終端機"), icon: "⌨", width: 640, height: 400,
  mount(body) {
    const out = h("div");
    const input = h("input", { spellcheck: "false" });
    const term = h("div", { class: "term" }, out, h("div", { class: "in-row" }, h("span", { class: "prompt" }, "nova@ai-os:~$"), input));
    body.append(term);
    term.addEventListener("click", () => input.focus());
    const cmdHistory = []; let hi = 0;

    const print = (text, cls = "") => { out.append(h("div", { class: `line ${cls}` }, text)); term.scrollTop = term.scrollHeight; };
    print(t("AI OS Terminal — 輸入 help 查看指令，或用 ai <問題> 直接問 Nova"));

    const COMMANDS = {
      help: () => print([
        "help                 " + t("顯示說明"),
        "ls [dir]             " + t("列出檔案"),
        "cat <file>           " + t("顯示檔案內容"),
        "write <file> <text>  " + t("寫入檔案"),
        "rm <file>            " + t("刪除檔案"),
        "open <app> [file]    " + t("開啟程式") + " (assistant notes files terminal settings calculator)",
        "theme dark|light     " + t("切換主題"),
        "wallpaper <name>     " + t("換桌布") + " (" + Object.keys(WALLPAPERS).join(" ") + ")",
        "ai <prompt>          " + t("問 Nova（可以叫它操作系統）"),
        "date / whoami / clear / reset-fs",
      ].join("\n")),
      ls: ([d = "/"]) => { const l = fs.list(d); print(l.length ? l.map((f) => f.path).join("\n") : t("(空)")); },
      cat: ([f]) => print(fs.read(f)),
      write: ([f, ...rest]) => print(t("已寫入 {path}", { path: fs.write(f, rest.join(" ")) })),
      rm: ([f]) => print(t("已刪除 {path}", { path: fs.remove(f) })),
      open: ([app, f]) => { openApp(app, f ? { path: f } : {}); print(t("已開啟 {p}", { p: app })); },
      theme: ([m]) => { setTheme(m); print(t("主題：{theme}", { theme: settings.theme })); },
      wallpaper: ([w]) => { setWallpaper(w); print(t("桌布：{w}", { w })); },
      date: () => print(new Date().toLocaleString(LOCALE)),
      whoami: () => print(settings.username),
      clear: () => out.replaceChildren(),
      "reset-fs": () => { fs.reset(); print(t("檔案系統已重設為預設值")); },
      ai: async (args) => {
        const prompt = args.join(" ");
        if (!prompt) return print(t("用法：ai <問題>"));
        let line = null;
        await ai.ask(prompt, {
          onText: (t) => { if (!line) { line = h("div", { class: "line" }); out.append(line); } line.textContent += t; term.scrollTop = term.scrollHeight; },
          onToolStart: (n) => { line = null; print(`  ⚙ ${ai.TOOL_LABELS[n] || n}`, "prompt"); },
          onTurnEnd: () => { line = null; },
          onError: (m) => print(t("錯誤：{msg}", { msg: m })),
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
      if (!fn) return print(t("找不到指令：{cmd}（輸入 help）", { cmd }));
      input.disabled = true;
      try { await fn(args); } catch (err) { print(t("錯誤：{msg}", { msg: err.message })); }
      finally { input.disabled = false; input.focus(); }
    });
    setTimeout(() => input.focus(), 50);
    return { onArgs: () => input.focus() };
  },
});

// ============ 設定 ============
registerApp({
  id: "settings", title: t("設定"), icon: "⚙", width: 480, height: 520,
  mount(body) {
    const root = h("div", { class: "settings" });
    body.append(root);
    function render() {
      const name = h("input", { class: "field", value: settings.username });
      name.addEventListener("change", () => setUsername(name.value.trim()));
      root.replaceChildren(
        h("section", {}, h("h3", {}, t("使用者名稱")), name),
        h("section", {}, h("h3", {}, t("主題")),
          h("div", { style: "display:flex;gap:8px" },
            h("button", { class: `btn ${settings.theme === "dark" ? "primary" : ""}`, onclick: () => setTheme("dark") }, t("🌙 深色")),
            h("button", { class: `btn ${settings.theme === "light" ? "primary" : ""}`, onclick: () => setTheme("light") }, t("☀ 淺色")),
          )),
        h("section", {}, h("h3", {}, t("桌布")),
          h("div", { class: "wp-grid" }, Object.entries(WALLPAPERS).map(([k, label]) =>
            h("div", { class: `wp-swatch wp-${k} ${settings.wallpaper === k ? "sel" : ""}`, onclick: () => setWallpaper(k) }, h("span", {}, label))))),
        h("section", {}, h("h3", {}, "AI"),
          h("div", { id: "model-info", style: "font-size:13px;color:var(--text-dim);margin-bottom:8px" }, t("模型：讀取中…")),
          h("button", { class: "btn", onclick: () => { if (!ai.isBusy()) { ai.clearHistory(); notify(t("已清除"), t("Nova 的對話紀錄已清除")); } } }, t("清除對話紀錄"))),
        h("section", {}, h("h3", {}, t("系統")),
          h("button", { class: "btn", onclick: () => { fs.reset(); notify(t("已重設"), t("檔案系統已還原為預設值")); } }, t("重設檔案系統"))),
      );
      api("/api/info").then((r) => r.json()).then((i) => {
        const el = root.querySelector("#model-info");
        if (el) el.textContent = t("模型：{model} · effort：{effort}", { model: i.model, effort: i.effort });
      }).catch(() => {});
    }
    const off = on("settings", render);
    render();
    return { onClose: off };
  },
});

// ============ 計算機 ============
registerApp({
  id: "calculator", title: t("計算機"), icon: "🧮", width: 300, height: 440,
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
        catch { prev.textContent = t("錯誤"); }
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
const PLACE_LABELS = { Desktop: t("🖥 桌面"), Documents: t("📄 文件"), Downloads: t("⬇ 下載"), Pictures: t("🖼 圖片"), Music: t("🎵 音樂"), Videos: t("🎬 影片") };
registerApp({
  id: "mycomputer", title: t("我的電腦"), icon: "💻", width: 760, height: 520,
  mount(body, args, win) {
    let dir = null;
    const side = h("div", { class: "places-side" });
    const crumb = h("div", { class: "crumb" }, t("選擇一個資料夾"));
    const list = h("div", { class: "file-list" });
    const btnUp = h("button", { class: "btn", title: t("上一層"), onclick: () => dir && go(dir.replace(/[\\/][^\\/]+$/, "")) }, "⬆");
    const btnAi = h("button", { class: "btn primary", onclick: () => {
      if (!dir) return;
      openApp("assistant");
      ai.ask(t("幫我整理這個資料夾：{dir}。先分析內容，提出分類方式，然後一次搬好。", { dir }));
    } }, t("✨ 讓 Nova 整理"));
    body.append(h("div", { class: "places" }, side,
      h("div", { class: "places-main" },
        h("div", { class: "toolbar" }, btnUp, crumb,
          h("button", { class: "btn", title: t("用檔案總管開啟"), onclick: () => dir && ai.runWinTool("win_open", { target: dir }) }, "↗"),
          btnAi),
        list)));

    async function go(p) {
      const out = await ai.runWinTool("win_list_dir", { path: p }).catch((e) => ({ ok: false, error: e.message }));
      if (!out.ok) { notify(t("無法開啟"), out.error); return; }
      dir = out.data.dir;
      crumb.textContent = dir;
      win.setTitle(t("我的電腦 — {name}", { name: dir.split(/[\\/]/).pop() }));
      [...side.children].forEach((b) => b.classList.toggle("sel", b.dataset.path === dir));
      const rows = out.data.entries;
      list.replaceChildren(...(rows.length ? rows.map((e) => h("div", {
        class: "file-row", title: t("雙擊開啟"),
        ondblclick: () => {
          const full = `${dir}\\${e.name}`;
          if (e.dir) go(full);
          else ai.runWinTool("win_open", { target: full }).then((r) => !r.ok && notify(t("無法開啟"), r.error));
        },
      },
        h("span", {}, e.dir ? "📁" : "📄"),
        h("span", { class: "name" }, e.name),
        h("span", { class: "meta" }, e.dir ? "" : `${fmtBytes(e.size)} · ${fmtTime(e.mtime)}`),
      )) : [h("div", { class: "chat-empty" }, t("（空資料夾）"))]));
    }

    api("/api/win/places").then((r) => r.json()).then(({ knownFolders }) => {
      for (const [k, p] of Object.entries(knownFolders)) {
        const b = h("button", { onclick: () => go(p) }, PLACE_LABELS[k] || k);
        b.dataset.path = p;
        side.append(b);
      }
      go(args.path || knownFolders.Downloads || knownFolders.Desktop);
    }).catch((e) => notify(t("無法讀取資料夾"), e.message));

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
  id: "timemachine", title: t("時光機"), icon: "⏪", width: 620, height: 480,
  mount(body) {
    let tab = "journal";
    const tabs = h("div", { class: "tabs" });
    const content = h("div", { class: "file-list", style: "padding:0" });
    body.append(h("div", { class: "files" }, tabs, content));

    function renderTabs() {
      tabs.replaceChildren(
        h("button", { class: tab === "journal" ? "sel" : "", onclick: () => { tab = "journal"; render(); } }, t("⏪ 可復原的變更")),
        h("button", { class: tab === "log" ? "sel" : "", onclick: () => { tab = "log"; render(); } }, t("📜 所有活動紀錄")),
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
        )) : [h("div", { class: "chat-empty" }, t("還沒有任何動作"))]));
        return;
      }
      const { entries } = await api("/api/win/journal").then((r) => r.json()).catch(() => ({ entries: [] }));
      const rows = [...entries].reverse();
      content.replaceChildren(...(rows.length ? rows.map((e) => h("div", { class: `tm-row ${e.undone ? "undone" : ""}` },
        h("span", { class: "when" }, fmtTime(e.at)),
        h("span", { class: "what" }, t("{summary}（{count} 步）", { summary: e.summary, count: e.count })),
        e.undone ? h("span", { class: "meta" }, t("已復原")) : h("button", { class: "btn", onclick: async () => {
          const ok = await confirmAction({ title: t("復原「{summary}」？", { summary: e.summary }), lines: [t("檔案會搬回原本的位置，新建的空資料夾會移除")], okText: t("復原") });
          if (!ok) return;
          const r = await api(`/api/win/undo/${e.id}`, { method: "POST", body: "{}" }).then((x) => x.json());
          notify(r.ok ? t("⏪ 已復原") : t("復原失敗"), (r.result || r.error || "").slice(0, 300));
          render();
        } }, t("⏪ 復原")),
      )) : [h("div", { class: "chat-empty" }, t("還沒有可以復原的變更。Nova 搬移檔案或建立資料夾後，會出現在這裡。"))]));
    }
    const offs = [on("realfs", render), on("activity", () => tab === "log" && render())];
    render();
    return { onClose: () => offs.forEach((f) => f()) };
  },
});
