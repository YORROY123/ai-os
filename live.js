// Live mode: drives live-host.cs (screen, mouse, keyboard) for Claude's
// computer toolset (computer_toolset_20260801), and relays hand-back events
// (Esc twice / user moved the mouse) to the browser.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";

const here = path.dirname(fileURLToPath(import.meta.url));
export const liveEvents = new EventEmitter();

let proc = null;
let ready = null;        // Promise<{width,height,realWidth,realHeight}>
let display = null;
let seq = 0;
const pending = new Map();
let armed = false;

const b64 = (s) => Buffer.from(String(s ?? ""), "utf8").toString("base64");
const unb64 = (s) => Buffer.from(s || "", "base64").toString("utf8");

function start() {
  if (ready) return ready;
  if (process.platform !== "win32") return (ready = Promise.reject(new Error("即時模式目前只支援 Windows")));
  ready = new Promise((resolve, reject) => {
    const script = "Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition ([IO.File]::ReadAllText($env:AIOS_LIVE_SRC, [Text.Encoding]::UTF8)); [NovaLive.Host]::Run()";
    proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      env: { ...process.env, AIOS_LIVE_SRC: path.join(here, "live-host.cs") },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "", errText = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
        onLine(line, resolve);
      }
    });
    proc.stderr.on("data", (d) => { errText += d; });
    proc.on("exit", (code) => {
      const err = new Error(`即時模式程序結束（${code}）${errText ? "：" + errText.slice(0, 500) : ""}`);
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      proc = null; ready = null; display = null; armed = false;
      reject(err);
      liveEvents.emit("event", { type: "stopped" });
    });
  });
  return ready;
}

function onLine(line, resolveReady) {
  const a = line.split("\t");
  if (a[0] === "ready") {
    display = { width: +a[1], height: +a[2], realWidth: +a[3], realHeight: +a[4] };
    resolveReady(display);
    return;
  }
  if (a[0] === "ev") {
    armed = false;
    liveEvents.emit("event", { type: a[1], detail: a[2] || "" });
    return;
  }
  const p = pending.get(a[0]);
  if (!p) return;
  pending.delete(a[0]);
  if (a[1] === "ok") p.resolve(unb64(a[2]));
  else p.reject(new Error(unb64(a[2])));
}

async function call(...args) {
  await start();
  const id = String(++seq);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.stdin.write([id, ...args].join("\t") + "\n");
  });
}

export async function liveStart() {
  const d = await start();
  await call("arm");
  armed = true;
  return d;
}
export async function liveStop() {
  if (!proc) return;
  armed = false;
  await call("disarm");
}
export const liveStatus = () => ({ running: !!proc, armed, display });
export async function liveLabel(text) { if (proc) await call("label", b64(String(text).slice(0, 80))); }

// ---- computer toolset members ----
const num = (v) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("座標必須是數字");
  return String(Math.round(v));
};
const coord = (c, required) => {
  if (c == null && !required) return ["", ""];
  if (!Array.isArray(c) || c.length !== 2) throw new Error("coordinate 必須是 [x, y]");
  return [num(c[0]), num(c[1])];
};

export async function runComputer(name, input = {}) {
  if (!armed) throw new Error("使用者已經收回控制權，即時模式已停止。");
  const img = (data) => ({ image: { media_type: "image/jpeg", data } });
  switch (name) {
    case "screenshot": return img(await call("screenshot"));
    case "zoom": {
      const r = input.region;
      if (!Array.isArray(r) || r.length !== 4) throw new Error("region 必須是 [x0, y0, x1, y1]");
      return img(await call("zoom", ...r.map(num)));
    }
    case "left_click": case "right_click": case "middle_click": case "double_click": case "triple_click": {
      const button = name === "right_click" ? "right" : name === "middle_click" ? "middle" : "left";
      const count = name === "double_click" ? 2 : name === "triple_click" ? 3 : 1;
      return { text: await call("click", button, count, ...coord(input.coordinate), b64(input.text || "")) };
    }
    case "left_click_drag":
      return { text: await call("drag", ...coord(input.start_coordinate, true), ...coord(input.coordinate, true), b64(input.text || "")) };
    case "mouse_move": return { text: await call("move", ...coord(input.coordinate, true)) };
    case "left_mouse_down": return { text: await call("down") };
    case "left_mouse_up": return { text: await call("up") };
    case "cursor_position": return { text: await call("cursor") };
    case "scroll": {
      const dir = input.scroll_direction;
      if (!["up", "down", "left", "right"].includes(dir)) throw new Error("scroll_direction 必須是 up/down/left/right");
      const amount = Math.max(1, Math.min(50, Math.round(Number(input.scroll_amount) || 3)));
      return { text: await call("scroll", dir, amount, ...coord(input.coordinate), b64(input.text || "")) };
    }
    case "type":
      if (typeof input.text !== "string") throw new Error("text 必須是字串");
      return { text: await call("type", b64(input.text)) };
    case "key": {
      if (typeof input.text !== "string" || !input.text) throw new Error("text 必須是按鍵名稱");
      const repeat = Math.max(1, Math.min(100, Math.round(Number(input.repeat) || 1)));
      return { text: await call("key", b64(input.text), repeat) };
    }
    case "hold_key": {
      const d = Math.max(0, Math.min(30, Number(input.duration) || 0.5));
      return { text: await call("hold", b64(input.text || ""), String(d)) };
    }
    case "wait": {
      const d = Math.max(0, Math.min(30, Number(input.duration) || 1));
      await new Promise((r) => setTimeout(r, d * 1000));
      return { text: "OK" };
    }
    default: throw new Error(`不支援的動作：${name}`);
  }
}

export function stopLiveHost() { try { proc?.kill(); } catch { /* gone */ } }
