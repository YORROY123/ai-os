// AI OS — server
// Serves the web desktop from ./public and proxies chat turns to Claude.
// The server is stateless: the browser keeps the conversation and runs the
// OS tools (open apps, files, theme...) itself, then sends tool results back.

import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, "public");
const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.AI_OS_MODEL || "claude-opus-5-5";
const EFFORT = process.env.AI_OS_EFFORT || "medium";

// Credentials come from ANTHROPIC_API_KEY or an `ant auth login` profile.
const client = new Anthropic();

const SYSTEM_PROMPT = `你是 AI OS 的系統核心助理「Nova」，運行在一個網頁桌面作業系統裡。
使用者可以用自然語言請你操作這台電腦。你可以透過工具：
- 開啟 / 關閉應用程式（assistant 助理、notes 記事本、files 檔案總管、terminal 終端機、settings 設定、calculator 計算機）
- 在虛擬檔案系統中列出、讀取、建立、修改、刪除檔案（路徑一律以 / 開頭，例如 /文件/待辦.txt）
- 更換桌布、切換深色 / 淺色主題
- 發送系統通知

原則：
- 預設使用繁體中文回答，除非使用者用其他語言。
- 回答簡潔、友善；操作完成後用一句話說明做了什麼。
- 需要知道檔案內容或有哪些檔案時，先用工具查詢，不要猜。
- 刪除檔案前，若使用者沒有明確要求刪除，先詢問確認。`;

const APPS = ["assistant", "notes", "files", "terminal", "settings", "calculator"];
const WALLPAPERS = ["aurora", "sunset", "ocean", "forest", "midnight", "candy"];

function tool(name, description, properties, required = Object.keys(properties)) {
  return {
    name,
    description,
    strict: true,
    eager_input_streaming: true,
    input_schema: { type: "object", properties, required, additionalProperties: false },
  };
}

const TOOLS = [
  tool("open_app", "開啟一個應用程式視窗。若是記事本，可帶入要開啟的檔案路徑（不需要時給空字串）。", {
    app: { type: "string", enum: APPS },
    file_path: { type: "string", description: "記事本要開啟的檔案路徑，沒有則為空字串" },
  }),
  tool("close_app", "關閉一個已開啟的應用程式視窗。", {
    app: { type: "string", enum: APPS },
  }),
  tool("list_files", "列出虛擬檔案系統中某個資料夾底下的所有檔案（含子資料夾）。", {
    dir: { type: "string", description: "資料夾路徑，例如 / 或 /文件" },
  }),
  tool("read_file", "讀取一個檔案的完整內容。", {
    path: { type: "string" },
  }),
  tool("write_file", "建立或覆寫一個檔案。", {
    path: { type: "string" },
    content: { type: "string" },
  }),
  tool("delete_file", "刪除一個檔案。", {
    path: { type: "string" },
  }),
  tool("set_wallpaper", "更換桌面桌布。", {
    wallpaper: { type: "string", enum: WALLPAPERS },
  }),
  tool("set_theme", "切換系統主題。", {
    mode: { type: "string", enum: ["dark", "light"] },
  }),
  tool("notify", "在右上角顯示一則系統通知。", {
    title: { type: "string" },
    body: { type: "string" },
  }),
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

async function readJson(req, limit = 8 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) {
    return "尚未設定 Claude 憑證：請執行 `ant auth login`，或設定 ANTHROPIC_API_KEY 後重新啟動伺服器。";
  }
  if (err instanceof Anthropic.RateLimitError) return "請求太頻繁，請稍後再試。";
  if (err instanceof Anthropic.BadRequestError) return `請求格式錯誤：${err.message}`;
  if (err instanceof Anthropic.APIError) return `Claude API 錯誤（${err.status ?? "?"}）：${err.message}`;
  if (err?.message?.includes("credentials") || err?.message?.includes("API key")) {
    return "找不到 Claude 憑證：請執行 `ant auth login`，或設定 ANTHROPIC_API_KEY。";
  }
  return `伺服器錯誤：${err?.message ?? err}`;
}

async function handleChat(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: err.message }));
    return;
  }
  const messages = Array.isArray(body?.messages) ? body.messages : null;
  if (!messages || messages.length === 0) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "messages is required" }));
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  let stream;
  res.on("close", () => {
    if (!res.writableEnded) stream?.abort();
  });

  try {
    stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: EFFORT },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools: TOOLS,
      messages,
    });

    for await (const event of stream) {
      if (event.type === "content_block_start") {
        const block = event.content_block;
        if (block.type === "thinking") send("thinking", {});
        if (block.type === "tool_use") send("tool_start", { name: block.name });
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        send("text", { text: event.delta.text });
      }
    }

    const final = await stream.finalMessage();
    send("done", {
      content: final.content,
      stop_reason: final.stop_reason,
      stop_details: final.stop_details ?? null,
    });
  } catch (err) {
    if (!res.writableEnded && !res.destroyed) {
      console.error("[chat]", err);
      send("error", { message: describeError(err) });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/api/chat") return handleChat(req, res);
  if (req.method === "GET" && req.url === "/api/info") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ model: MODEL, effort: EFFORT }));
    return;
  }
  if (req.method === "GET") return serveStatic(req, res);
  res.writeHead(405).end("Method not allowed");
});

server.listen(PORT, () => {
  console.log(`AI OS 已啟動：http://localhost:${PORT}  (model: ${MODEL})`);
});
