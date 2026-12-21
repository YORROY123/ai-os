// System services: event bus, settings, virtual file system, notifications.

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => {
  const handler = (e) => fn(e.detail);
  bus.addEventListener(type, handler);
  return () => bus.removeEventListener(type, handler);
};

export const WALLPAPERS = {
  aurora: "極光", sunset: "夕陽", ocean: "深海", forest: "森林", midnight: "午夜", candy: "糖果",
};

// ---------- Settings ----------
const SETTINGS_KEY = "aios.settings";
export const settings = Object.assign(
  { theme: "dark", wallpaper: "aurora", username: "訪客" },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"),
);
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
export function applySettings() {
  const cls = document.body.classList;
  [...cls].filter((c) => c.startsWith("theme-") || c.startsWith("wp-")).forEach((c) => cls.remove(c));
  cls.add(`theme-${settings.theme}`, `wp-${settings.wallpaper}`);
}
export function setTheme(mode) {
  settings.theme = mode === "light" ? "light" : "dark";
  saveSettings(); applySettings(); emit("settings");
}
export function setWallpaper(name) {
  if (!(name in WALLPAPERS)) throw new Error(`未知的桌布：${name}`);
  settings.wallpaper = name;
  saveSettings(); applySettings(); emit("settings");
}
export function setUsername(name) {
  settings.username = name || "訪客";
  saveSettings(); emit("settings");
}

// ---------- Virtual file system (localStorage) ----------
const FS_KEY = "aios.fs";
const DEFAULT_FILES = {
  "/歡迎.txt": "歡迎使用 AI OS！🪐\n\n這是一個由 Claude 驅動的網頁作業系統。\n\n試試看：\n• 按 Ctrl+K，輸入「幫我寫一首關於星星的詩，存成檔案」\n• 「把桌布換成夕陽，然後切換成淺色主題」\n• 「列出我所有的檔案，並摘要歡迎.txt」\n\n所有檔案都存在你的瀏覽器裡（localStorage）。",
  "/文件/待辦.txt": "- [ ] 探索 AI OS\n- [ ] 請 Nova 幫我整理這份清單\n",
};

function loadFs() {
  const raw = localStorage.getItem(FS_KEY);
  if (raw) return JSON.parse(raw);
  const now = Date.now();
  return Object.fromEntries(Object.entries(DEFAULT_FILES).map(([p, c]) => [p, { content: c, mtime: now }]));
}
let files = loadFs();
function saveFs() {
  localStorage.setItem(FS_KEY, JSON.stringify(files));
  emit("fs");
}

export function normPath(p) {
  if (typeof p !== "string" || !p.trim()) throw new Error("路徑不可為空");
  let s = p.trim().replace(/\\/g, "/");
  if (!s.startsWith("/")) s = "/" + s;
  const parts = [];
  for (const seg of s.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return "/" + parts.join("/");
}

export const fs = {
  list(dir = "/") {
    const d = normPath(dir);
    const prefix = d === "/" ? "/" : d + "/";
    return Object.entries(files)
      .filter(([p]) => p.startsWith(prefix))
      .map(([path, f]) => ({ path, size: f.content.length, mtime: f.mtime }))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-Hant"));
  },
  exists(p) { return normPath(p) in files; },
  read(p) {
    const k = normPath(p);
    if (!(k in files)) throw new Error(`找不到檔案：${k}`);
    return files[k].content;
  },
  write(p, content) {
    const k = normPath(p);
    if (k === "/") throw new Error("不能寫入根目錄");
    files[k] = { content: String(content ?? ""), mtime: Date.now() };
    saveFs();
    return k;
  },
  remove(p) {
    const k = normPath(p);
    if (!(k in files)) throw new Error(`找不到檔案：${k}`);
    delete files[k];
    saveFs();
    return k;
  },
  reset() {
    localStorage.removeItem(FS_KEY);
    files = loadFs();
    saveFs();
  },
};

// ---------- Notifications ----------
export function notify(title, body = "", ms = 4500) {
  const el = document.createElement("div");
  el.className = "toast";
  const b = document.createElement("b"); b.textContent = title;
  const s = document.createElement("span"); s.textContent = body;
  el.append(b, s);
  document.getElementById("toasts").append(el);
  setTimeout(() => { el.style.transition = "opacity .3s"; el.style.opacity = "0"; }, ms);
  setTimeout(() => el.remove(), ms + 350);
}

// ---------- Helpers ----------
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

export function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Tiny, safe markdown renderer (escape first, then format).
export function renderMarkdown(src) {
  const blocks = [];
  let text = escapeHtml(src).replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (_, _lang, code) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  text = text
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/^#{1,6} (.+)$/gm, "<strong>$1</strong>");
  const html = text
    .split(/\n{2,}/)
    .map((p) => (/^\u0000\d+\u0000$/.test(p.trim()) ? p.trim() : `<p>${p.replace(/\n/g, "<br>")}</p>`))
    .join("");
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
}

export function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleString("zh-TW", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
