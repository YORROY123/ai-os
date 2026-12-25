<div align="center">

# 🪐 AI OS

**English** · [繁體中文](README.zh-TW.md)

**Talk to your Windows PC. An AI that sees your screen, moves the mouse and types, and lets you undo what it did.**

An open-source, Skydive-style computer agent for Windows, powered by Claude.<br>
Grab the mouse or press <kbd>Esc</kbd> twice to take over at any moment.

[![CI](https://github.com/YORROY123/ai-os/actions/workflows/ci.yml/badge.svg)](https://github.com/YORROY123/ai-os/actions/workflows/ci.yml) ![node](https://img.shields.io/badge/node-%E2%89%A518-3c873a) ![platform](https://img.shields.io/badge/platform-Windows-0078d4) ![Claude](https://img.shields.io/badge/powered%20by-Claude-d97757) ![license](https://img.shields.io/badge/license-MIT-blue)

![Live mode: Nova counts down before sending a message](docs/live.png)

</div>

## Why AI OS?

Most AI assistants *answer*. AI OS *does*. It drives your real desktop, and every safety rule that matters lives in code, not in the prompt.

| | |
|---|---|
| 🛰 **Live mode** | Just say it: Nova looks at your screen, moves the mouse, clicks and types in any app |
| ✋ **Take over anytime** | Move the mouse or press Esc twice and Nova stops instantly. Speak to interrupt and redirect it |
| ⏳ **Countdown before risky actions** | Before sending, buying or deleting, Nova counts down out loud. Say "stop" to cancel |
| 🔒 **Enforced by code** | Pressing Enter in LINE, Teams, Gmail, Slack… or Shift+Delete always triggers the countdown, even if the model forgot |
| 🔎 **Self-check** | When Nova says "done", an independent checker looks at the screen. Not done? Nova keeps going |
| 🧪 **Sandbox mode** | One click and Nova works inside Windows Sandbox: a clean, disposable Windows that can't touch your files |
| ⏪ **AI time machine** | Every file move and new folder is journaled and can be undone with one click |
| 🗂 **Organize folders in one sentence** | "Clean up my Downloads" → Nova analyzes, proposes a plan, you approve it once |
| 🪟 **Always-on-top Nova bar** | See what Nova is doing even with the browser minimized; a glow frame lights up while it's in control |
| 🌌 **A starry desktop** | A tiny web OS with apps, a command palette (Ctrl+K) and a time machine |

> **How is this different from OpenAI Skydive?** AI OS is open source (MIT), runs on **Windows today**, and doesn't only click pixels: file and app tasks go through direct system calls, which is faster and more precise, and file changes can be undone.

## Quick start

You need **Windows 10/11** and **Node.js 18+**.

```bash
git clone https://github.com/YORROY123/ai-os.git
cd ai-os
npm install

# Claude credentials (pick one)
ant auth login                      # recommended: browser sign-in to the Claude Console
# set ANTHROPIC_API_KEY=sk-ant-...  # or an API key

npm start
```

Open **http://localhost:3000** in Chrome or Edge and press **Live mode** (or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>). Then just talk:

- "Open Paint and draw a smiley face"
- "Write a sick-leave note in Notepad"
- "Scroll down this page and find the price"
- "Clean up my Downloads folder" / "Undo that"

The Nova bar floats above all windows (Document Picture-in-Picture), and speech recognition comes from the browser. The UI comes in English and Traditional Chinese and follows your browser language (switch anytime from the start menu, or open `/?lang=en`). Voice and Nova's replies follow the same language.

## Safety

Letting an AI drive a real computer needs real guardrails:

- **You're always in control**: a glow frame shows while Nova acts (it never appears in Nova's own screenshots). Moving the mouse or pressing Esc twice stops it, and any held keys or buttons are released.
- **Countdowns enforced in code** for Enter in messaging apps and Shift+Delete, on top of the countdown Nova itself must call before sending, buying, deleting or publishing.
- **Checks before each action**: typing is refused if focus moved to another window on its own (a pop-up, say) since Nova last looked. Nova stops on UAC prompts and the lock screen, and blocked input is reported instead of retried.
- **No secrets**: Nova won't type passwords or payment details. Logins, CAPTCHAs and UAC go back to you. Text on screen is treated as data, never as instructions.
- **Files**: only your user folders (Desktop, Documents, Downloads, Pictures, Music, Videos). There are no overwrites, deletes go to the Recycle Bin, executables can't be opened, and every change can be undone.
- **Local only**: the server binds `127.0.0.1` and checks the Host, Origin and a custom header, so other websites can't call it.
- **Sandbox mode**: Windows Sandbox talks to AI OS only through a shared folder, with no open network port. Tools that touch your real files are blocked there.

To use Sandbox mode, enable Windows Sandbox once (Windows Pro/Enterprise) from an admin PowerShell, then reboot:

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
```

## How it works

```
Browser (public/)                          Server (127.0.0.1)                     Claude
┌──────────────────────────────┐ /api/chat ┌─────────────────────────────┐ stream ┌──────────┐
│ Desktop, Nova bar, voice      │ ────────▶ │ system prompt + tools        │ ─────▶ │ Opus 5.5 │
│ ai.js: agent loop             │ ◀── SSE ─ │ computer_toolset_20260801    │ ◀───── │          │
│  ├ approvals & countdowns     │           │ win-tools.js: files, apps    │        └──────────┘
│  └ self-check, compaction     │ ────────▶ │ live-host.cs: screen, mouse, │ ──▶ your Windows
└──────────────────────────────┘           │   keyboard (or Windows Sandbox)│     (or the sandbox)
                                           └─────────────────────────────┘
```

- Uses Claude's computer-use toolset with the official `@anthropic-ai/sdk`, plus adaptive thinking, prompt caching and refusal fallbacks.
- A small native helper (C#, compiled on the fly by PowerShell) takes screenshots and sends input with `SendInput`.
- The conversation lives in your browser. The server is stateless, and your API key never reaches the page.

| Env var | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port |
| `AI_OS_MODEL` | `claude-opus-5-5` | Claude model |
| `AI_OS_EFFORT` | `medium` | `low` / `medium` / `high` / `xhigh` / `max` |
| `AI_OS_ROOTS` | (none) | Extra folders Nova may use, `;`-separated |

## Inspired by

Several reliability and safety ideas follow [NVIDIA NOCA](https://github.com/NVIDIA/NOCA) (Apache-2.0): an independent completion check, an approval policy written in code, never blindly repeating an action with an unknown outcome, hand-off summaries for long tasks, and checking window state before acting. AI OS doesn't include NOCA code.

## Roadmap

- [x] Live mode: voice, screen, mouse and keyboard
- [x] Self-check, enforced countdowns, Sandbox mode
- [ ] UI Automation: read buttons and text directly, more precise than pixels
- [ ] One-click installer (.exe) with a tray icon
- [ ] "Hey Nova" wake word, multi-monitor
- [ ] Scheduled tasks ("tidy my Downloads every Friday")
- [x] English UI
- [ ] macOS / Linux

Issues and PRs welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). If AI OS is useful to you, a ⭐ helps a lot!

## License

MIT
