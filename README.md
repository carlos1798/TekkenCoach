<img src="assets/icon.svg" width="64" height="64" alt="">

# TekkenCoach

[![Live Web Edition](https://img.shields.io/badge/Try%20in%20Browser-Web%20Edition-0ea5e9?style=for-the-badge&logo=googlechrome&logoColor=white)](https://carlos1798.github.io/TekkenCoach/)
[![Download Windows Desktop App](https://img.shields.io/badge/Windows%20Desktop-.exe%20Installer-e8113b?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/carlos1798/TekkenCoach/releases/latest)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-maxpower69-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/maxpower69)

A **fair-play live Tekken 8 AI coach** powered by your local **OpenAI Codex subscription**, built for **Practice Mode** and **Replay Mode** — zero memory hacks, zero DLL injection.

![Combo Dojo: a full Paul route shown step by step, with clean reps and consistency tracking](docs/screenshots/combo-dojo.webp)

| Choose from all 43 fighters | Anti-Matchup: what to punish, and with what |
|---|---|
| ![Character select with the 43 fighters](docs/screenshots/character-select.webp) | ![Anti-Matchup punish list for Paul against Dragunov](docs/screenshots/anti-matchup.webp) |

## Two Editions

| | Web Edition | Windows Desktop App |
|---|---|---|
| **Get it** | [Open in your browser](https://carlos1798.github.io/TekkenCoach/) (GitHub Pages) | [Download the installer](https://github.com/carlos1798/TekkenCoach/releases/latest) (GitHub Releases) |
| **Setup** | None | Windows 10/11, Node 20+, Python 3 |
| **43 fighters, 6,681 moves, 518 combos** | ✅ | ✅ |
| **Combo Dojo, 430 ranked classes, Anti-Matchup (1,849 pairings)** | ✅ | ✅ |
| **Gamepad and keyboard practice** | While the tab is focused | Also while Tekken 8 is focused |
| **Combos verified from the Practice Mode HUD** | ❌ | ✅ |
| **OpenDojo `.drill.txt` export and import** | ✅ download / upload | ✅ also straight from its folder |
| **Create and record your own combos** | ✅ controller or keyboard | ✅ also inside Tekken 8 (`F6`), with the real damage |
| **In-Game Overlay (`F7`) and Practice Mode Auto-Setup** | ❌ | ✅ |
| **Luna AI coach and Replay Analyzer** | ❌ | ✅ with your local Codex CLI |
| **Updates** | Always the latest | 1-click, from GitHub Releases |

## What It Does

- **Full 43-Fighter Roster & Real Community Data**: real Tekken 8 frame data, punishers, and 518 community combos synced from [TekkenDocs](https://tekkendocs.com/) and [Wavu Wiki](https://wavu.wiki/). The community guides include both Season 2 and Season 3 routes, so some predate the latest balance patches.
- **Ranked Coaching Sessions (Beginner → God of Destruction)**: structured classes across all 30 Tekken 8 ranks, plus AI-generated custom sessions and live Practice Mode auto-setup.
- **Combo Dojo & Live Consistency Tracking**: dedicated step-by-step combo learning with rolling consistency %, streak tracking, compact 2nd-monitor HUD, and hybrid HUD + input combo verification.
- **Make Your Own Combos**: press `F6` inside Tekken 8 to record a combo with every move shown live in a red **REC** card, then `F6` again to edit it. Or build the route in **Combo Lab** from the fighter's official moves. Your combos show up in Combo Lab and Combo Dojo, train in the overlay, share with a link, and are part of your backup.
- **Link Timing in Frames**: once you land a combo, Luna compares every later drop with your own clean run, link by link: "`SWA.1+2` ~5f early (19f vs 24f)".
- **Anti-Matchup Lab ("Cómo Ganarle a X")**: cross-character punish matrix, sidestep recommendations, and defensive drills for all 1,849 fighter pairings.
- **[OpenDojo](https://github.com/sirmammingtonham/opendojo) drill files**: turn any Anti-Matchup into a `.drill.txt` with up to 8 of the opponent's punishable moves, and inspect drills other players made. [Details](#opendojo-integration).
- **Daily Punish Quiz**: Wordle-style daily 10-question block-punish challenge (deterministic by date, zero server), endless drill & missed-moves review, and 1-click Discord/Reddit result cards (`?tab=quiz&char=paul`).
- **Shareable Combos & Custom Routines (`?share=`)**: create 1–5 step combos or micro-drills, share a link or `TC1.` code, and import in 1 click on Web or Desktop (straight into the `F7` overlay).
- **Execution Lab (EWGF & KBD)**: live 60Hz frame-by-frame tape (`±1f`) diagnosing `PEWGF / EWGF / WGF (+Xf late)` (with optional Practice HUD `+5`/`-10` verification) and Korean Backdash crouch exposure.
- **Luna AI Live Coach & Micro-Drill Overlay**: persistent right-hand AI coach drawer with token telemetry, Replay Analyzer, live voice/text commentary, and 1-click isolated micro-drills pushed straight to your in-game overlay.
- **Global Real-Time Input Tracking (60Hz)**: reads Xbox / PlayStation (XInput) / Arcade Stick / PC Keyboard inputs even while Tekken 8 is focused, with selectable PlayStation, Xbox, Tekken `1-4`, and Keyboard button art.
- **In-Game Overlay**: compact always-on-top window showing your active combo, micro-drill or lesson over Tekken 8 (Borderless). Toggle anytime with **Overlay Tekken** or `F7` — no injection or DirectX hooks.
- **Hotkeys**: `F6` record a combo from the overlay (`F6` again saves it, `F8` starts over), `F7` overlay, `F8` reset, `F9` capture + ask Luna, `F10` next step. They only work while Tekken 8 or TekkenCoach is the active window, and `F9` needs Tekken 8 to be open: it never captures the rest of your desktop.

## OpenDojo Integration

[OpenDojo](https://github.com/sirmammingtonham/opendojo) by **sirmammingtonham** (MIT) is a separate mod that saves and loads Practice Mode recordings as plain-text `.drill.txt` files. TekkenCoach reads and writes that file format, so you don't have to record the dummy by hand:

1. In **Anti-Matchup**, choose **OpenDojo (.drill.txt)**. Each slot is one punishable move, after which the dummy holds back, so a late punish gets blocked.
2. Save it to OpenDojo's folder (`TEKKEN 8\Polaris\Binaries\Win64\opendojo`, found through Steam or set in **Options → Data & progress**), or download it and move it there.
3. In Practice Mode, play on the P1 side, then press `F12` → **Drills** → **Replace**.

Good to know:

- **Generated drills are not recordings.** Tekken 8 stores a sync value with every recorded input, and only the game can produce it. TekkenCoach leaves it at OpenDojo's default, and picks the input timing itself. OpenDojo accepts these files, but playback can go out of sync, so test each slot once and record by hand any that misbehaves.
- Moves that need a stance, a just frame, a delayed jump or more than three hits are listed as "record by hand" instead of being guessed.
- **TekkenCoach only exchanges text files.** It does not include, install or load OpenDojo, and never touches the game process. OpenDojo itself is a DLL that modifies the running game: whether to use it is your decision.

## ☕ Support TekkenCoach

> **TekkenCoach is free and open-source.** If it helps you land combos, sharpen your punishes, or climb ranks, you can support development with a coffee:
>
> [![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-maxpower69-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/maxpower69)
>
> **[buymeacoffee.com/maxpower69](https://buymeacoffee.com/maxpower69)**

## Quick Start

You need **Node 20+** and, for live telemetry, screen reading and the overlay on Windows, **Python 3**.

```powershell
pip install pillow numpy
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
- Releases also include `TekkenCoach-<tag>-windows-x64-portable.zip`, which needs no installation. Extract all of it and run `tekkencoach.exe` from that folder: the app needs the `dist/`, `dist-server/`, `data/` and `telemetry/` folders next to it.
- **Closing the window quits everything**: server, telemetry bridge and overlay. To play with the window out of the way, use **Ocultar a bandeja** in the tray menu.
- If `npm start` is already running on port 4780, the app uses it and leaves it running on exit. If another program holds the port, it moves to the next free one.
- The `.exe` inside this repo runs `dist/` and `dist-server/` from the repo and shares its `.cache/` (progress, captures). After changing web or server code, run `npm run build:desktop`. The installed and portable apps keep their data in `%LOCALAPPDATA%\com.tekkencoach.desktop`.
- **Updates**: a few seconds after startup the app asks GitHub for the latest release and offers it in a banner. **Buscar actualizaciones** in the tray menu checks on demand. Installers are only downloaded from this repository's releases, and are checked against the size and SHA-256 that GitHub publishes.
- Server log: `desktop-server.log` in that same data folder. Overrides: `PORT`, `TEKKENCOACH_ROOT`, `TEKKENCOACH_DATA_DIR`, `TEKKENCOACH_NODE`, `TEKKENCOACH_STEAM_DIR` (where to look for Tekken 8).
- Icons come from `python scripts/generate-icons.py`. `cargo check` needs one `npm run build:desktop` first, because Tauri verifies the bundled files.

## Data Credits

TekkenCoach stands on the work of the Tekken community:

- **[TekkenDocs](https://tekkendocs.com/)**: frame data, punishers and character guides.
- **[Wavu Wiki](https://wavu.wiki/)**: combo routes and strategy notes.
- **[OpenDojo](https://github.com/sirmammingtonham/opendojo)** by sirmammingtonham: the `.drill.txt` format.

Mistakes in how the app presents that data are ours, not theirs. Please support and contribute to both projects.

## Fair Play & Legal Disclaimer

**Fair play.** TekkenCoach is a training tool for **Practice Mode** and **Replays**. It never reads or writes Tekken 8 memory, injects code, or modifies game files, and it gives no online assistance: no automated reactions, blocks or throw breaks. It only uses your own controller inputs and screen captures. Practice Mode Auto-Setup presses menu keys only when you ask for it. Saving an OpenDojo drill adds one text file to that mod's own folder, also only when you ask for it.

**Unofficial fan project.** TekkenCoach is an open-source community project. It is not affiliated with, endorsed by, or sponsored by Bandai Namco Entertainment Inc. TEKKEN 8, its fighters, names, logos and related trademarks belong to **Bandai Namco Entertainment Inc.** All other trademarks belong to their respective owners.
