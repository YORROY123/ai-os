// Live mode UI: a floating, always-on-top Nova bar (Document Picture-in-Picture
// when the browser has it), voice in (speech recognition) and voice out
// (speech synthesis), the heads-up countdown, and hand-back events.
import { h, api, notify, confirmAction, emit } from "./system.js";
import * as ai from "./ai.js";
import { t, isZh, LANG, LOCALE } from "./i18n.js";

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// Voice follows the UI language: in Chinese mode zh-TW / zh-CN from the browser,
// otherwise the i18n locale (en-US, or the browser's own non-Chinese locale).
const VOICE_LANG = isZh ? (/^zh-(CN|SG|Hans)/i.test(navigator.language) ? "zh-CN" : "zh-TW") : LOCALE;
const PREFS_KEY = "aios.live";
const prefs = { voiceOut: true, mic: true, intro: false, sandbox: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

const STOP_WORDS = /^(停|停止|停下|取消|不要|等一下|等等|暫停|算了|stop|stop it|cancel|wait|hold on|no|never ?mind)[。！!.,\s]*$/i;

let active = false;
let pip = null;              // Picture-in-Picture window, if open
let events = null;           // AbortController for the hand-back event stream
let rec = null, recOn = false, hearing = false;
let speakingUntil = 0;
let pendingHeadsUp = null;   // { resolve }
let reply = "";
let checked = "";            // result of the independent check, if it ran
let starting = null;         // Promise while the control host is starting

// ---------- The bar ----------
const orb = h("div", { class: "lv-orb idle" }, h("i"), h("i"), h("i"));
const title = h("div", { class: "lv-title" }, "Nova");
const status = h("div", { class: "lv-status" }, t("準備好了"));
const sub = h("div", { class: "lv-sub" }, "");
const steps = h("div", { class: "lv-steps" });
const micBtn = h("button", { class: "lv-btn", title: t("麥克風（說話就能下指令或打斷 Nova）"), onclick: () => setMic(!prefs.mic) }, "🎤");
const voiceBtn = h("button", { class: "lv-btn", title: t("Nova 講話"), onclick: () => { prefs.voiceOut = !prefs.voiceOut; savePrefs(); paintToggles(); if (!prefs.voiceOut) speechSynthesis.cancel(); } }, "🔊");
const input = h("input", { class: "lv-input", placeholder: t("說話，或在這裡打字…"), autocomplete: "off" });
const stopBtn = h("button", { class: "lv-btn lv-stop", title: t("停止 Nova 目前的動作"), onclick: () => stopNow(t("你按了停止")) }, "■");
const closeBtn = h("button", { class: "lv-btn", title: t("結束即時模式"), onclick: () => stopLive() }, "✕");
const sandboxBtn = h("button", { class: "lv-btn lv-mode", title: t("切換：在你的電腦上操作 / 在 Windows 沙箱裡操作"), onclick: () => switchMode() }, "🖥");
let sandboxReady = null; // from /api/info
const hu = h("div", { class: "lv-headsup", hidden: true });

input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const t = input.value.trim();
  if (!t) return;
  input.value = "";
  command(t);
});

const bar = h("div", { class: "lv-bar" },
  h("div", { class: "lv-top" }, orb, h("div", { class: "lv-head" }, title, status), sandboxBtn, voiceBtn, micBtn, closeBtn),
  hu,
  h("div", { class: "lv-mid" }, sub, steps),
  h("div", { class: "lv-row" }, input, stopBtn));

function paintToggles() {
  sandboxBtn.textContent = prefs.sandbox ? "🧪" : "🖥";
  sandboxBtn.classList.toggle("on", prefs.sandbox);
  title.textContent = prefs.sandbox ? t("Nova · 沙盒模式") : "Nova";
  micBtn.classList.toggle("off", !prefs.mic || !SR);
  micBtn.textContent = prefs.mic && SR ? "🎤" : "🎙";
  voiceBtn.classList.toggle("off", !prefs.voiceOut);
  voiceBtn.textContent = prefs.voiceOut ? "🔊" : "🔇";
  if (!SR) micBtn.title = t("這個瀏覽器不支援語音輸入（請用 Chrome 或 Edge）");
}

function state(name, text, detail) {
  orb.className = `lv-orb ${name}`;
  if (text != null) status.textContent = text;
  if (detail != null) sub.textContent = detail;
  stopBtn.disabled = !ai.isBusy();
}

function addStep(label) {
  const el = h("span", { class: "lv-step" }, label);
  steps.append(el);
  while (steps.children.length > 6) steps.firstChild.remove();
}

// ---------- Floating window ----------
async function openFloating() {
  if ("documentPictureInPicture" in window) {
    try {
      pip = await documentPictureInPicture.requestWindow({ width: 400, height: 250 });
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        pip.document.head.append(h("link", { rel: "stylesheet", href: link.href }));
      }
      pip.document.body.className = `${document.body.className} lv-pip`;
      pip.document.title = "Nova";
      pip.document.body.append(bar);
      pip.addEventListener("pagehide", () => {
        pip = null;
        if (active) { document.body.append(bar); bar.classList.add("docked"); }
      });
      return;
    } catch { /* fall back to an in-page bar */ }
  }
  bar.classList.add("docked");
  document.body.append(bar);
}

// ---------- Voice out ----------
let zhVoice = null;
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  const base = VOICE_LANG.slice(0, 2);
  zhVoice = voices.find((v) => v.lang.replace("_", "-").toLowerCase() === VOICE_LANG.toLowerCase())
    || voices.find((v) => v.lang.toLowerCase().startsWith(base)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

function speak(text) {
  if (!prefs.voiceOut || !("speechSynthesis" in window) || !text) return;
  const clean = text.replace(/[*_`#>|]/g, "").replace(/\n+/g, isZh ? "。" : ". ").slice(0, 160);
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = /[\u4e00-\u9fff]/.test(clean) ? (VOICE_LANG.startsWith("zh") ? VOICE_LANG : "zh-TW") : VOICE_LANG;
  if (zhVoice && !u.lang.startsWith(zhVoice.lang.slice(0, 2))) zhVoice = null;
  if (zhVoice) u.voice = zhVoice;
  u.rate = 1.08;
  speakingUntil = Date.now() + 60_000;
  u.onend = u.onerror = () => { speakingUntil = Date.now() + 400; if (!ai.isBusy()) state("idle", null); };
  speechSynthesis.speak(u);
  if (!ai.isBusy()) state("speaking", null);
}

// ---------- Voice in ----------
function setMic(on) {
  prefs.mic = on; savePrefs(); paintToggles();
  if (on && active) startRec(); else stopRec();
}

function startRec() {
  if (!SR || recOn) return;
  rec = new SR();
  rec.lang = VOICE_LANG;
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    if (Date.now() < speakingUntil) return; // don't hear Nova's own voice
    let interim = "", final = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) final += t; else interim += t;
    }
    if (interim) { hearing = true; sub.textContent = `🎤 ${interim}`; if (!ai.isBusy()) orb.className = "lv-orb listening"; }
    if (final.trim()) { hearing = false; command(final.trim(), true); }
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      notify(t("無法使用麥克風"), t("請允許瀏覽器使用麥克風，或直接打字。"));
      setMic(false);
    }
  };
  rec.onend = () => { recOn = false; if (active && prefs.mic) setTimeout(startRec, 250); };
  try { rec.start(); recOn = true; } catch { /* already started */ }
}
function stopRec() {
  recOn = false;
  try { rec?.abort(); } catch { /* ignore */ }
  rec = null;
}

// ---------- Commands ----------
async function command(text, spoken = false) {
  if (pendingHeadsUp && STOP_WORDS.test(text)) { pendingHeadsUp.resolve(false); return; }
  if (ai.isBusy()) {
    if (STOP_WORDS.test(text)) { stopNow(t("你說了「{text}」", { text })); return; }
    // Barge-in: stop the current task, then do what was just said.
    ai.interrupt(t("使用者打斷並說：「{text}」", { text }));
    await waitIdle();
  } else if (STOP_WORDS.test(text)) {
    speechSynthesis.cancel();
    return;
  }
  run(text, spoken);
}

const waitIdle = () => new Promise((r) => { const t = setInterval(() => { if (!ai.isBusy()) { clearInterval(t); r(); } }, 60); });

async function run(text) {
  if (starting) await starting; // typed before the start finished
  if (!active) return;
  speechSynthesis.cancel();
  reply = "";
  checked = "";
  steps.replaceChildren();
  state("thinking", t("思考中…"), t("「{text}」", { text }));
  if (prefs.sandbox) state("thinking", t("連線到沙箱…"), t("第一次啟動沙箱大約要 30–60 秒"));
  const armed = await api("/api/live/start", { method: "POST", body: JSON.stringify({ sandbox: prefs.sandbox, lang: LANG }) }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
  if (!armed.ok) { state("idle", t("無法控制電腦"), armed.error); return; }
  await ai.ask(text, {
    onThinking: () => state("thinking", t("思考中…")),
    onText: (t) => { reply += t; state("thinking", null, reply.slice(-140)); },
    onToolStart: (n) => {
      const label = ai.TOOL_LABELS[n] || n;
      state(n === "screenshot" || n === "zoom" ? "looking" : "acting", label.replace(/^[^\p{L}\s]+\s/u, ""));
    },
    onToolResult: (n, r) => { if (n !== "screenshot" && n !== "cursor_position") addStep(`${r.is_error ? "✗" : "✓"} ${(ai.TOOL_LABELS[n] || n).replace(/^[^\p{L}\s]+\s/u, "")}`); },
    onVerify: (v, why) => {
      if (v === "checking") state("looking", t("🔎 自我檢查中…"), t("另一個 AI 正在看螢幕，確認真的完成了"));
      else if (v === "pass") { checked = "pass"; addStep(t("🔎 已確認完成")); }
      else if (v === "fail") { addStep(t("🔎 還沒完成，繼續修正")); state("acting", t("檢查發現還沒完成，繼續修正…"), why); reply = ""; }
      else addStep(t("🔎 無法確認"));
    },
    onCompact: (phase) => {
      if (phase === "start") state("thinking", t("整理筆記中…"), t("步驟很多，先把進度整理成摘要，讓 Nova 保持快速"));
      else if (phase === "done") addStep(t("🗒 已整理進度"));
    },
    onInterrupted: (why) => state("paused", t("✋ 已停下"), t("{why}。說話或輸入新指令，Nova 會接著做。", { why })),
    onError: (m) => state("idle", t("出了點問題"), m),
    onDone: () => {
      api("/api/live/stop", { method: "POST", body: "{}" }).catch(() => {});
      if (orb.classList.contains("paused")) return;
      if (status.textContent !== t("出了點問題")) state("idle", checked === "pass" ? t("完成 ✓ 已檢查") : t("完成 ✓"), reply ? reply.slice(0, 200) : "");
      speak(reply);
    },
  });
}

function stopNow(why) {
  if (pendingHeadsUp) pendingHeadsUp.resolve(false);
  speechSynthesis.cancel();
  ai.interrupt(why);
}

// ---------- Heads-up countdown ----------
function headsUp(message, seconds) {
  return new Promise((resolve) => {
    let left = seconds;
    const count = h("b", {}, String(left));
    const done = (ok) => {
      clearInterval(timer);
      pendingHeadsUp = null;
      hu.hidden = true;
      api("/api/live/label", { method: "POST", body: JSON.stringify({ text: t("Nova 正在操作") }) }).catch(() => {});
      resolve(ok);
    };
    hu.replaceChildren(
      h("div", { class: "lv-hu-ring" }, count),
      h("div", { class: "lv-hu-text" }, h("small", {}, t("⏳ 即將執行，說「停」或按取消")), message.replace(/^(即將|About to)\s*/i, "")),
      h("button", { class: "lv-btn lv-hu-cancel", onclick: () => done(false) }, t("取消")));
    hu.hidden = false;
    hu.style.setProperty("--secs", `${seconds}s`);
    hu.classList.remove("run"); void hu.offsetWidth; hu.classList.add("run");
    pendingHeadsUp = { resolve: done };
    api("/api/live/label", { method: "POST", body: JSON.stringify({ text: t("即將{x}（說「停」可取消）", { x: message.replace(/^(即將|About to)\s*/i, "") }) }) }).catch(() => {});
    speak(message);
    const timer = setInterval(() => {
      left -= 1;
      count.textContent = String(Math.max(left, 0));
      if (left <= 0) done(true);
    }, 1000);
  });
}
ai.setHeadsUpHandler(headsUp);

// ---------- Hand-back events (Esc×2, mouse moved) ----------
async function listenEvents() {
  events = new AbortController();
  try {
    const res = await api("/api/live/events", { signal: events.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (line) onLiveEvent(JSON.parse(line.slice(6)));
      }
    }
  } catch { /* closed */ }
}

function onLiveEvent(e) {
  if (e.type === "esc2" || e.type === "takeover") {
    const why = e.type === "esc2" ? t("你連按了兩次 Esc") : t("你移動了滑鼠");
    if (pendingHeadsUp) pendingHeadsUp.resolve(false);
    if (ai.interrupt(t("{why}，使用者收回了控制權", { why }))) {
      state("paused", t("✋ 交給你了"), t("{why}。要 Nova 繼續，說話或輸入指令就好。", { why }));
      speechSynthesis.cancel();
      speak(t("好，交給你。"));
    }
  } else if (e.type === "stopped" && active) {
    state("idle", t("控制程式已停止"), t("下一個指令會自動重新啟動。"));
  }
}

// ---------- Start / stop ----------
export const isActive = () => active;

export async function startLive() {
  if (active) { if (pip) pip.focus(); return; }
  if (!prefs.intro) {
    const ok = await confirmAction({
      title: t("開始即時模式：讓 Nova 看螢幕、用滑鼠鍵盤幫你做事"),
      lines: [
        t("👀 Nova 會截取你的主螢幕來看畫面，截圖會傳給 Claude 分析。"),
        t("🖱 Nova 會移動滑鼠、點按、打字，螢幕周圍會亮起紫色光框。"),
        t("✋ 隨時接手：移動滑鼠，或連按兩次 Esc，Nova 立刻停下。"),
        t("⏳ 傳送、購買、刪除前，Nova 會先倒數幾秒，說「停」就取消。"),
        t("🔑 Nova 不會幫你輸入密碼或付款資料，遇到會請你自己來。"),
        t("🎤 語音辨識由瀏覽器提供（Chrome / Edge 會把聲音送到其語音服務）。"),
        t("🧪 想先放心試？按小視窗上的 🖥 切換成沙盒模式，Nova 會在用完就消失的 Windows 沙箱裡操作。"),
      ],
      okText: t("開始即時模式"),
    });
    if (!ok) return;
    prefs.intro = true; savePrefs();
  }
  active = true;
  await openFloating(); // right after the click, while the page still has user activation
  paintToggles();
  state("thinking", t("啟動中…"), "");
  let finish;
  starting = new Promise((r) => (finish = r));
  try {
    if (prefs.sandbox && sandboxReady === false) prefs.sandbox = false; // not installed: fall back quietly
    paintToggles();
    if (prefs.sandbox) state("thinking", t("正在啟動 Windows 沙箱…"), t("一台乾淨、用完就消失的 Windows，第一次約 30–60 秒"));
    const res = await api("/api/live/start", { method: "POST", body: JSON.stringify({ sandbox: prefs.sandbox, lang: LANG }) }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
    if (!res.ok) {
      notify(t("無法開始即時模式"), res.error || "");
      return stopLive();
    }
    await api("/api/live/stop", { method: "POST", body: "{}" }).catch(() => {}); // glow only while Nova works
    ai.setSandbox(prefs.sandbox);
    ai.setLive(true);
  } finally {
    starting = null;
    finish();
  }
  listenEvents();
  if (prefs.mic) startRec();
  state("idle", t("我在，想要我做什麼？"), SR && prefs.mic ? t("直接說話就可以，例如「幫我打開小畫家畫一個笑臉」") : t("在下面輸入指令"));
  speak(t("我在，想要我做什麼？"));
  emit("live:active", true);
}

export async function stopLive() {
  if (!active) return;
  active = false;
  stopNow(t("即時模式已結束"));
  stopRec();
  events?.abort();
  ai.setLive(false);
  api("/api/live/stop", { method: "POST", body: "{}" }).catch(() => {});
  if (pip) { pip.close(); pip = null; }
  bar.remove();
  bar.classList.remove("docked");
  emit("live:active", false);
}

export const toggleLive = () => (active ? stopLive() : startLive());

api("/api/info").then((r) => r.json()).then((i) => { sandboxReady = !!i.sandbox; }).catch(() => {});

// 🖥 your own PC  ⇄  🧪 Windows Sandbox (clean, disposable, can't touch your files)
async function switchMode() {
  if (ai.isBusy() || starting) return;
  const next = !prefs.sandbox;
  if (next && sandboxReady === false) {
    state("idle", t("這台電腦還沒開啟 Windows 沙箱"),
      t("開啟方式：用系統管理員身分開 PowerShell，執行 Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All，重新開機後再按 🧪（需要 Windows 專業版或企業版）。"));
    return;
  }
  prefs.sandbox = next; savePrefs(); paintToggles();
  state("thinking", next ? t("正在啟動 Windows 沙箱…") : t("切換回你的電腦…"), next ? t("一台乾淨、用完就消失的 Windows，第一次約 30–60 秒") : "");
  let finish;
  starting = new Promise((r) => (finish = r));
  try {
    const res = await api("/api/live/start", { method: "POST", body: JSON.stringify({ sandbox: next, lang: LANG }) }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
    await api("/api/live/stop", { method: "POST", body: "{}" }).catch(() => {});
    if (!res.ok) {
      prefs.sandbox = !next; savePrefs(); paintToggles();
      state("idle", t("切換失敗"), res.error || "");
      return;
    }
    ai.setSandbox(next);
    state("idle", next ? t("🧪 沙盒模式：Nova 在沙箱裡操作") : t("🖥 回到你的電腦"),
      next ? t("沙箱裡的東西不會影響你的電腦，關掉沙箱視窗就全部消失。") : t("Nova 會操作你的主螢幕。"));
  } finally {
    starting = null;
    finish();
  }
}
