// Window manager: open / focus / drag / resize / minimize / maximize / close.
import { h, emit } from "./system.js";
import { t } from "./i18n.js";

const registry = new Map(); // appId -> app definition
const windows = new Map();  // appId -> { el, app, state }
let zTop = 100;
let cascade = 0;

export function registerApp(app) { registry.set(app.id, app); }
export function apps() { return [...registry.values()]; }
export function getApp(id) { return registry.get(id); }
export function isOpen(id) { return windows.has(id); }

export function openApp(id, args = {}) {
  const app = registry.get(id);
  if (!app) throw new Error(t("沒有這個應用程式：{id}", { id }));

  const existing = windows.get(id);
  if (existing) {
    existing.el.classList.remove("minimized");
    focus(id);
    existing.api.onArgs?.(args);
    return existing;
  }

  const area = document.getElementById("windows").getBoundingClientRect();
  const w = Math.min(app.width ?? 640, area.width - 40);
  const hgt = Math.min(app.height ?? 460, area.height - 40);
  const off = (cascade++ % 6) * 28;
  const left = Math.max(10, (area.width - w) / 2 - 80 + off);
  const top = Math.max(10, (area.height - hgt) / 2 - 60 + off);

  const titleText = h("div", { class: "t" }, `${app.icon}  ${app.title}`);
  const body = h("div", { class: "win-body" });
  const el = h("div", { class: "win", style: `left:${left}px;top:${top}px;width:${w}px;height:${hgt}px` },
    h("div", { class: "win-title" },
      titleText,
      h("div", { class: "win-btns" },
        h("button", { title: t("最小化"), onclick: (e) => { e.stopPropagation(); minimize(id); } }, "—"),
        h("button", { title: t("最大化"), onclick: (e) => { e.stopPropagation(); toggleMax(id); } }, "▢"),
        h("button", { class: "close", title: t("關閉"), onclick: (e) => { e.stopPropagation(); closeApp(id); } }, "✕"),
      ),
    ),
    body,
    h("div", { class: "win-resize" }),
  );

  const win = {
    el, app, body,
    setTitle: (t) => { titleText.textContent = `${app.icon}  ${t}`; emit("windows"); },
    api: {},
  };
  windows.set(id, win);
  document.getElementById("windows").append(el);

  el.addEventListener("pointerdown", () => focus(id), true);
  makeDraggable(win);
  makeResizable(win);

  win.api = app.mount(body, args, win) || {};
  focus(id);
  emit("windows");
  return win;
}

export function closeApp(id) {
  const win = windows.get(id);
  if (!win) return false;
  win.api.onClose?.();
  win.el.remove();
  windows.delete(id);
  emit("windows");
  return true;
}

export function minimize(id) {
  windows.get(id)?.el.classList.add("minimized");
  emit("windows");
}

export function toggleMax(id) {
  windows.get(id)?.el.classList.toggle("maximized");
}

export function focus(id) {
  const win = windows.get(id);
  if (!win) return;
  win.el.style.zIndex = ++zTop;
  for (const [wid, w] of windows) w.el.classList.toggle("inactive", wid !== id);
  emit("windows");
}

export function activeId() {
  let best = null, bestZ = -1;
  for (const [id, w] of windows) {
    const z = Number(w.el.style.zIndex);
    if (!w.el.classList.contains("minimized") && z > bestZ) { best = id; bestZ = z; }
  }
  return best;
}

export function taskList() {
  return [...windows.entries()].map(([id, w]) => ({
    id, icon: w.app.icon, title: w.el.querySelector(".t").textContent.replace(/^\S+\s+/, ""),
    minimized: w.el.classList.contains("minimized"),
  }));
}

export function toggleFromTaskbar(id) {
  const w = windows.get(id);
  if (!w) return;
  if (w.el.classList.contains("minimized")) { w.el.classList.remove("minimized"); focus(id); }
  else if (activeId() === id) minimize(id);
  else focus(id);
}

function makeDraggable({ el }) {
  const bar = el.querySelector(".win-title");
  bar.addEventListener("dblclick", () => el.classList.toggle("maximized"));
  bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || el.classList.contains("maximized")) return;
    const sx = e.clientX - el.offsetLeft, sy = e.clientY - el.offsetTop;
    bar.setPointerCapture(e.pointerId);
    const move = (ev) => {
      el.style.left = `${Math.max(-el.offsetWidth + 80, ev.clientX - sx)}px`;
      el.style.top = `${Math.max(0, ev.clientY - sy)}px`;
    };
    const up = () => { bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
  });
}

function makeResizable({ el }) {
  const grip = el.querySelector(".win-resize");
  grip.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, sw = el.offsetWidth, sh = el.offsetHeight;
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => {
      el.style.width = `${Math.max(280, sw + ev.clientX - sx)}px`;
      el.style.height = `${Math.max(180, sh + ev.clientY - sy)}px`;
    };
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
}
