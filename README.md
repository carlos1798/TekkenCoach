<img src="assets/icon.svg" width="64" height="64" alt="">

# TekkenCoach

A **fair-play live Tekken 8 AI coach** powered by your local **OpenAI Codex subscription**, built for **Practice Mode** and **Replay Mode** — zero memory hacks, zero DLL injection.

## What It Does

- **Step-by-Step Character Tutorials** (Jin, Kazuya, Reina, King — easy to expand): teaches fundamentals, pokes, punishers, Heat engagers, and staple combos with live execution tracking (`0/3` clean reps) and instant diagnostics.
- **Global Real-Time Controller Input Tracking (60Hz)**: reads Xbox / PlayStation (via XInput) / Arcade Stick inputs via Windows `xinput1_4.dll` even while Tekken 8 is focused — plus a built-in Keyboard/Click simulator (`WASD` + `U/I/J/K`).
- **Combo & Punisher Lab**: live combo segment tracking (`Launcher → Filler → Tornado → Ender`), missed damage logging, and standing/crouching punisher frame tables.
- **Live Practice & Replay Screen Coach (Codex Multimodal)**: captures your Tekken 8 window (or uploaded replay screenshot) and uses your local `codex` CLI subscription to tell you what you did well, what you're missing, combo fixes, and your next drill.

- **In-Game Overlay**: shows the active combo, drill or lesson on top of Tekken 8 with live progress. Turn it on with **Overlay Tekken** in the app or `F7` in game, and set Tekken 8 to **Borderless**. It is a normal always-on-top window, with no injection or DirectX hooks.
- **In-game hotkeys**: `F7` overlay, `F8` reset, `F9` ask Luna, `F10` next step.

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

## Fair-Play Policy

TekkenCoach **never reads or modifies Tekken 8 memory** and **never provides live online reaction/throw-break cheats**. It uses only local controller telemetry + Practice/Replay screen capture.
