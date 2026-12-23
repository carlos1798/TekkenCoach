<img src="assets/icon.svg" width="64" height="64" alt="">

# TekkenCoach

[![Live Web Edition](https://img.shields.io/badge/Try%20in%20Browser-Web%20Edition-0ea5e9?style=for-the-badge&logo=googlechrome&logoColor=white)](https://carlos1798.github.io/TekkenCoach/)
[![Download Windows Desktop App](https://img.shields.io/badge/Windows%20Desktop-.exe%20Installer-e8113b?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/carlos1798/TekkenCoach/releases/latest)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-maxpower69-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/maxpower69)

A **fair-play live Tekken 8 AI coach** powered by your local **OpenAI Codex subscription**, built for **Practice Mode** and **Replay Mode** — zero memory hacks, zero DLL injection.

## Two Editions

| Edition | Where | What's Included |
|---|---|---|
| **Web Edition (Pure Browser)** | [carlos1798.github.io/TekkenCoach](https://carlos1798.github.io/TekkenCoach/) | Zero install. All 43 fighters, 6,681 moves, 518 verified combos, 430 ranked classes, Combo Dojo, Anti-Matchup (1,849 pairings), plus live **USB/Bluetooth Gamepad** & keyboard practice right in your browser. |
| **Windows Desktop App (Tauri v2)** | [GitHub Releases (.exe)](https://github.com/carlos1798/TekkenCoach/releases/latest) | Everything in Web Edition **plus** live Tekken 8 HUD verification, native click-through **In-Game Overlay (`F7`)**, Practice Mode Auto-Setup, Replay Analyzer, and **Luna AI** powered by your local Codex CLI. |

## What It Does

- **Full 43-Fighter Roster & Real Community Data**: real Tekken 8 Season 3 frame data, punishers, and 518 verified community combos synced from [TekkenDocs](https://tekkendocs.com/) and [Wavu Wiki](https://wavu.wiki/).
- **Ranked Coaching Sessions (Beginner → God of Destruction)**: structured classes across all 30 Tekken 8 ranks, plus AI-generated custom sessions and live Practice Mode auto-setup.
- **Combo Dojo & Live Consistency Tracking**: dedicated step-by-step combo learning with rolling consistency %, streak tracking, compact 2nd-monitor HUD, and hybrid HUD + input combo verification.
- **Anti-Matchup Lab ("Cómo Ganarle a X")**: cross-character punish matrix, sidestep recommendations, and defensive drills for all 1,849 fighter pairings.
- **Luna AI Live Coach & Micro-Drill Overlay**: persistent right-hand AI coach drawer with token telemetry, Replay Analyzer, live voice/text commentary, and 1-click isolated micro-drills pushed straight to your in-game overlay.
- **Global Real-Time Input Tracking (60Hz)**: reads Xbox / PlayStation (XInput) / Arcade Stick / PC Keyboard inputs even while Tekken 8 is focused, with selectable PlayStation, Xbox, Tekken `1-4`, and Keyboard button art.
- **In-Game Overlay**: compact always-on-top window showing your active combo, micro-drill or lesson over Tekken 8 (Borderless). Toggle anytime with **Overlay Tekken** or `F7` — no injection or DirectX hooks.
- **In-game hotkeys**: `F7` overlay, `F8` reset, `F9` ask Luna, `F10` next step.

## Support TekkenCoach

TekkenCoach is free and open-source. If it helps you land combos, sharpen your punishes, or climb ranks, you can support development with a coffee:

👉 **[https://buymeacoffee.com/maxpower69](https://buymeacoffee.com/maxpower69)**

## Quick Start

```powershell
npm install
npm run build
npm start
```

Then open **http://127.0.0.1:4780** in your browser.

For live development (hot reload UI + server):
```powershell
npm run dev      # Terminal 1: API + WebSocket + Python Telemetry Bridge (port 4780)
npm run dev:ui   # Terminal 2: Vite UI (port 5173)
```

## Desktop App (Windows, Tauri v2)

A native window and tray icon around the same local server. Browser mode keeps working as above.

```powershell
npm run tauri:dev     # Dev: Vite hot reload + server from source
npm run tauri:build   # Release .exe + NSIS installer
npm run desktop       # Opens the built app (or dev mode if there is no build yet)
```

- Needs Rust with the MSVC build tools to compile. At runtime it needs **Node 20+** and **Python 3** (`pip install pillow numpy`), like browser mode.
- Output: `src-tauri/target/release/tekkencoach.exe` and `src-tauri/target/release/bundle/nsis/TekkenCoach_*-setup.exe`.
- **Closing the window quits everything**: server, telemetry bridge and overlay. To play with the window out of the way, use **Ocultar a bandeja** in the tray menu.
- If `npm start` is already running on port 4780, the app uses it and leaves it running on exit. If another program holds the port, it moves to the next free one.
- The `.exe` inside this repo runs `dist/` and `dist-server/` from the repo and shares its `.cache/` (progress, captures). After changing web or server code, run `npm run build:desktop`. The installed app keeps its own data in `%LOCALAPPDATA%\com.tekkencoach.desktop`.
- Server log: `desktop-server.log` in that same data folder. Overrides: `PORT`, `TEKKENCOACH_ROOT`, `TEKKENCOACH_DATA_DIR`, `TEKKENCOACH_NODE`.
- Icons come from `python scripts/generate-icons.py`. `cargo check` needs one `npm run build:desktop` first, because Tauri verifies the bundled files.

## Fair-Play Policy

TekkenCoach **never reads or modifies Tekken 8 memory** and **never provides live online reaction/throw-break cheats**. It uses only local controller telemetry + Practice/Replay screen capture.
