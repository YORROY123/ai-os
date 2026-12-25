// Live mode: drives live-host.cs (screen, mouse, keyboard) for Claude's
// computer toolset (computer_toolset_20260801), and relays hand-back events
// (Esc twice / user moved the mouse) to the browser.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile, rename, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";

const here = path.dirname(fileURLToPath(import.meta.url));
export const liveEvents = new EventEmitter();

// Windows Sandbox: a clean, disposable Windows that Nova drives instead of
// the user's own desktop. It talks to us only through a shared folder.
const SANDBOX_EXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsSandbox.exe");
export const sandboxAvailable = () => process.platform === "win32" && existsSync(SANDBOX_EXE);
const SANDBOX_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "ai-os", "sandbox");

let host = null;         // { sandbox, send(line), stop() }
let ready = null;        // Promise<display>
let display = null;
let seq = 0;
const pending = new Map();
let armed = false;

const b64 = (s) => Buffer.from(String(s ?? ""), "utf8").toString("base64");
const unb64 = (s) => Buffer.from(s || "", "base64").toString("utf8");

function hostGone(message) {
  const err = new Error(message);
  for (const p of pending.values()) p.reject(err);
  pending.clear();
  host = null; ready = null; display = null; armed = false;
  liveEvents.emit("event", { type: "stopped" });
  return err;
}

const ADD_TYPE = "Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition ([IO.File]::ReadAllText($env:AIOS_LIVE_SRC, [Text.Encoding]::UTF8));";

// The user's own desktop: a PowerShell child, stdin/stdout.
function startLocal(resolve, reject) {
  const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `${ADD_TYPE} [NovaLive.Host]::Run()`], {
    env: { ...process.env, AIOS_LIVE_SRC: path.join(here, "live-host.cs") },
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const me = { sandbox: false, send: (line) => proc.stdin.write(line + "\n"), stop: () => proc.kill() };
  host = me;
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
  proc.on("exit", (code) => host === me && reject(hostGone(`即時模式程序結束（${code}）${errText ? "：" + errText.slice(0, 500) : ""}`)));
}

// Windows Sandbox: read-only code folder + a read-write io folder, nothing else.
async function startSandbox(resolve, reject) {
  // AIOS_SANDBOX_SELFTEST=1 runs the same shared-folder host on this desktop
  // (for testing the transport on machines without Windows Sandbox).
  const selftest = process.env.AIOS_SANDBOX_SELFTEST === "1";
  if (!selftest && !sandboxAvailable()) {
    throw new Error("這台電腦還沒開啟「Windows 沙箱」。請用系統管理員身分開 PowerShell 執行：Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All，重新開機後再試（需要 Windows 專業版或企業版）。");
  }
  const code = path.join(SANDBOX_DIR, "code"), io = path.join(SANDBOX_DIR, "io");
  await rm(io, { recursive: true, force: true });
  await mkdir(path.join(io, "in"), { recursive: true });
  await mkdir(path.join(io, "out"), { recursive: true });
  await mkdir(code, { recursive: true });
  await copyFile(path.join(here, "live-host.cs"), path.join(code, "live-host.cs"));
  await writeFile(path.join(code, "boot.ps1"),
    `$env:AIOS_LIVE_SRC = 'C:\\aios\\live-host.cs'\r\n${ADD_TYPE}\r\n[NovaLive.Host]::RunFiles('C:\\aios-io')\r\n`, "utf8");
  const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const wsb = `<Configuration>
  <VGpu>Enable</VGpu>
  <Networking>Enable</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <PrinterRedirection>Disable</PrinterRedirection>
  <AudioInput>Disable</AudioInput>
  <VideoInput>Disable</VideoInput>
  <MemoryInMB>4096</MemoryInMB>
  <MappedFolders>
    <MappedFolder><HostFolder>${xml(code)}</HostFolder><SandboxFolder>C:\\aios</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>${xml(io)}</HostFolder><SandboxFolder>C:\\aios-io</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\\aios\\boot.ps1</Command></LogonCommand>
</Configuration>`;
  const wsbPath = path.join(SANDBOX_DIR, "nova.wsb");
  await writeFile(wsbPath, wsb, "utf8");
  if (selftest) {
    spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `${ADD_TYPE} [NovaLive.Host]::RunFiles($env:AIOS_IO)`], {
      env: { ...process.env, AIOS_LIVE_SRC: path.join(code, "live-host.cs"), AIOS_IO: io }, windowsHide: true, stdio: "ignore",
    });
  } else {
    spawn(SANDBOX_EXE, [wsbPath], { detached: true, stdio: "ignore" }).unref();
  }

  let inSeq = 0;
  let outSeen = new Set(), beatOk = Date.now(), stopped = false, booted = false;
  const startedAt = Date.now();
  const me = {
    sandbox: true,
    send: async (line) => {
      const name = path.join(io, "in", `${String(++inSeq).padStart(12, "0")}.cmd`);
      await writeFile(name + ".tmp", line, "utf8");
      await rename(name + ".tmp", name);
    },
    stop: () => { stopped = true; me.send("exit").catch(() => {}); },
  };
  host = me;
  const poll = async () => {
    if (stopped || host !== me) return;
    try {
      const files = (await readdir(path.join(io, "out"))).filter((f) => f.endsWith(".txt")).sort();
      for (const f of files) {
        if (outSeen.has(f)) continue;
        outSeen.add(f);
        const full = path.join(io, "out", f);
        onLine((await readFile(full, "utf8")).trim(), (d) => { booted = true; resolve(d); });
        await rm(full, { force: true });
      }
      const hb = await stat(path.join(io, "heartbeat")).catch(() => null);
      if (hb) beatOk = hb.mtimeMs;
    } catch { /* folder busy */ }
    if (!booted && Date.now() - startedAt > 240_000) return reject(hostGone("沙箱啟動逾時（4 分鐘）。"));
    if (booted && Date.now() - beatOk > 8000) return reject(hostGone("沙箱已關閉。"));
    setTimeout(poll, 25);
  };
  poll();
}

function start(sandbox = false) {
  if (ready && host && host.sandbox !== sandbox) {
    host.stop();
    if (!host.sandbox) { /* local child exits on kill */ }
    hostGone("切換模式");
  }
  if (ready) return ready;
  if (process.platform !== "win32") return Promise.reject(new Error("即時模式目前只支援 Windows"));
  ready = new Promise((resolve, reject) => {
    if (sandbox) startSandbox(resolve, reject).catch((err) => { ready = null; host = null; reject(err); });
    else startLocal(resolve, reject);
  });
  ready.catch(() => {});
  return ready;
}

function onLine(line, resolveReady) {
  const a = line.split("\t");
  if (a[0] === "ready") {
    display = { width: +a[1], height: +a[2], realWidth: +a[3], realHeight: +a[4], sandbox: !!host?.sandbox };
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
  if (!ready) throw new Error("即時模式沒有在執行");
  await ready;
  const id = String(++seq);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    Promise.resolve(host.send([id, ...args].join("\t"))).catch(reject);
  });
}

export async function liveStart(sandbox = false) {
  const d = await start(!!sandbox);
  await call("arm");
  armed = true;
  return d;
}
export async function liveStop() {
  if (!host) return;
  armed = false;
  await call("disarm");
}
export const liveStatus = () => ({ running: !!host && !!display, armed, display, sandbox: !!host?.sandbox });
export async function liveForeground() { return host ? call("foreground") : ""; }
export async function liveLabel(text) { if (host && display) await call("label", b64(String(text).slice(0, 80))); }
export async function liveHint(text) { if (host && display) await call("hint", b64(String(text).slice(0, 80))); }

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

export function stopLiveHost() { try { host?.stop(); } catch { /* gone */ } }
