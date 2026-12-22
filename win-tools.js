// Real-computer tools: run on the machine where the server runs.
// Every file operation is confined to the allowed roots (the user's own
// folders by default). Deletions go to the Recycle Bin only.

import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import fsp from "node:fs/promises";

const run = promisify(execFile);
const IS_WIN = process.platform === "win32";
const HOME = os.homedir();

// ---------- Known folders & allowed roots ----------
const FOLDER_ALIASES = {
  desktop: "Desktop", 桌面: "Desktop",
  documents: "Documents", 文件: "Documents", 我的文件: "Documents",
  downloads: "Downloads", 下載: "Downloads",
  pictures: "Pictures", 圖片: "Pictures", 相片: "Pictures",
  music: "Music", 音樂: "Music",
  videos: "Videos", 影片: "Videos", 視訊: "Videos",
};

export const knownFolders = {
  Desktop: path.join(HOME, "Desktop"),
  Documents: path.join(HOME, "Documents"),
  Downloads: path.join(HOME, "Downloads"),
  Pictures: path.join(HOME, "Pictures"),
  Music: path.join(HOME, "Music"),
  Videos: path.join(HOME, "Videos"),
};

let roots = [];

// ---------- Time machine: journal of reversible actions ----------
// Each tool call that changes the disk becomes one batch of steps.
const JOURNAL_FILE = path.join(HOME, ".ai-os-journal.json");
let journal = [];
let currentBatch = null;
async function loadJournal() {
  try { journal = JSON.parse(await fsp.readFile(JOURNAL_FILE, "utf8")); } catch { journal = []; }
}
async function saveJournal() {
  journal = journal.slice(-200);
  await fsp.writeFile(JOURNAL_FILE, JSON.stringify(journal, null, 1)).catch(() => {});
}
function record(step) { currentBatch?.steps.push(step); }
export function journalEntries() {
  return journal.map(({ id, at, tool, summary, undone, steps }) => ({ id, at, tool, summary, undone, count: steps.length }));
}

async function powershell(script, env = {}) {
  const { stdout } = await run("powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " + script],
    { env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 30_000 });
  return stdout.trim();
}

export async function initWinTools() {
  if (IS_WIN) {
    // Desktop/Documents/... may be redirected (e.g. to OneDrive).
    try {
      const out = await powershell(
        "$f=[Environment];" +
        "@{Desktop=$f::GetFolderPath('Desktop');Documents=$f::GetFolderPath('MyDocuments');" +
        "Pictures=$f::GetFolderPath('MyPictures');Music=$f::GetFolderPath('MyMusic');" +
        "Videos=$f::GetFolderPath('MyVideos')} | ConvertTo-Json -Compress");
      for (const [k, v] of Object.entries(JSON.parse(out))) if (v) knownFolders[k] = v;
    } catch { /* keep defaults */ }
  }
  const extra = (process.env.AI_OS_ROOTS || "").split(";").map((s) => s.trim()).filter(Boolean);
  const candidates = [...Object.values(knownFolders), ...extra];
  roots = [];
  for (const c of candidates) {
    try { roots.push(await fsp.realpath(path.resolve(c))); } catch { /* folder missing */ }
  }
  roots = [...new Set(roots)];
  await loadJournal();
  return { roots, knownFolders };
}

export const allowedRoots = () => roots;

const norm = (p) => (IS_WIN ? p.toLowerCase() : p);
function insideRoots(p) {
  return roots.some((r) => {
    const rel = path.relative(norm(r), norm(p));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
}

/** Resolve a user/model supplied path ("下載/報告.pdf", "Desktop", "~/Music", "C:\\...") */
function expand(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("路徑不可為空");
  let p = input.trim().replace(/^["']|["']$/g, "");
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = path.join(HOME, p.slice(1));
  const first = p.split(/[\\/]/)[0];
  const alias = FOLDER_ALIASES[first.toLowerCase()] || FOLDER_ALIASES[first];
  if (alias && !path.isAbsolute(p)) p = path.join(knownFolders[alias], p.slice(first.length));
  if (!path.isAbsolute(p)) p = path.join(HOME, p);
  return path.resolve(p);
}

/** For a path that must exist. Follows links, then checks the roots. */
async function resolveExisting(input) {
  const abs = expand(input);
  let real;
  try { real = await fsp.realpath(abs); } catch { throw new Error(`找不到：${abs}`); }
  if (!insideRoots(real)) throw new Error(`沒有權限存取這個位置：${real}（只允許：${roots.join("、")}）`);
  return real;
}

/** For a path that may not exist yet: its nearest existing parent must be inside the roots. */
async function resolveNew(input) {
  const abs = expand(input);
  let parent = path.dirname(abs);
  const tail = [path.basename(abs)];
  for (;;) {
    try { parent = await fsp.realpath(parent); break; } catch {
      const up = path.dirname(parent);
      if (up === parent) throw new Error(`無效的路徑：${abs}`);
      tail.unshift(path.basename(parent));
      parent = up;
    }
  }
  const full = path.join(parent, ...tail);
  if (!insideRoots(full)) throw new Error(`沒有權限寫入這個位置：${full}`);
  if (tail.some((t) => /[<>:"|?*]/.test(t))) throw new Error(`檔名含有不允許的字元：${full}`);
  return full;
}

const exists = (p) => fsp.access(p).then(() => true, () => false);

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"]; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}
const fmtDate = (d) => d.toISOString().slice(0, 16).replace("T", " ");

// ---------- Tools ----------
const SKIP_DIRS = new Set(["node_modules", ".git", "AppData", "$RECYCLE.BIN", "System Volume Information"]);
const BLOCKED_OPEN = new Set([".exe", ".bat", ".cmd", ".ps1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh",
  ".msi", ".msp", ".scr", ".com", ".reg", ".hta", ".cpl", ".jar", ".lnk", ".pif", ".appref-ms"]);

async function listDir({ path: p }) {
  const dir = await resolveExisting(p);
  const st = await fsp.stat(dir);
  if (!st.isDirectory()) throw new Error(`這不是資料夾：${dir}`);
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const rows = [];
  for (const e of entries.slice(0, 500)) {
    try {
      const s = await fsp.stat(path.join(dir, e.name));
      rows.push({ name: e.name, dir: s.isDirectory(), size: s.size, mtime: s.mtime });
    } catch { /* unreadable */ }
  }
  rows.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
  const lines = rows.map((r) => r.dir ? `📁 ${r.name}\\` : `📄 ${r.name}  (${fmtSize(r.size)}, ${fmtDate(r.mtime)})`);
  const more = entries.length > 500 ? `\n…還有 ${entries.length - 500} 項未列出` : "";
  return { text: `${dir}\n共 ${entries.length} 項\n${lines.join("\n")}${more}`, data: { dir, entries: rows } };
}

async function folderSummary({ path: p }) {
  const dir = await resolveExisting(p);
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const byExt = {}; const files = []; let folders = 0;
  for (const e of entries) {
    if (e.isDirectory()) { folders++; continue; }
    try {
      const s = await fsp.stat(path.join(dir, e.name));
      const ext = path.extname(e.name).toLowerCase() || "(無副檔名)";
      byExt[ext] ??= { count: 0, size: 0 };
      byExt[ext].count++; byExt[ext].size += s.size;
      files.push({ name: e.name, size: s.size, mtime: s.mtime });
    } catch { /* skip */ }
  }
  const total = files.reduce((a, f) => a + f.size, 0);
  const extLines = Object.entries(byExt).sort((a, b) => b[1].count - a[1].count)
    .map(([ext, v]) => `  ${ext}: ${v.count} 個, ${fmtSize(v.size)}`);
  const largest = [...files].sort((a, b) => b.size - a.size).slice(0, 10)
    .map((f) => `  ${f.name} (${fmtSize(f.size)})`);
  const oldest = [...files].sort((a, b) => a.mtime - b.mtime).slice(0, 5)
    .map((f) => `  ${f.name} (${fmtDate(f.mtime)})`);
  return {
    text: [`${dir}`, `檔案 ${files.length} 個（${fmtSize(total)}），子資料夾 ${folders} 個`,
      "依類型：", ...extLines, "最大的檔案：", ...largest, "最舊的檔案：", ...oldest].join("\n"),
  };
}

async function searchFiles({ root, query }) {
  const start = await resolveExisting(root);
  const q = query.trim().toLowerCase();
  if (!q) throw new Error("搜尋關鍵字不可為空");
  const exts = q.split(/[\s,]+/).filter((t) => /^\*?\.\w+$/.test(t)).map((t) => t.replace(/^\*/, ""));
  const match = exts.length ? (n) => exts.includes(path.extname(n).toLowerCase()) : (n) => n.toLowerCase().includes(q);
  const results = []; let scanned = 0;
  async function walk(dir, depth) {
    if (depth > 6 || results.length >= 200 || scanned > 20000) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      scanned++;
      const full = path.join(dir, e.name);
      if (match(e.name)) results.push(full + (e.isDirectory() ? "\\" : ""));
      if (results.length >= 200) return;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) await walk(full, depth + 1);
    }
  }
  await walk(start, 0);
  return { text: results.length ? `找到 ${results.length} 個${results.length >= 200 ? "（已達上限）" : ""}：\n${results.join("\n")}` : "沒有找到符合的檔案" };
}

async function createFolder({ path: p }) {
  const dir = await resolveNew(p);
  if (await exists(dir)) return { text: `資料夾已存在：${dir}` };
  // Remember the top-most folder we create so undo removes exactly that.
  let top = dir;
  while (!(await exists(path.dirname(top)))) top = path.dirname(top);
  await fsp.mkdir(dir, { recursive: true });
  record({ type: "mkdir", path: top });
  return { text: `已建立資料夾：${dir}` };
}

async function moveOne(from, to) {
  const src = await resolveExisting(from);
  if (roots.some((r) => norm(r) === norm(src))) throw new Error(`不能搬移系統資料夾本身：${src}`);
  let dest = await resolveNew(to);
  // Moving into an existing folder keeps the original name.
  if (await exists(dest) && (await fsp.stat(dest)).isDirectory() && !(await fsp.stat(src)).isDirectory()) {
    dest = await resolveNew(path.join(dest, path.basename(src)));
  }
  if (await exists(dest)) throw new Error(`目的地已有同名項目，不會覆蓋：${dest}`);
  if (norm(dest).startsWith(norm(src) + path.sep)) throw new Error("不能把資料夾搬到它自己裡面");
  let createdTop = null;
  if (!(await exists(path.dirname(dest)))) {
    createdTop = path.dirname(dest);
    while (!(await exists(path.dirname(createdTop)))) createdTop = path.dirname(createdTop);
  }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  if (createdTop) record({ type: "mkdir", path: createdTop });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    await fsp.cp(src, dest, { recursive: true, errorOnExist: true, force: false });
    await fsp.rm(src, { recursive: true });
  }
  record({ type: "move", from: src, to: dest });
  return `${src} → ${dest}`;
}

async function moveMany({ moves }) {
  if (!Array.isArray(moves) || !moves.length) throw new Error("moves 不可為空");
  if (moves.length > 500) throw new Error("一次最多搬移 500 項");
  const done = [], failed = [];
  for (const m of moves) {
    try { done.push(await moveOne(m.from, m.to)); } catch (err) { failed.push(`${m.from}：${err.message}`); }
  }
  return {
    text: [`完成 ${done.length} 項，失敗 ${failed.length} 項`, ...done.map((d) => `✓ ${d}`), ...failed.map((f) => `✗ ${f}`)].join("\n"),
    error: done.length === 0 && failed.length > 0,
  };
}

async function recycle({ path: p }) {
  const target = await resolveExisting(p);
  if (roots.some((r) => norm(r) === norm(target))) throw new Error(`不能刪除系統資料夾本身：${target}`);
  if (!IS_WIN) throw new Error("資源回收筒只支援 Windows");
  const isDir = (await fsp.stat(target)).isDirectory();
  await powershell(
    "Add-Type -AssemblyName Microsoft.VisualBasic;" +
    `[Microsoft.VisualBasic.FileIO.FileSystem]::${isDir ? "DeleteDirectory" : "DeleteFile"}(` +
    "$env:AIOS_TARGET,'OnlyErrorDialogs','SendToRecycleBin')",
    { AIOS_TARGET: target });
  return { text: `已移到資源回收筒：${target}（可以從資源回收筒還原）` };
}

function detached(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {});
  child.unref();
}

async function openPath({ target }) {
  if (!IS_WIN) throw new Error("只支援 Windows");
  if (/^https?:\/\//i.test(target)) {
    detached("explorer.exe", [target]);
    return { text: `已用預設瀏覽器開啟：${target}` };
  }
  const p = await resolveExisting(target);
  const st = await fsp.stat(p);
  if (!st.isDirectory() && BLOCKED_OPEN.has(path.extname(p).toLowerCase())) {
    throw new Error(`為了安全，不能直接執行這種檔案（${path.extname(p)}）。要開程式請用 win_launch_app。`);
  }
  detached("explorer.exe", [p]);
  return { text: `已開啟：${p}` };
}

// ----- Installed apps (Start Menu) -----
const BUILTIN_APPS = [
  { name: "記事本 Notepad", cmd: "notepad.exe" },
  { name: "小算盤 Calculator", cmd: "calc.exe" },
  { name: "小畫家 Paint", cmd: "mspaint.exe" },
  { name: "檔案總管 File Explorer", cmd: "explorer.exe" },
  { name: "工作管理員 Task Manager", cmd: "taskmgr.exe" },
  { name: "設定 Settings", uri: "ms-settings:" },
  { name: "剪取工具 Snipping Tool", uri: "ms-screenclip:" },
];
let appCache = null;
async function installedApps() {
  if (appCache && Date.now() - appCache.at < 5 * 60_000) return appCache.list;
  const dirs = [
    path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft\\Windows\\Start Menu\\Programs"),
    path.join(process.env.APPDATA || path.join(HOME, "AppData\\Roaming"), "Microsoft\\Windows\\Start Menu\\Programs"),
  ];
  const list = [...BUILTIN_APPS];
  async function walk(dir, depth) {
    if (depth > 4) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (/\.(lnk|url)$/i.test(e.name) && !/uninstall|解除安裝|readme|help|說明/i.test(e.name)) {
        list.push({ name: e.name.replace(/\.(lnk|url)$/i, ""), shortcut: full });
      }
    }
  }
  for (const d of dirs) await walk(d, 0);
  appCache = { at: Date.now(), list };
  return list;
}

function rankApps(list, query) {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  return list
    .map((a) => {
      const n = a.name.toLowerCase();
      const score = n === q ? 100 : n.split(/\s+/).includes(q) ? 80 : n.startsWith(q) ? 60
        : n.includes(q) ? 40 : words.length > 1 && words.every((w) => n.includes(w)) ? 30 : 0;
      return { a, score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || x.a.name.length - y.a.name.length)
    .map((x) => x.a);
}

async function listApps({ query }) {
  if (!IS_WIN) throw new Error("只支援 Windows");
  const all = await installedApps();
  const list = query.trim() ? rankApps(all, query) : all;
  const names = [...new Set(list.map((a) => a.name))].slice(0, 80);
  return { text: names.length ? `${names.length} 個程式：\n${names.join("\n")}` : `找不到符合「${query}」的程式` };
}

async function launchApp({ name }) {
  if (!IS_WIN) throw new Error("只支援 Windows");
  const [app] = rankApps(await installedApps(), name);
  if (!app) throw new Error(`找不到「${name}」這個程式，可以先用 win_list_apps 查詢`);
  if (app.cmd) detached(app.cmd, []);
  else if (app.uri) detached("explorer.exe", [app.uri]);
  else detached("explorer.exe", [app.shortcut]);
  return { text: `已啟動：${app.name}` };
}

async function listWindows() {
  if (!IS_WIN) throw new Error("只支援 Windows");
  const out = await powershell(
    "Get-Process | Where-Object { $_.MainWindowTitle } | " +
    "Select-Object Name, Id, MainWindowTitle, @{n='MemMB';e={[int]($_.WorkingSet64/1MB)}} | ConvertTo-Json -Compress");
  const rows = out ? [].concat(JSON.parse(out)) : [];
  return {
    text: rows.length ? rows.map((r) => `${r.Name} (PID ${r.Id}, ${r.MemMB} MB)：${r.MainWindowTitle}`).join("\n") : "目前沒有開著的視窗",
  };
}

async function closeApp({ process_name }) {
  if (!IS_WIN) throw new Error("只支援 Windows");
  const name = process_name.replace(/\.exe$/i, "");
  if (!/^[\w .-]+$/.test(name)) throw new Error("程式名稱格式不正確");
  if (/^(explorer|node|powershell|pwsh|winlogon|csrss|dwm|svchost|lsass|system)$/i.test(name)) {
    throw new Error(`為了系統穩定，不能關閉 ${name}`);
  }
  const out = await powershell(
    "$p = Get-Process -Name $env:AIOS_NAME -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle };" +
    "if (-not $p) { 'NONE' } else { $p | ForEach-Object { [void]$_.CloseMainWindow() }; ($p | Measure-Object).Count }",
    { AIOS_NAME: name });
  if (out === "NONE") throw new Error(`找不到開著視窗的 ${name}`);
  return { text: `已請 ${name} 關閉 ${out} 個視窗（若有未儲存的內容，程式會詢問是否儲存）` };
}

async function systemInfo() {
  const lines = [
    `電腦名稱：${os.hostname()}`, `使用者：${os.userInfo().username}`,
    `系統：${os.type()} ${os.release()} (${os.arch()})`,
    `記憶體：可用 ${fmtSize(os.freemem())} / 共 ${fmtSize(os.totalmem())}`,
    `CPU：${os.cpus()[0]?.model ?? "?"} × ${os.cpus().length}`,
  ];
  try {
    const s = await fsp.statfs(HOME);
    lines.push(`使用者磁碟：可用 ${fmtSize(s.bavail * s.bsize)} / 共 ${fmtSize(s.blocks * s.bsize)}`);
  } catch { /* old Node */ }
  lines.push("常用資料夾：", ...Object.entries(knownFolders).map(([k, v]) => `  ${k}：${v}`));
  lines.push("允許操作的位置：", ...roots.map((r) => `  ${r}`));
  return { text: lines.join("\n") };
}

export const WIN_TOOLS = {
  win_system_info: systemInfo,
  win_list_dir: listDir,
  win_folder_summary: folderSummary,
  win_search_files: searchFiles,
  win_create_folder: createFolder,
  win_move: moveMany,
  win_recycle: recycle,
  win_open: openPath,
  win_list_apps: listApps,
  win_launch_app: launchApp,
  win_list_windows: listWindows,
  win_close_app: closeApp,
};

// Remove a folder tree that contains only empty folders. rmdir refuses
// non-empty folders, so files are never deleted.
async function removeEmptyTree(dir) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) await removeEmptyTree(path.join(dir, e.name));
  }
  await fsp.rmdir(dir);
}

async function undoBatch(batch) {
  const done = [], failed = [];
  for (const step of [...batch.steps].reverse()) {
    try {
      if (step.type === "move") {
        if (await exists(step.from)) throw new Error(`原位置已有同名項目：${step.from}`);
        await fsp.mkdir(path.dirname(step.from), { recursive: true });
        await fsp.rename(step.to, step.from);
        done.push(`↩ ${step.to} → ${step.from}`);
      } else if (step.type === "mkdir") {
        await removeEmptyTree(step.path); // rmdir only: never deletes files
        done.push(`↩ 移除空資料夾 ${step.path}`);
      }
    } catch (err) {
      failed.push(`✗ ${err.message}`);
    }
  }
  batch.undone = true;
  return { done, failed };
}

async function undo({ steps }) {
  const n = Math.max(1, Math.min(20, Number(steps) || 1));
  const targets = journal.filter((b) => !b.undone).slice(-n).reverse();
  if (!targets.length) return { text: "沒有可以復原的動作" };
  const lines = [];
  for (const b of targets) {
    const r = await undoBatch(b);
    lines.push(`【${b.summary}】`, ...r.done, ...r.failed);
  }
  await saveJournal();
  return { text: `已復原 ${targets.length} 個動作：\n${lines.join("\n")}` };
}
WIN_TOOLS.win_undo = undo;

export async function undoById(id) {
  const b = journal.find((x) => x.id === id);
  if (!b) throw new Error("找不到這筆紀錄");
  if (b.undone) throw new Error("這筆已經復原過了");
  const r = await undoBatch(b);
  await saveJournal();
  return { text: [`已復原【${b.summary}】`, ...r.done, ...r.failed].join("\n") };
}

const SUMMARIES = {
  win_create_folder: (i) => `建立資料夾 ${i.path}`,
  win_move: (i) => `搬移 ${i.moves?.length ?? 0} 個項目`,
};

export async function runWinTool(name, input) {
  const fn = WIN_TOOLS[name];
  if (!fn) throw new Error(`未知的工具：${name}`);
  const journaled = name in SUMMARIES;
  if (journaled) currentBatch = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), tool: name, summary: SUMMARIES[name](input ?? {}), steps: [] };
  try {
    return await fn(input ?? {});
  } finally {
    if (journaled && currentBatch.steps.length) { journal.push(currentBatch); await saveJournal(); }
    currentBatch = null;
  }
}
