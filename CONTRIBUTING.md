# Contributing to AI OS

Thanks for helping! Issues and pull requests are welcome in English or 中文.

## Run it locally

```bash
npm install
ant auth login        # or set ANTHROPIC_API_KEY
npm run dev           # restarts the server when files change
```

Open http://localhost:3000 in Chrome or Edge.

## Where things live

| File | What it does |
|---|---|
| `server.js` | Local server (127.0.0.1): system prompt, tool definitions, streaming to Claude |
| `win-tools.js` | Real-PC tools: folders, files, apps, windows, time machine |
| `live.js` / `live-host.cs` | Live mode: screenshots, mouse and keyboard (local desktop or Windows Sandbox) |
| `public/js/ai.js` | The agent loop in the browser: approvals, countdowns, self-check, compaction |
| `public/js/live.js` | The Nova bar, voice in/out, hand-back events |
| `public/js/apps.js`, `wm.js`, `main.js` | The web desktop and its apps |

## Before you open a PR

- `node --check` passes for every JS file. CI also compiles `live-host.cs`.
- Anything that changes the user's real computer needs an approval, a countdown or an undo path. Safety rules belong in code, not only in the prompt.
- Keep PRs focused, and describe how you tested (with real Claude or mocked).

## Ideas that would help a lot

- UI Automation tool (read buttons and text instead of pixels)
- Multi-monitor support
- An installer (.exe) and tray icon
- Translations of the UI
