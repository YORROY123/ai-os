// AI core: keeps the conversation, streams turns from /api/chat and runs the
// OS tools Claude asks for, then sends the results back (client-side loop).
import { fs, setTheme, setWallpaper, notify, emit, WALLPAPERS } from "./system.js";
import { openApp, closeApp } from "./wm.js";

const HISTORY_KEY = "aios.chat";
const MAX_TOOL_ROUNDS = 12;
const APPS = ["assistant", "notes", "files", "terminal", "settings", "calculator"];

// history: Anthropic `messages` array, kept verbatim (incl. thinking blocks)
export let history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
let busy = false;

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
  open_app: ["app", "file_path"], close_app: ["app"], list_files: ["dir"], read_file: ["path"],
  write_file: ["path", "content"], delete_file: ["path"], set_wallpaper: ["wallpaper"],
  set_theme: ["mode"], notify: ["title", "body"],
};

export const TOOL_LABELS = {
  open_app: "開啟程式", close_app: "關閉程式", list_files: "列出檔案", read_file: "讀取檔案",
  write_file: "寫入檔案", delete_file: "刪除檔案", set_wallpaper: "更換桌布", set_theme: "切換主題", notify: "發送通知",
};

function runTool(block) {
  const impl = TOOL_IMPL[block.name];
  const input = block.input;
  const fail = (msg) => ({ type: "tool_result", tool_use_id: block.id, is_error: true, content: msg });
  if (!impl) return fail(`未知的工具：${block.name}`);
  if (!input || typeof input !== "object") return fail("INVALID_JSON: 工具參數無法解析，請重新呼叫。");
  const missing = (REQUIRED[block.name] || []).filter((k) => !str(input[k]));
  if (missing.length) return fail(`INVALID_JSON: 缺少或錯誤的參數：${missing.join(", ")}，請重新呼叫。`);
  try {
    return { type: "tool_result", tool_use_id: block.id, content: String(impl(input)) };
  } catch (err) {
    return fail(err.message);
  }
}

// ---- Streaming one turn ----
async function streamTurn(messages, handlers, signal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
    signal,
  });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    throw new Error(`伺服器回應 ${res.status}：${t}`);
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
      else if (event === "tool_start") handlers.onToolStart?.(payload.name);
      else if (event === "error") throw new Error(payload.message);
      else if (event === "done") final = payload;
    }
  }
  if (!final) throw new Error("連線中斷，沒有收到完整回應");
  return final;
}

/**
 * Send a user message and run the agent loop until Claude stops calling tools.
 * handlers: onUser(text), onTurnStart(), onText(delta), onThinking(), onToolStart(name),
 *           onToolResult(name, result), onTurnEnd(), onError(msg), onDone()
 */
export async function ask(text, handlers = {}) {
  if (busy) throw new Error("Nova 正在忙，請稍候");
  busy = true;
  emit("chat:busy", true);
  const snapshot = history.length;
  history.push({ role: "user", content: text });
  emit("chat:user", text);
  handlers.onUser?.(text);
  const fanout = (name, ...a) => { handlers[name]?.(...a); emit(`chat:${name}`, a); };

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      fanout("onTurnStart");
      const final = await streamTurn(history, {
        onText: (t) => fanout("onText", t),
        onThinking: () => fanout("onThinking"),
        onToolStart: (n) => fanout("onToolStart", n),
      });
      history.push({ role: "assistant", content: final.content });
      fanout("onTurnEnd");

      if (final.stop_reason === "refusal") {
        fanout("onError", "這個請求被安全機制拒絕了，換個說法試試。");
        break;
      }
      if (final.stop_reason === "max_tokens") {
        fanout("onError", "回應太長被截斷了。");
        break;
      }
      if (final.stop_reason !== "tool_use") break;

      const results = final.content.filter((b) => b.type === "tool_use").map((b) => {
        const r = runTool(b);
        fanout("onToolResult", b.name, r);
        return r;
      });
      history.push({ role: "user", content: results });
    }
    save();
  } catch (err) {
    // Roll back the incomplete exchange so the history stays valid.
    history.length = snapshot;
    save();
    fanout("onError", err.message);
  } finally {
    busy = false;
    emit("chat:busy", false);
    fanout("onDone");
  }
}

// For rendering saved history in the assistant window.
export function transcript() {
  const out = [];
  for (const m of history) {
    if (m.role === "user") {
      if (typeof m.content === "string") out.push({ role: "user", text: m.content });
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
