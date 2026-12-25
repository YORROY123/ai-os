// Tiny i18n: the Traditional Chinese text is the key, English is looked up.
//   t("送出")                       → "Send" in English, "送出" in Chinese
//   t("已移動 {n} 個檔案", { n: 3 })  → "Moved 3 files"
// Language: ?lang=en|zh in the URL, then localStorage "aios.lang", then the browser.
import apps from "./i18n/apps.js";
import ui from "./i18n/ui.js";
import core from "./i18n/core.js";

const DICT = { ...core, ...ui, ...apps };

function pick() {
  try {
    const q = new URLSearchParams(location.search).get("lang");
    if (q === "en" || q === "zh") { localStorage.setItem("aios.lang", q); return q; }
    const saved = localStorage.getItem("aios.lang");
    if (saved === "en" || saved === "zh") return saved;
  } catch { /* storage blocked */ }
  return /^zh/i.test(navigator.language || "") ? "zh" : "en";
}

export const LANG = pick();
export const isZh = LANG === "zh";
/** BCP-47 tag for dates, numbers and speech. */
export const LOCALE = isZh ? "zh-TW" : (navigator.language && !/^zh/i.test(navigator.language) ? navigator.language : "en-US");

export function t(zh, vars) {
  let s = isZh ? zh : (DICT[zh] ?? zh);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

export function setLang(lang) {
  try { localStorage.setItem("aios.lang", lang); } catch { /* ignore */ }
  location.reload();
}

document.documentElement.lang = isZh ? "zh-Hant" : "en";

// Static text in index.html: elements carry data-i18n (textContent),
// data-i18n-placeholder or data-i18n-title, holding the Chinese key.
export function translateDom(root = document) {
  if (isZh) return;
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of root.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
}
