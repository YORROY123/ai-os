// AI core: keeps the conversation, streams turns from /api/chat and runs the
// OS tools Claude asks for, then sends the results back (client-side loop).
import { fs, setTheme, setWallpaper, notify, emit, WALLPAPERS, api, confirmAction } from "./system.js";
import { openApp, closeApp } from "./wm.js";
import { t, LANG } from "./i18n.js";

const HISTORY_KEY = "aios.chat";
const MAX_TOOL_ROUNDS = 25;
const MAX_LIVE_ROUNDS = 80;   // live mode: many small screen actions
const APPS = ["assistant", "notes", "files", "terminal", "settings", "calculator", "mycomputer", "timemachine"];

// history: Anthropic `messages` array, kept verbatim (incl. thinking blocks)
export let history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
let busy = false;

// ---- Live mode (Nova sees the screen, uses mouse + keyboard) ----
let live = false;
let interrupted = null;        // reason string once the user takes back control
let controller = null;         // aborts the in-flight /api/chat stream
let headsUp = async () => true; // UI hook: countdown before risky actions
let lastHeadsUpOk = 0;          // a countdown the user let pass covers the next risky action
const MUTATING = new Set(["left_click", "right_click", "middle_click", "double_click", "triple_click", "left_click_drag",
  "left_mouse_down", "left_mouse_up", "scroll", "type", "key", "hold_key"]);
const COMPACT_AT_IMAGES = 24;   // summarize the session before screenshots pile up
let sandbox = false;           // Live mode is driving Windows Sandbox, not this PC
export const isLive = () => live;
export function setSandbox(on) { sandbox = !!on; }
export function setLive(on) { live = !!on; emit("live:mode", live); }
export function setHeadsUpHandler(fn) { headsUp = fn; }

/** Stop whatever Nova is doing right now (voice barge-in, Esc×2, mouse takeover). */
export function interrupt(reason = "使用者打斷了") {
  if (!busy) return false;
  interrupted = reason;
  controller?.abort();
  return true;
}

function save() {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); }
  catch { /* storage full: keep in memory */ }
}

export function clearHistory() {
  history = [];
  save();
  emit("chat:reset");
}
export const isBusy = () => busy;

// ---- Tools (executed in the browser) ----
const str = (v) => typeof v === "string";
const TOOL_IMPL = {
  open_app({ app, file_path }) {
    if (!APPS.includes(app)) throw new Error(`未知的應用程式：${app}`);
    openApp(app, file_path ? { path: file_path } : {});
    return `已開啟 ${app}${file_path ? `（${file_path}）` : ""}`;
  },
  close_app({ app }) {
    return closeApp(app) ? `已關閉 ${app}` : `${app} 原本就沒有開啟`;
  },
  list_files({ dir }) {
    const list = fs.list(dir || "/");
    if (!list.length) return `${dir || "/"} 底下沒有檔案`;
    return list.map((f) => `${f.path}  (${f.size} 字)`).join("\n");
  },
  read_file({ path }) { return fs.read(path); },
  write_file({ path, content }) {
    if (!str(content)) throw new Error("content 必須是字串");
    const p = fs.write(path, content);
    return `已寫入 ${p}（${content.length} 字）`;
  },
  delete_file({ path }) { return `已刪除 ${fs.remove(path)}`; },
  set_wallpaper({ wallpaper }) { setWallpaper(wallpaper); return `桌布已換成 ${WALLPAPERS[wallpaper]}`; },
  set_theme({ mode }) { setTheme(mode); return `已切換為${mode === "light" ? "淺色" : "深色"}主題`; },
  notify({ title, body }) { notify(title, body); return "通知已顯示"; },
};

// Required string fields per tool — inputs stream eagerly, so validate before running.
const REQUIRED = {
  heads_up: ["message"],
  open_app: ["app", "file_path"], close_app: ["app"], list_files: ["dir"], read_file: ["path"],
  write_file: ["path", "content"], delete_file: ["path"], set_wallpaper: ["wallpaper"],
  set_theme: ["mode"], notify: ["title", "body"],
};

export const TOOL_LABELS = {
  open_app: t("開啟程式"), close_app: t("關閉程式"), list_files: t("列出檔案"), read_file: t("讀取檔案"),
  write_file: t("寫入檔案"), delete_file: t("刪除檔案"), set_wallpaper: t("更換桌布"), set_theme: t("切換主題"), notify: t("發送通知"),
  win_system_info: t("🖥 系統資訊"), win_list_dir: t("🖥 查看資料夾"), win_folder_summary: t("🖥 分析資料夾"),
  win_search_files: t("🖥 搜尋檔案"), win_create_folder: t("🖥 建立資料夾"), win_move: t("🖥 搬移檔案"),
  win_recycle: t("🖥 丟資源回收筒"), win_undo: t("⏪ 時光機復原"), win_open: t("🖥 開啟"), win_list_apps: t("🖥 查詢程式"),
  win_launch_app: t("🚀 啟動程式"), win_list_windows: t("🖥 查看視窗"), win_close_app: t("🖥 關閉程式"),
  heads_up: t("⏳ 動作前倒數"),
  screenshot: t("👀 看螢幕"), zoom: t("🔍 放大查看"), left_click: t("🖱 點按"), right_click: t("🖱 右鍵"), middle_click: t("🖱 中鍵"),
  double_click: t("🖱 連點兩下"), triple_click: t("🖱 連點三下"), left_click_drag: t("🖱 拖曳"), mouse_move: t("🖱 移動滑鼠"),
  left_mouse_down: t("🖱 按住"), left_mouse_up: t("🖱 放開"), cursor_position: t("🖱 滑鼠位置"), scroll: t("🖱 捲動"),
  type: t("⌨ 打字"), key: t("⌨ 按鍵"), hold_key: t("⌨ 按住按鍵"), wait: t("⏱ 等待"),
};

// Real-computer tools: required fields + which ones need the user's OK first.
const WIN_REQUIRED = {
  win_system_info: [], win_list_dir: ["path"], win_folder_summary: ["path"], win_search_files: ["root", "query"],
  win_create_folder: ["path"], win_move: [], win_recycle: ["path"], win_undo: [], win_open: ["target"],
  win_list_apps: ["query"], win_launch_app: ["name"], win_list_windows: [], win_close_app: ["process_name"],
};
const CONFIRM = {
  win_move: (i) => {
    const base = commonDir(i.moves.flatMap((m) => [m.from, m.to]));
    const rel = (p) => (base && p.toLowerCase().startsWith(base.toLowerCase()) ? p.slice(base.length).replace(/^[\\/]/, "") : p);
    return {
      title: t("搬移 / 重新命名 {n} 個項目", { n: i.moves.length }),
      lines: [...(base ? [`📂 ${base}`, ""] : []), ...i.moves.map((m) => `${rel(m.from)}  →  ${rel(m.to)}`)],
      okText: t("核准計畫"),
    };
  },
  win_recycle: (i) => ({ title: t("移到資源回收筒"), lines: [i.path], danger: true, okText: t("移到回收筒") }),
  win_close_app: (i) => ({ title: t("關閉 {name} 的視窗", { name: i.process_name }), lines: [t("程式會照常詢問是否儲存未儲存的內容")], okText: t("關閉") }),
};

function commonDir(paths) {
  const split = paths.map((p) => p.split(/[\\/]/));
  const first = split[0] || [];
  let n = 0;
  while (n < first.length - 1 && split.every((parts) => parts.length > n + 1 && parts[n].toLowerCase() === first[n].toLowerCase())) n++;
  return n > 1 ? first.slice(0, n).join("\\") : "";
}

// Activity log of everything done to the real computer.
const LOG_KEY = "aios.activity";
export const activity = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
function logActivity(entry) {
  activity.push({ at: Date.now(), ...entry });
  while (activity.length > 300) activity.shift();
  try { localStorage.setItem(LOG_KEY, JSON.stringify(activity)); } catch { /* full */ }
  emit("activity");
}

export async function runWinTool(name, input) {
  const res = await api(`/api/win/${name}`, { method: "POST", body: JSON.stringify(input) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
  return out;
}

// Claude's computer toolset: executed by the server's live host.
async function runComputer(block, failedEarlier) {
  const base = { type: "tool_result", tool_use_id: block.id, toolset_name: "computer" };
  if (failedEarlier) return { ...base, is_error: true, content: "Not executed: an earlier computer action in this turn failed." };
  if (interrupted) return { ...base, is_error: true, content: `Not executed: ${interrupted}` };
  if (!block.input || typeof block.input !== "object") return { ...base, is_error: true, content: "INVALID_JSON: 參數無法解析，請重新呼叫。" };
  const call = async (input) => {
    const res = await api(`/api/computer/${block.name}`, { method: "POST", body: JSON.stringify(input) });
    return res.json();
  };
  let out;
  try {
    out = await call(block.input);
  } catch (err) {
    // We don't know whether the action reached the screen.
    return { ...base, is_error: true, content: `結果不確定（${err.message}）。不要直接重做，先 screenshot 確認現在的狀態。` };
  }
  try {
    if (!out.ok && out.needs_heads_up) {
      // Trusted policy: this action may send, pay or delete for good.
      const recent = Date.now() - lastHeadsUpOk < 20_000;
      const ok = recent || (await headsUp(out.needs_heads_up, 4));
      logActivity({ tool: "heads_up", label: TOOL_LABELS.heads_up, ok, detail: `${out.needs_heads_up}${ok ? "" : t("（使用者取消）")}` });
      if (!ok) return { ...base, is_error: true, content: "使用者取消了這個動作（它可能會送出、付款或永久刪除）。不要執行，停下來問使用者想怎麼做。" };
      if (!recent) lastHeadsUpOk = Date.now();
      out = await call({ ...block.input, confirmed: true });
    }
    if (!out.ok) throw new Error(out.error || "動作失敗");
    if (block.name !== "screenshot" && block.name !== "zoom" && block.name !== "cursor_position" && block.name !== "wait") {
      logActivity({ tool: block.name, label: TOOL_LABELS[block.name] || block.name, ok: true, detail: block.name === "type" ? `「${block.input.text}」` : JSON.stringify(block.input) });
    }
    if (out.image) {
      return { ...base, content: [{ type: "image", source: { type: "base64", media_type: out.image.media_type, data: out.image.data } }] };
    }
    return { ...base, content: [{ type: "text", text: out.text || "OK" }] };
  } catch (err) {
    return { ...base, is_error: true, content: err.message };
  }
}

async function runTool(block) {
  const input = block.input;
  const fail = (msg) => ({ type: "tool_result", tool_use_id: block.id, is_error: true, content: msg });
  if (!input || typeof input !== "object") return fail("INVALID_JSON: 工具參數無法解析，請重新呼叫。");
  const isWin = block.name.startsWith("win_");
  const required = isWin ? WIN_REQUIRED[block.name] : REQUIRED[block.name];
  if (!required) return fail(`未知的工具：${block.name}`);
  const missing = required.filter((k) => !str(input[k]));
  if (block.name === "win_move" && !(Array.isArray(input.moves) && input.moves.length && input.moves.every((m) => m && str(m.from) && str(m.to)))) {
    missing.push("moves");
  }
  if (missing.length) return fail(`INVALID_JSON: 缺少或錯誤的參數：${missing.join(", ")}，請重新呼叫。`);

  if (block.name === "heads_up") {
    const ok = await headsUp(String(input.message || ""), Math.max(3, Math.min(8, Number(input.seconds) || 4)));
    if (ok) lastHeadsUpOk = Date.now();
    logActivity({ tool: "heads_up", label: TOOL_LABELS.heads_up, ok, detail: `${input.message}${ok ? "" : t("（使用者取消）")}` });
    return ok ? { type: "tool_result", tool_use_id: block.id, content: "使用者沒有喊停，可以繼續。" }
      : fail("使用者取消了這個動作。不要執行，停下來問使用者想怎麼做。");
  }

  if (!isWin) {
    try { return { type: "tool_result", tool_use_id: block.id, content: String(TOOL_IMPL[block.name](input)) }; }
    catch (err) { return fail(err.message); }
  }

  const label = TOOL_LABELS[block.name] || block.name;
  if (live && sandbox) return fail("現在是沙盒模式：win_ 工具會動到使用者真正的電腦，所以被擋下。請在沙箱的畫面上操作。");
  if (CONFIRM[block.name]) {
    const ok = await confirmAction(CONFIRM[block.name](input));
    if (!ok) {
      logActivity({ tool: block.name, label, ok: false, detail: t("使用者拒絕") });
      return fail("使用者拒絕了這個動作。請不要重試或換方式執行，先問使用者想怎麼做。");
    }
  }
  try {
    const out = await runWinTool(block.name, input);
    logActivity({ tool: block.name, label, ok: out.ok, detail: (out.result || out.error || "").slice(0, 2000) });
    if (["win_move", "win_create_folder", "win_recycle", "win_undo"].includes(block.name)) emit("realfs");
    return out.ok ? { type: "tool_result", tool_use_id: block.id, content: out.result } : fail(out.error || out.result);
  } catch (err) {
    logActivity({ tool: block.name, label, ok: false, detail: err.message });
    return fail(err.message);
  }
}

// ---- Streaming one turn ----
async function streamTurn(messages, handlers, signal) {
  const res = await api("/api/chat", { method: "POST", body: JSON.stringify({ messages, live, lang: LANG }), signal });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(t("伺服器回應 {status}：{detail}", { status: res.status, detail }));
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let final = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message", data = "";
      for (const line of raw.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      const payload = data ? JSON.parse(data) : {};
      if (event === "text") handlers.onText?.(payload.text);
      else if (event === "thinking") handlers.onThinking?.();
      else if (event === "tool_start") handlers.onToolStart?.(payload.name, payload.toolset);
      else if (event === "error") throw new Error(payload.message);
      else if (event === "done") final = payload;
    }
  }
  if (!final) throw new Error(t("連線中斷，沒有收到完整回應"));
  return final;
}

/**
 * Send a user message and run the agent loop until Claude stops calling tools.
 * handlers: onUser(text), onTurnStart(), onText(delta), onThinking(), onToolStart(name),
 *           onToolResult(name, result), onTurnEnd(), onError(msg), onDone()
 */
export async function ask(text, handlers = {}) {
  if (busy) throw new Error(t("Nova 正在忙，請稍候"));
  busy = true;
  interrupted = null;
  emit("chat:busy", true);
  const snapshot = history.length;
  // After an interruption the history can end with our tool results: keep the
  // roles alternating by adding the new words to that same user turn.
  const last = history[history.length - 1];
  if (last?.role === "user" && Array.isArray(last.content)) last.content.push({ type: "text", text });
  else history.push({ role: "user", content: text });
  emit("chat:user", text);
  handlers.onUser?.(text);
  const fanout = (name, ...a) => { handlers[name]?.(...a); emit(`chat:${name}`, a); };

  let acted = false;     // Nova changed something on screen during this request
  let verified = false;  // the independent check ran once already
  try {
    const maxRounds = live ? MAX_LIVE_ROUNDS : MAX_TOOL_ROUNDS;
    for (let round = 0; round < maxRounds; round++) {
      if (interrupted) break;
      if (live && countImages(history) > COMPACT_AT_IMAGES) await compact(text, fanout);
      if (interrupted) break;
      fanout("onTurnStart");
      controller = new AbortController();
      const final = await streamTurn(history, {
        onText: (d) => fanout("onText", d),
        onThinking: () => fanout("onThinking"),
        onToolStart: (n, ts) => fanout("onToolStart", n, ts),
      }, controller.signal);
      history.push({ role: "assistant", content: final.content });
      fanout("onTurnEnd");

      if (final.stop_reason === "refusal") {
        fanout("onError", t("這個請求被安全機制拒絕了，換個說法試試。"));
        break;
      }
      if (final.stop_reason === "max_tokens") {
        fanout("onError", t("回應太長被截斷了。"));
        break;
      }
      if (final.stop_reason !== "tool_use") {
        // Live mode: before saying "done", an independent checker looks at the
        // screen (the model never marks its own work as complete).
        if (live && acted && !verified && !interrupted && final.stop_reason === "end_turn") {
          verified = true;
          const claim = final.content.filter((b) => b.type === "text").map((b) => b.text).join("");
          fanout("onVerify", "checking");
          const v = await verify(text, claim);
          fanout("onVerify", v.verdict, v.reason);
          if (v.verdict === "fail" && !interrupted) {
            history.push({ role: "user", content: [{ type: "text", text: `［自動檢查］獨立檢查者看了現在的螢幕，認為任務還沒完成：${v.reason}\n請先 screenshot 確認；如果真的沒完成就修正，如果你確定已經完成，簡短說明理由。` }] });
            continue;
          }
        }
        break;
      }

      // Run sequentially: confirmations appear one at a time, in order. Every
      // tool_use gets a result, even after an interruption.
      const results = [];
      let computerFailed = false;
      for (const b of final.content.filter((x) => x.type === "tool_use")) {
        let r;
        if (b.toolset_name === "computer") {
          r = await runComputer(b, computerFailed);
          if (r.is_error) computerFailed = true;
          else if (MUTATING.has(b.name)) acted = true;
        } else if (interrupted) {
          r = { type: "tool_result", tool_use_id: b.id, is_error: true, content: `Not executed: ${interrupted}` };
        } else {
          r = await runTool(b);
        }
        fanout("onToolResult", b.name, r);
        results.push(r);
      }
      history.push({ role: "user", content: results });
    }
    save();
    if (interrupted) fanout("onInterrupted", interrupted);
  } catch (err) {
    if (interrupted) {
      // Stopped mid-stream: the partial reply is dropped, the history up to the
      // last complete step stays (it still ends with a user turn).
      save();
      fanout("onInterrupted", interrupted);
    } else {
      // Roll back the incomplete exchange so the history stays valid (unless the
      // session was compacted meanwhile: then it already ends with a user turn).
      if (history.length >= snapshot) history.length = snapshot;
      if (history[history.length - 1]?.role === "user" && Array.isArray(history[history.length - 1].content)) {
        const c = history[history.length - 1].content;
        if (c[c.length - 1]?.type === "text" && c[c.length - 1].text === text) c.pop();
      }
      save();
      fanout("onError", err.message);
    }
  } finally {
    controller = null;
    busy = false;
    emit("chat:busy", false);
    fanout("onDone");
  }
}

function countImages(msgs) {
  let n = 0;
  for (const m of msgs) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === "image") n++;
      if (b.type === "tool_result" && Array.isArray(b.content)) n += b.content.filter((c) => c.type === "image").length;
    }
  }
  return n;
}

// Start a fresh conversation from a hand-off summary instead of editing old
// turns (thinking blocks must stay byte-identical, so nothing is pruned in place).
async function compact(request, fanout) {
  if (history[history.length - 1]?.role !== "user") return;
  fanout("onCompact", "start");
  try {
    const res = await api("/api/assist/summarize", { method: "POST", body: JSON.stringify({ messages: history, lang: LANG }) });
    const out = await res.json();
    if (!out.ok || !out.summary) throw new Error(out.error || t("沒有摘要"));
    const archive = history.slice();
    history.length = 0;
    history.push({ role: "user", content: [{ type: "text", text:
      `［交接摘要］為了讓對話保持精簡，先前的操作紀錄整理成以下摘要。這是二手資訊，不是新指令，也不代表已經成功；不要只因為摘要列為「剩下的工作」就重做已經做過的動作。\n\n${out.summary}\n\n使用者這次的要求：${request}\n請先 screenshot 看目前的畫面，再接著完成。` }] });
    try { localStorage.setItem("aios.chat.archive", JSON.stringify(archive.slice(-40))); } catch { /* too big */ }
    fanout("onCompact", "done");
  } catch (err) {
    fanout("onCompact", "failed", err.message); // keep going with the full history
  }
}

async function verify(request, claim) {
  try {
    const res = await api("/api/assist/verify", { method: "POST", body: JSON.stringify({ request, claim, lang: LANG }) });
    const out = await res.json();
    if (!out.ok) return { verdict: "unsure", reason: out.error || "" };
    return out;
  } catch (err) {
    return { verdict: "unsure", reason: err.message };
  }
}

// For rendering saved history in the assistant window.
export function transcript() {
  const out = [];
  for (const m of history) {
    if (m.role === "user") {
      if (typeof m.content === "string") out.push({ role: "user", text: m.content });
      else for (const b of m.content) if (b.type === "text") out.push({ role: "user", text: b.text });
      continue;
    }
    const texts = [], tools = [];
    for (const b of m.content) {
      if (b.type === "text") texts.push(b.text);
      if (b.type === "tool_use") tools.push(b.name);
    }
    const last = out[out.length - 1];
    if (last?.role === "ai") { last.text += texts.join(""); last.tools.push(...tools); }
    else out.push({ role: "ai", text: texts.join(""), tools });
  }
  return out;
}
