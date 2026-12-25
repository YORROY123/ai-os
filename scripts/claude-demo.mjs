// Real Claude, real desktop: Claude sees the screen and uses the mouse and keyboard
// to open Notepad and type a sentence. Meant for a throwaway machine such as
// GitHub's Windows runner. Needs Claude credentials (ANTHROPIC_API_KEY on CI).
//   node scripts/claude-demo.mjs --yes
import Anthropic from "@anthropic-ai/sdk";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { liveStart, runComputer, stopLiveHost } from "../live.js";

if (!process.env.CI && !process.argv.includes("--yes")) {
  console.log("Claude will take over your real mouse and keyboard. Run with --yes on a machine where that is OK.");
  process.exit(2);
}

const SENTENCE = "Hello from Claude, running AI OS on Windows!";
const TASK = `Open Notepad (for example with the Start menu or Win+R) and type exactly this sentence: ${SENTENCE}\nDo not save the file. When the sentence is visible in Notepad, reply "done".`;
const MAX_TURNS = 30;
const OUT = "smoke-out/claude";
mkdirSync(OUT, { recursive: true });

const client = new Anthropic();
const display = await liveStart(false);
console.log(`desktop ${display.width}x${display.height}`);

let frame = 0;
const saveFrame = (b64) => writeFileSync(`${OUT}/${String(++frame).padStart(3, "0")}.jpg`, Buffer.from(b64, "base64"));

async function runTool(block, failedEarlier) {
  const base = { type: "tool_result", tool_use_id: block.id, toolset_name: "computer" };
  if (failedEarlier) return { ...base, is_error: true, content: "Not executed: an earlier computer action in this turn failed." };
  try {
    const out = await runComputer(block.name, block.input || {});
    if (out.image) {
      saveFrame(out.image.data);
      return { ...base, content: [{ type: "image", source: { type: "base64", media_type: out.image.media_type, data: out.image.data } }] };
    }
    return { ...base, content: [{ type: "text", text: out.text || "OK" }] };
  } catch (err) {
    return { ...base, is_error: true, content: err.message };
  }
}

const messages = [{ role: "user", content: TASK }];
let finalText = "", usage = { input: 0, output: 0 };
for (let turn = 1; turn <= MAX_TURNS; turn++) {
  const stream = client.beta.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system: "You control a Windows computer through the computer tools. Take a screenshot before acting and after important steps. Keep replies short.",
    tools: [{ type: "computer_toolset_20260801" }],
    messages,
  });
  const msg = await stream.finalMessage();
  usage.input += msg.usage.input_tokens + (msg.usage.cache_read_input_tokens || 0);
  usage.output += msg.usage.output_tokens;
  messages.push({ role: "assistant", content: msg.content });

  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
  const calls = msg.content.filter((b) => b.type === "tool_use");
  console.log(`turn ${turn}: ${calls.map((c) => c.name + (c.input?.text ? `(${JSON.stringify(c.input.text)})` : "")).join(", ") || "-"}${text ? `  “${text.slice(0, 120)}”` : ""}`);

  if (msg.stop_reason === "refusal") throw new Error("Claude declined the request");
  if (msg.stop_reason !== "tool_use") { finalText = text; break; }
  const results = [];
  let failed = false;
  for (const c of calls) {
    const r = await runTool(c, failed);
    if (r.is_error) failed = true;
    results.push(r);
  }
  messages.push({ role: "user", content: results });
}

// Check the result ourselves: copy Notepad's text and compare.
await sleep(500);
const last = await runComputer("screenshot");
saveFrame(last.image.data);
await runComputer("key", { text: "ctrl+a" });
await runComputer("key", { text: "ctrl+c" });
await sleep(500);
const clip = execFileSync("powershell", ["-NoProfile", "-Sta", "-Command", "Get-Clipboard -Raw"]).toString().trim();
stopLiveHost();

console.log(`\nClaude said: ${finalText || "(nothing)"}`);
console.log(`Notepad contains: ${JSON.stringify(clip)}`);
console.log(`tokens: ~${usage.input} in, ~${usage.output} out, ${frame} screenshots`);
const ok = clip.includes(SENTENCE);
console.log(ok ? "PASS: Claude did the task on a real desktop" : "FAIL: the sentence is not in Notepad");
process.exit(ok ? 0 : 1);
