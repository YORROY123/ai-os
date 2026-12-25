// Real-desktop smoke test. Runs on a Windows machine with an interactive desktop
// (GitHub's windows-latest runner has one). No Claude credentials needed.
//   node scripts/smoke.mjs
// It starts the server, starts the Live-mode host, takes a real screenshot,
// moves the real mouse, and types into a real Notepad window.
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { liveStart, runComputer, liveStatus, stopLiveHost } from "../live.js";

if (!process.env.CI && !process.argv.includes("--yes")) {
  console.log("This moves your real mouse, types into Notepad and replaces your clipboard.\nRun it with --yes if that is OK.");
  process.exit(2);
}

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`✔ ${name} (${Date.now() - t} ms)${note ? " — " + note : ""}`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - t });
    console.log(`✘ ${name}: ${err.message}`);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// 1. Server boots and answers.
const PORT = 3217;
const server = spawn(process.execPath, ["server.js"], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
await step("server answers /api/info", async () => {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/info`, { headers: { "x-ai-os": "1" } });
      if (r.ok) { const j = await r.json(); assert(j.model, "no model in /api/info"); return `model ${j.model}, live ${j.live}`; }
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error("server did not answer within 60 s");
});
await step("API refuses other web pages", async () => {
  const noHeader = await fetch(`http://127.0.0.1:${PORT}/api/info`);
  assert(noHeader.status === 403, `no header: HTTP ${noHeader.status}`);
  const evil = await fetch(`http://127.0.0.1:${PORT}/api/info`, { headers: { "x-ai-os": "1", origin: "https://evil.example" } });
  assert(evil.status === 403, `foreign origin: HTTP ${evil.status}`);
});
await step("server serves the desktop page", async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/`);
  assert(r.ok, `HTTP ${r.status}`);
  assert((await r.text()).includes("<html"), "not an HTML page");
});

// 2. Live-mode host on the real desktop.
let display;
await step("live host starts and arms", async () => {
  display = await liveStart(false);
  assert(liveStatus().armed, "not armed");
  return `${display.width}x${display.height} (real ${display.realWidth}x${display.realHeight})`;
});

await step("real screenshot", async () => {
  const r = await runComputer("screenshot");
  const buf = Buffer.from(r.image.data, "base64");
  assert(buf[0] === 0xff && buf[1] === 0xd8, "not a JPEG");
  assert(buf.length > 2000, `suspiciously small: ${buf.length} bytes`);
  mkdirSync("smoke-out", { recursive: true });
  writeFileSync("smoke-out/screenshot.jpg", buf);
  return `${Math.round(buf.length / 1024)} KB`;
});

await step("mouse moves where asked", async () => {
  const x = Math.round(display.width / 3), y = Math.round(display.height / 3);
  await runComputer("mouse_move", { coordinate: [x, y] });
  const pos = await runComputer("cursor_position");
  const m = /X=(\d+),Y=(\d+)/.exec(pos.text);
  assert(m, `unexpected reply: ${pos.text}`);
  assert(Math.abs(+m[1] - x) <= 2 && Math.abs(+m[2] - y) <= 2, `asked ${x},${y}, got ${m[1]},${m[2]}`);
  return `${m[1]},${m[2]}`;
});

await step("bad input is refused", async () => {
  let refused = false;
  try { await runComputer("left_click", { coordinate: [999999, 5] }); } catch { refused = true; }
  assert(refused, "an off-screen click was accepted");
});

// 3. Type into a real app and read it back through the clipboard.
const TEXT = "AI OS smoke 123";
let notepad;
await step("types into a real Notepad", async () => {
  notepad = spawn("notepad.exe", [], { detached: true, stdio: "ignore" });
  await sleep(2500);
  await runComputer("screenshot"); // look before typing, as Nova must
  const fg = execFileSync("powershell", ["-NoProfile", "-Command",
    "(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match 'notepad' } | Select-Object -First 1).MainWindowTitle"]).toString().trim();
  assert(fg, "Notepad window did not appear");
  await runComputer("left_click", { coordinate: [Math.round(display.width / 2), Math.round(display.height / 2)] });
  await sleep(300);
  await runComputer("type", { text: TEXT });
  await runComputer("key", { text: "ctrl+a" });
  await runComputer("key", { text: "ctrl+c" });
  await sleep(500);
  const clip = execFileSync("powershell", ["-NoProfile", "-Sta", "-Command", "Get-Clipboard -Raw"]).toString().trim();
  assert(clip === TEXT, `clipboard has "${clip}" instead of "${TEXT}"`);
  return `read back "${clip}"`;
});
await step("screenshot after typing", async () => {
  const r = await runComputer("screenshot");
  writeFileSync("smoke-out/after-typing.jpg", Buffer.from(r.image.data, "base64"));
});

// Clean up.
try { notepad?.kill(); } catch { /* already gone */ }
// Only on CI: never close Notepad windows that belong to a person.
if (process.env.CI) try { execFileSync("taskkill", ["/IM", "notepad.exe", "/F"], { stdio: "ignore" }); } catch { /* none */ }
stopLiveHost();
server.kill();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
