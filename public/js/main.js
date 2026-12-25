// Boot: desktop icons, taskbar, start menu, command palette, clock.
import { h, on, api, applySettings, settings, setTheme, renderMarkdown } from "./system.js";
import { apps, openApp, taskList, toggleFromTaskbar, activeId } from "./wm.js";
import * as ai from "./ai.js";
import * as live from "./live.js";
import "./apps.js";
import { t, isZh, LOCALE, setLang, translateDom } from "./i18n.js";

translateDom(); // static text in index.html, before the boot screen lifts

applySettings();

// ---- Desktop icons ----
const icons = document.getElementById("desktop-icons");
for (const app of apps()) {
  icons.append(h("div", { class: "desk-icon", ondblclick: () => openApp(app.id), title: t("雙擊開啟") },
    h("div", { class: "ico" }, app.icon), h("div", { class: "lbl" }, app.title)));
}

// ---- Start menu ----
const startMenu = document.getElementById("start-menu");
const startApps = document.getElementById("start-apps");
for (const app of apps()) {
  startApps.append(h("button", { class: "start-app", onclick: () => { openApp(app.id); startMenu.hidden = true; } },
    h("span", { class: "ico" }, app.icon), app.title));
}
document.getElementById("start-btn").onclick = (e) => { e.stopPropagation(); startMenu.hidden = !startMenu.hidden; };
document.addEventListener("pointerdown", (e) => {
  if (!startMenu.hidden && !e.target.closest("#start-menu, #start-btn")) startMenu.hidden = true;
});
document.getElementById("btn-restart").onclick = () => location.reload();
const langBtn = document.getElementById("btn-lang");
langBtn.textContent = isZh ? "EN" : "中文";
langBtn.title = isZh ? "Switch to English" : "切換成中文"; // shown in the other language on purpose
langBtn.onclick = () => setLang(isZh ? "en" : "zh");
const renderUser = () => { startMenu.querySelector(".start-user-name").textContent = settings.username; };
on("settings", renderUser); renderUser();
api("/api/info").then((r) => r.json()).then((i) => {
  document.getElementById("start-model").textContent = `AI OS · ${i.model}`;
}).catch(() => {});

// ---- Taskbar ----
const taskItems = document.getElementById("task-items");
function renderTasks() {
  const act = activeId();
  taskItems.replaceChildren(...taskList().map((t) => h("button", {
    class: `task-item ${t.id === act ? "active" : ""}`, onclick: () => toggleFromTaskbar(t.id), title: t.title,
  }, t.icon, h("span", { style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, t.title))));
}
on("windows", renderTasks);
document.getElementById("tray-theme").onclick = () => setTheme(settings.theme === "dark" ? "light" : "dark");

const clock = document.getElementById("clock");
function tick() {
  const d = new Date();
  clock.innerHTML = `${d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}<br><small>${d.toLocaleDateString(LOCALE)}</small>`;
}
tick(); setInterval(tick, 10_000);

// ---- Command palette ----
const palette = document.getElementById("palette");
const pInput = document.getElementById("palette-input");
const pOut = document.getElementById("palette-output");
function openPalette() { palette.hidden = false; pInput.value = ""; pOut.replaceChildren(); pInput.focus(); }
function closePalette() { palette.hidden = true; }
document.getElementById("ask-btn").onclick = openPalette;
palette.addEventListener("pointerdown", (e) => { if (e.target === palette) closePalette(); });
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); palette.hidden ? openPalette() : closePalette(); }
  else if (e.key === "Escape" && !palette.hidden) closePalette();
});
pInput.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const text = pInput.value.trim();
  if (!text || ai.isBusy()) return;
  pInput.value = "";
  let reply = "";
  const textEl = h("div");
  const chips = h("div");
  pOut.replaceChildren(chips, textEl);
  textEl.innerHTML = `<span style='opacity:.6'>${t("Nova 思考中…")}</span>`;
  ai.ask(text, {
    onText: (t) => { reply += t; textEl.innerHTML = renderMarkdown(reply); pOut.scrollTop = pOut.scrollHeight; },
    onToolStart: (n) => chips.append(h("span", { class: "chip" }, `⚙ ${ai.TOOL_LABELS[n] || n}`)),
    onError: (m) => { textEl.textContent = `⚠ ${m}`; },
    onDone: () => { if (!reply && !textEl.textContent.startsWith("⚠")) textEl.textContent = t("✓ 完成"); },
  });
});

// ---- Live mode ----
const liveBtn = document.getElementById("live-btn");
liveBtn.onclick = () => live.toggleLive();
on("live:active", (on) => liveBtn.classList.toggle("on", on));
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); live.toggleLive(); }
});
api("/api/info").then((r) => r.json()).then((i) => { if (!i.live) liveBtn.hidden = true; }).catch(() => {});

// ---- Boot ----
setTimeout(() => {
  document.getElementById("boot").classList.add("done");
  if (!localStorage.getItem("aios.booted")) {
    localStorage.setItem("aios.booted", "1");
    openApp("notes", { path: "/歡迎.txt" });
  }
}, 1300);
