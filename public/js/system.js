// System services: event bus, settings, virtual file system, notifications.
import { t, LOCALE } from "./i18n.js";

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => {
  const handler = (e) => fn(e.detail);
  bus.addEventListener(type, handler);
  return () => bus.removeEventListener(type, handler);
};

export const WALLPAPERS = {
  stars: t("🌌 星空"), aurora: t("極光"), sunset: t("夕陽"), ocean: t("深海"), forest: t("森林"), midnight: t("午夜"), candy: t("糖果"),
};

// ---------- Settings ----------
const SETTINGS_KEY = "aios.settings";
export const settings = Object.assign(
  { theme: "dark", wallpaper: "stars", username: t("訪客") },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"),
);
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
export function applySettings() {
  const cls = document.body.classList;
  [...cls].filter((c) => c.startsWith("theme-") || c.startsWith("wp-")).forEach((c) => cls.remove(c));
  cls.add(`theme-${settings.theme}`, `wp-${settings.wallpaper}`);
  starfield(settings.wallpaper === "stars");
}
export function setTheme(mode) {
  settings.theme = mode === "light" ? "light" : "dark";
  saveSettings(); applySettings(); emit("settings");
}
export function setWallpaper(name) {
  if (!(name in WALLPAPERS)) throw new Error(t("未知的桌布：{name}", { name }));
  settings.wallpaper = name;
  saveSettings(); applySettings(); emit("settings");
}
export function setUsername(name) {
  settings.username = name || t("訪客");
  saveSettings(); emit("settings");
}

// ---------- Virtual file system (localStorage) ----------
const FS_KEY = "aios.fs";
const DEFAULT_FILES = {
  "/歡迎.txt": t("歡迎使用 AI OS！🪐\n\n我是 Nova，一個能操作你「真正的 Windows 電腦」的 AI 助理。\n\n按 Ctrl+K，試試看：\n• 幫我整理「下載」資料夾\n• 打開記事本和小算盤\n• 我的桌面上有什麼？找出文件裡所有的 PDF\n• 現在開著哪些程式？幫我關掉小畫家\n\n🛡 安全設計\n• 只能動你的使用者資料夾（桌面、文件、下載、圖片、音樂、影片）\n• 搬移、刪除、關閉程式前，都會先請你核准\n• 刪除只會進資源回收筒\n• ⏪ 時光機：Nova 做的任何搬移，都可以一鍵復原\n\n（這個記事本裡的檔案存在瀏覽器裡，跟真實電腦是分開的。）"),
  "/文件/待辦.txt": t("- [ ] 探索 AI OS\n- [ ] 請 Nova 幫我整理這份清單\n"),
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
  if (typeof p !== "string" || !p.trim()) throw new Error(t("路徑不可為空"));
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
      .sort((a, b) => a.path.localeCompare(b.path, LOCALE));
  },
  exists(p) { return normPath(p) in files; },
  read(p) {
    const k = normPath(p);
    if (!(k in files)) throw new Error(t("找不到檔案：{path}", { path: k }));
    return files[k].content;
  },
  write(p, content) {
    const k = normPath(p);
    if (k === "/") throw new Error(t("不能寫入根目錄"));
    files[k] = { content: String(content ?? ""), mtime: Date.now() };
    saveFs();
    return k;
  },
  remove(p) {
    const k = normPath(p);
    if (!(k in files)) throw new Error(t("找不到檔案：{path}", { path: k }));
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
  return d.toLocaleString(LOCALE, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// ---------- API helper (the server requires this header on /api/*) ----------
export function api(url, opts = {}) {
  return fetch(url, { ...opts, headers: { "X-AI-OS": "1", ...(opts.body ? { "Content-Type": "application/json" } : {}), ...opts.headers } });
}

// ---------- Confirmation dialog (non-blocking, promise based) ----------
export function confirmAction({ title, lines = [], danger = false, okText = t("允許") }) {
  return new Promise((resolve) => {
    const done = (v) => { overlay.remove(); document.removeEventListener("keydown", onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    const list = h("div", { class: "confirm-list" }, lines.slice(0, 300).map((l) => h("div", {}, l)),
      lines.length > 300 ? h("div", {}, t("…還有 {n} 項", { n: lines.length - 300 })) : null);
    const ok = h("button", { class: `btn ${danger ? "danger" : "primary"}`, onclick: () => done(true) }, okText);
    const overlay = h("div", { class: "confirm-overlay" },
      h("div", { class: "confirm-box" },
        h("div", { class: "confirm-badge" }, t("🛡 Nova 想在你的真實電腦上執行")),
        h("div", { class: "confirm-title" }, title),
        lines.length ? list : null,
        h("div", { class: "confirm-actions" },
          h("button", { class: "btn", onclick: () => done(false) }, t("拒絕")), ok)));
    document.body.append(overlay);
    document.addEventListener("keydown", onKey, true);
    ok.focus();
  });
}

// ---------- Animated starfield wallpaper ----------
let star = null;
function starfield(enabled) {
  if (!enabled) { if (star) { cancelAnimationFrame(star.raf); star.canvas.remove(); star = null; } return; }
  if (star) return;
  const canvas = h("canvas", { id: "starfield" });
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w, hgt, stars = [], meteors = [];
  const PALETTE = ["#ffffff", "#cfe3ff", "#fff3c4", "#ffd6f5", "#bfefff"];
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth; hgt = innerHeight;
    canvas.width = w * dpr; canvas.height = hgt * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round((w * hgt) / 1800);           // lots of stars
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * w, y: Math.random() * hgt,
      r: Math.random() ** 3 * 1.8 + 0.3,
      tw: Math.random() * Math.PI * 2, sp: 0.5 + Math.random() * 2.5,
      c: PALETTE[(Math.random() * PALETTE.length) | 0],
      drift: 0.02 + Math.random() * 0.06,
    }));
  }
  resize();
  addEventListener("resize", resize);
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(50, now - last) / 1000; last = now;
    ctx.clearRect(0, 0, w, hgt);
    for (const s of stars) {
      s.tw += s.sp * dt;
      s.x -= s.drift; if (s.x < -2) s.x = w + 2;
      const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = s.c;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
      if (s.r > 1.5) {                                 // sparkle cross on bright stars
        ctx.globalAlpha = a * 0.5; ctx.strokeStyle = s.c; ctx.lineWidth = 0.6;
        ctx.beginPath(); ctx.moveTo(s.x - s.r * 3, s.y); ctx.lineTo(s.x + s.r * 3, s.y);
        ctx.moveTo(s.x, s.y - s.r * 3); ctx.lineTo(s.x, s.y + s.r * 3); ctx.stroke();
      }
    }
    if (!reduce && Math.random() < dt * 0.35) {
      meteors.push({ x: Math.random() * w * 0.8 + w * 0.2, y: Math.random() * hgt * 0.4, vx: -(500 + Math.random() * 400), vy: 220 + Math.random() * 180, life: 1 });
    }
    meteors = meteors.filter((m) => m.life > 0);
    for (const m of meteors) {
      m.x += m.vx * dt; m.y += m.vy * dt; m.life -= dt * 1.2;
      const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 0.15, m.y - m.vy * 0.15);
      g.addColorStop(0, `rgba(255,255,255,${m.life})`); g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - m.vx * 0.15, m.y - m.vy * 0.15); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    star.raf = requestAnimationFrame(frame);
  }
  star = { canvas, raf: requestAnimationFrame(frame) };
}
