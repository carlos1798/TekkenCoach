"""
TekkenCoach In-Game Overlay (fair play)
- A standard Windows layered, topmost, no-activate window. It never opens, hooks or reads Tekken 8.
- server/index.ts drives it with newline-delimited JSON on stdin, and it exits when stdin closes.
- Every repaint or window change makes DWM recompose over the game, so an unchanged state touches nothing.
- Run `python telemetry/overlay.py --self-test` for a headless check of the notation tokenizer.
"""

import ctypes
import ctypes.wintypes as wintypes
import json
import math
import queue
import re
import sys
import threading
from typing import Any, Dict, List, Optional, Tuple

# --- Notation -----------------------------------------------------------------
ANGLES = {"f": 0, "df": 45, "d": 90, "db": 135, "b": 180, "ub": 225, "u": 270, "uf": 315}
LEX_RX = re.compile(r"[a-z]+!?|\d+(?:\+\d+)*")
SUFFIXES = ("t!", "ch", "b!", "w!")

Command = Dict[str, Any]


def tokenize(notation: str) -> List[Command]:
    """
    Splits one route segment into drawable commands:
      {"pre": [direction | modifier], "buttons": "12", "post": [property], "steps": n}
    `steps` is how many inputs server/notation.ts counts for the command, so partial
    progress inside a segment lands on the right glyph.
    """
    text = re.sub(r"\(advanced:.*$", "", notation.lower())
    text = re.sub(r"([du])/([fb])", r"\1\2", text)
    text = re.sub(r"\s*\+\s*", "+", text)
    result: List[Command] = []
    after_cancel = False
    for part in re.split(r"([,~:>→])", text):
        if part == "~":
            after_cancel = True
            continue
        found: List[Command] = []
        for word in LEX_RX.findall(part):
            digits = word.replace("+", "")
            if digits.isdigit() and not set(digits) <= set("1234"):
                continue  # Frame counts and footnotes in imported guides
            starts_new = not found or (word not in SUFFIXES and found[-1]["buttons"])
            if starts_new:
                found.append({"pre": [], "buttons": "", "post": []})
            cmd = found[-1]
            if digits.isdigit():
                cmd["buttons"] = "".join(sorted(set(digits)))
            elif word in SUFFIXES:
                cmd["post"].append(word)
            else:
                cmd["pre"].extend(word if re.fullmatch(r"f{2,3}|bf", word) else [word])
        for i, cmd in enumerate(found):
            pre = cmd["pre"]
            if "qcf" in pre or "qcb" in pre:
                cmd["steps"] = 3
            elif "ewgf" in pre or "wgf" in pre:
                cmd["steps"] = 4
            elif cmd["buttons"]:
                cmd["steps"] = 1
            elif after_cancel and i == 0:
                cmd["steps"] = 0  # A cancel direction (df+1~b) is shown but not graded
            else:
                cmd["steps"] = sum(p in ANGLES or p == "n" for p in pre)
            result.append(cmd)
        if found:
            after_cancel = False
    return result


def command_states(commands: List[Command], state: str, done: Optional[int]) -> List[str]:
    """Per-command colour. `done` counts inputs already matched inside the current segment."""
    if state != "current" or done is None:
        return [state] * len(commands)
    states: List[str] = []
    left = done
    found = False
    for cmd in commands:
        if found:
            states.append("pending")
        elif left and cmd["steps"] <= left:
            left -= cmd["steps"]
            states.append("matched")
        else:
            # A bare stance or label lights up together with the input that follows it.
            states.append("current")
            found = cmd["steps"] > 0
    return states


# Dummy confirmation per segment. Older payloads, and segments without evidence, only carry `state`.
HIT_STATES = ("connected", "partial", "input_only", "dropped", "reset")
MAX_PIPS = 4


def shown_state(seg: Dict[str, Any]) -> str:
    return seg["hitState"] if seg.get("hitState") in HIT_STATES else seg["state"]


def hit_pips(seg: Dict[str, Any]) -> Optional[Tuple[int, int]]:
    """(filled, hollow) dots under a segment: hits the HUD confirmed, and hits still missing."""
    if seg.get("hitState") not in HIT_STATES:
        return None
    expected = seg.get("expectedHits", 1)
    connected = min(expected, seg.get("connectedHits", 0))
    total = min(MAX_PIPS, expected)
    filled = total if connected >= expected else min(connected, total - 1)
    return (filled, total - filled) if total else None


def mirror(angle: int, side: str) -> int:
    return (180 - angle) % 360 if side == "p2" else angle


def visible_lines(lines: List[Tuple[list, float]]) -> List[Tuple[list, float]]:
    """At most two lines of a long route, starting with the one being played."""
    def first(wanted) -> Optional[int]:
        return next((i for i, (line, _) in enumerate(lines) if any(wanted(e[3]) for e in line)), None)

    active = first(lambda s: s in ("current", "dropped", "reset"))
    if active is None:
        active = first(lambda s: s not in ("matched", "connected", "partial", "input_only"))
    active = len(lines) if active is None else active
    start = max(0, min(active, len(lines) - 2))
    return lines[start:start + 2]


def settled_rect(old: Optional[Dict[str, int]], new: Dict[str, int]) -> Dict[str, int]:
    """Keeps the previous game rectangle until an edge really moves."""
    if old and all(abs(old[k] - new[k]) < 4 for k in ("left", "top", "width", "height")):
        return old
    return new


KEYCAPS = {"1": "U", "2": "I", "3": "J", "4": "K", "12": "O", "34": "L", "23": "H", "14": "P"}
KEY_NAMES = {
    "ArrowUp": "↑", "ArrowDown": "↓", "ArrowLeft": "←", "ArrowRight": "→",
    "NumpadAdd": "N+", "NumpadSubtract": "N-", "NumpadMultiply": "N*", "NumpadDivide": "N/",
    "NumpadDecimal": "N.", "NumpadEnter": "NENT", "Space": "SPC", "Enter": "ENT", "Tab": "TAB", "Backspace": "BKSP",
    "ShiftLeft": "LSH", "ShiftRight": "RSH", "ControlLeft": "LCTL", "ControlRight": "RCTL",
    "AltLeft": "LALT", "AltRight": "RALT", "Semicolon": ";", "Comma": ",", "Period": ".", "Slash": "/",
    "BracketLeft": "[", "BracketRight": "]", "Minus": "-", "Equal": "=", "Quote": "'", "Backquote": "`",
    "Backslash": "\\", "IntlBackslash": "<",
}


def key_label(code: Any) -> str:
    """Short keycap text for a DOM KeyboardEvent.code: KeyU -> U, Digit1 -> 1, Numpad4 -> N4."""
    if not isinstance(code, str):
        return ""
    match = re.fullmatch(r"(Key|Digit|Numpad)([A-Z0-9])", code)
    if match:
        return ("N" if match[1] == "Numpad" else "") + match[2]
    return KEY_NAMES.get(code, code[:4].upper())


def button_keycaps(buttons: str, keybinds: Any) -> List[str]:
    """The keys to press for "1".."1234". One cap when a single key does it, otherwise one per button."""
    binds = keybinds if isinstance(keybinds, dict) else {}
    caps = [key_label(binds.get("b" + b)) or KEYCAPS[b] for b in buttons]
    if len(caps) == 1:
        return caps
    chord = key_label(binds.get("b" + buttons))
    if not chord and caps == [KEYCAPS[b] for b in buttons]:
        chord = KEYCAPS.get(buttons, "")  # The default chord keys only belong to the default layout
    return [chord] if chord else caps


def content_signature(state: Dict[str, Any], rect: Dict[str, int]) -> str:
    """Everything that changes the card's pixels. Position and opacity are not content."""
    cfg = state["config"]
    segments = [[s["notation"], shown_state(s), s["done"], hit_pips(s)] for s in state["segments"]]
    return json.dumps([
        state["fighter"], state["title"], segments, state["progress"], state["hud"]["synced"],
        state["hud"]["inCombo"], state["status"], state["tone"], state["side"],
        cfg["scale"], cfg["buttonStyle"], cfg["clickThrough"], rect["width"], rect["height"],
        state.get("keybinds") if cfg["buttonStyle"] == "keyboard" else None,
        state.get("recording"),
    ])


def self_test() -> None:
    def brief(text: str) -> List[Tuple[str, str, str, int]]:
        return [("".join(c["pre"]), c["buttons"], "".join(c["post"]), c["steps"]) for c in tokenize(text)]

    cases = {
        "df+2": [("df", "2", "", 1)],
        "D/F+1,2": [("df", "1", "", 1), ("", "2", "", 1)],
        "d+4,2,1+2": [("d", "4", "", 1), ("", "2", "", 1), ("", "12", "", 1)],
        "qcf+2": [("qcf", "2", "", 3)],
        "3,2~b~df 2,1": [("", "3", "", 1), ("", "2", "", 1), ("b", "", "", 0), ("df", "2", "", 1), ("", "1", "", 1)],
        "ff+2 T!": [("ff", "2", "t!", 1)],
        "ws1,2": [("ws", "1", "", 1), ("", "2", "", 1)],
        "BT.3+4": [("bt", "34", "", 1)],
        "DPD 1": [("dpd", "1", "", 1)],
        "f,n,d,df+2": [("f", "", "", 1), ("n", "", "", 1), ("d", "", "", 1), ("df", "2", "", 1)],
        "": [],
        "[16]": [],
    }
    for text, expected in cases.items():
        if brief(text) != expected:
            raise SystemExit(f"tokenize({text!r}) = {brief(text)}, expected {expected}")
    string = tokenize("d+4,2,1+2")
    checks = [
        command_states(string, "current", 1) == ["matched", "current", "pending"],
        command_states(string, "current", None) == ["current"] * 3,
        command_states(string, "dropped", 0) == ["dropped"] * 3,
        command_states(tokenize("qcf+2"), "current", 2) == ["current"],
        [mirror(a, "p2") for a in (0, 45, 90, 225)] == [180, 135, 90, 315],
    ]
    rows = [([("command", 0, 1, state)], 1.0) for state in ("matched", "matched", "current", "pending", "pending")]
    checks += [
        visible_lines(rows) == rows[2:4],
        visible_lines(rows[:2]) == rows[:2],
        visible_lines(rows[:2] * 2) == rows[:2],
    ]
    rect = {"left": 0, "top": 0, "width": 1920, "height": 1080}
    far = {**rect, "left": 4}
    checks += [settled_rect(rect, {**rect, "left": 3}) is rect, settled_rect(rect, far) is far]
    config = {"scale": "sm", "buttonStyle": "tekken", "clickThrough": True, "opacity": 0.9, "position": "top-center"}
    state = {"fighter": "Paul", "title": "t", "segments": [], "progress": {}, "status": "", "tone": "info",
             "side": "p1", "hud": {"synced": True, "inCombo": False, "hits": 0, "damage": 0}, "config": config}
    signature = content_signature(state, rect)
    checks += [
        content_signature({**state, "config": {**config, "opacity": 1, "position": "top-right"}}, far) == signature,
        content_signature({**state, "status": "2H 30DMG"}, rect) != signature,
        content_signature({**state, "recording": {"active": True, "elapsedMs": 1000}}, rect) != signature,
    ]

    def seg(hit_state: Optional[str], expected: int = 1, connected: int = 0, **extra) -> Dict[str, Any]:
        return {"notation": "3,2", "state": "matched", "done": None, "hitState": hit_state,
                "expectedHits": expected, "connectedHits": connected, **extra}

    def sign(*segments) -> str:
        return content_signature({**state, "segments": list(segments)}, rect)

    legacy = {"notation": "3,2", "state": "current", "done": 1}
    checks += [
        [shown_state(seg(s)) for s in HIT_STATES] == list(HIT_STATES),
        all(s in STATE_COLORS and s in STATE_WELLS for s in HIT_STATES),
        STATE_COLORS["connected"] == STATE_COLORS["matched"] != STATE_COLORS["input_only"],
        shown_state(legacy) == "current" and hit_pips(legacy) is None,
        shown_state({**legacy, "hitState": "pending"}) == "current" and hit_pips(seg("current")) is None,
        hit_pips(seg("connected", 2, 2)) == (2, 0),
        hit_pips(seg("partial", 2, 1)) == (1, 1),
        hit_pips(seg("input_only", 2)) == (0, 2),
        hit_pips({**legacy, "hitState": "input_only"}) == (0, 1),
        [hit_pips(seg(s)) for s in ("dropped", "reset")] == [(0, 1), (0, 1)],
        hit_pips(seg("connected", 9, 9)) == (4, 0) and hit_pips(seg("partial", 9, 8)) == (3, 1),
        hit_pips(seg("input_only", 0)) is None,
        command_states(string, "input_only", None) == ["input_only"] * 3,
        len({sign(seg(s)) for s in HIT_STATES + (None,)}) == len(HIT_STATES) + 1,
        sign(seg("partial", 3, 1)) != sign(seg("partial", 3, 2)),
        sign(seg("connected", 1, 1, damage=20)) == sign(seg("connected", 1, 1, damage=21)),  # Not drawn
        sign(seg("connected", 1, 1)) == sign(seg("connected", 1, 1)),
    ]
    rows = [([("command", 0, 1, s)], 1.0) for s in ("connected", "input_only", "dropped", "input_only", "pending")]
    checks += [visible_lines(rows) == rows[2:4], visible_lines(rows[:2] + rows[3:]) == [rows[3], rows[4]]]
    if not all(checks):
        raise SystemExit(f"progress checks failed: {checks}")
    print("overlay self-test ok")


# --- Look ---------------------------------------------------------------------
CARD = "#0b0e16"
HIT_GREEN = "#43eabd"
STATE_COLORS = {"matched": HIT_GREEN, "current": "#00d4ff", "pending": "#ffffff", "dropped": "#ff4d6d",
                "connected": HIT_GREEN, "partial": "#ffc53d", "input_only": "#ffc53d", "reset": "#ff5c3d"}
STATE_WELLS = {"matched": "#0d2520", "current": "#0a2836", "dropped": "#2c121b",
               "connected": "#0d2520", "partial": "#16241a", "input_only": "#2a2110", "reset": "#331510"}
TONES = {"ok": "#43eabd", "bad": "#ff8ea1", "live": "#7fe7ff", "info": "#c3c9d6", "rec": "#ffc53d"}
REC = "#ff1744"
FONT = "Bahnschrift SemiBold Condensed"
SCALES = {"sm": 1.0, "md": 1.2, "lg": 1.6}
FACE_COLORS = {
    "playstation": {"1": "#ff84d2", "2": "#4fe0a8", "3": "#7cb8ff", "4": "#ff6b7a"},
    "xbox": {"1": "#4aa8ff", "2": "#ffd23f", "3": "#5fdc6a", "4": "#ff5a55"},
}
XBOX_LETTERS = {"1": "X", "2": "Y", "3": "A", "4": "B"}
CLUSTER = {"1": (12.2, 17.4), "2": (23.8, 11.2), "3": (16.4, 28.8), "4": (28.0, 22.6)}
ARROW = [(4, 14.5), (19, 14.5), (19, 7.5), (35, 20), (19, 32.5), (19, 25.5), (4, 25.5)]
STAR = [(20, 5), (24, 15), (35, 15), (26, 22), (29.5, 33), (20, 26.2), (10.5, 33), (14, 22), (5, 15), (16, 15)]


class Glyphs:
    """Anti-aliased button art: drawn 4x with PIL on the web UI's 40-unit grid, then cached."""

    def __init__(self) -> None:
        from PIL import Image, ImageDraw, ImageTk
        self.image, self.draw, self.tk = Image, ImageDraw, ImageTk
        self.cache: Dict[tuple, Any] = {}

    def get(self, kind: str, value: Any, color: str, size: int):
        key = (kind, value, color, size)
        if key not in self.cache:
            img = self.image.new("RGBA", (size * 4, size * 4))
            self.paint(self.draw.Draw(img), size * 4 / 40, kind, value, color)
            self.cache[key] = self.tk.PhotoImage(img.resize((size, size), self.image.Resampling.LANCZOS))
        return self.cache[key]

    @staticmethod
    def paint(d, k: float, kind: str, value: Any, color: str) -> None:
        def dot(x, y, r, fill, line, w):
            d.ellipse([(x - r) * k, (y - r) * k, (x + r) * k, (y + r) * k],
                      fill=fill, outline=line, width=round(w * k))

        def path(points, w, line, fill=None):
            pts = [(x * k, y * k) for x, y in points]
            if fill:
                d.polygon(pts, fill=fill)
            d.line(pts + pts[:2], fill=line, width=round(w * k), joint="curve")

        if kind == "cluster":
            for btn, (x, y) in CLUSTER.items():
                if btn in value:
                    dot(x, y, 6.6, color, "#05070c", 0.7)
                else:
                    dot(x, y, 6.2, "#262c39", "#5a6275", 1.0)
        elif kind == "arrow":
            cos, sin = math.cos(math.radians(value)), math.sin(math.radians(value))
            path([(20 + (x - 20) * cos - (y - 20) * sin, 20 + (x - 20) * sin + (y - 20) * cos) for x, y in ARROW],
                 3.2, color, "#242833")
        elif kind == "star":
            path(STAR, 1.6, "#1c202a", color)
        elif kind == "face":
            style, btn = value
            dot(20, 20, 17.5, "#12161f", color, 1.8)
            line = FACE_COLORS[style][btn]
            if style == "xbox":
                return  # The letter is canvas text
            if btn == "1":
                path([(12.5, 12.5), (27.5, 12.5), (27.5, 27.5), (12.5, 27.5)], 2.8, line)
            elif btn == "2":
                path([(20, 10), (30, 26.5), (10, 26.5)], 2.8, line)
            elif btn == "3":
                for ends in ((12.5, 12.5, 27.5, 27.5), (27.5, 12.5, 12.5, 27.5)):
                    d.line([v * k for v in ends], fill=line, width=round(3 * k))
            else:
                dot(20, 20, 9.6, None, line, 2.8)


# --- Window -------------------------------------------------------------------
POLL_MS = 60
GWL_EXSTYLE = -20
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_LAYERED = 0x00080000
WS_EX_NOACTIVATE = 0x08000000
HWND_TOPMOST = -1
GW_HWNDPREV = 3
LWA_ALPHA = 0x2
RDW_REPAINT = 0x0001 | 0x0004 | 0x0080  # INVALIDATE | ERASE | ALLCHILDREN
SW_HIDE, SW_SHOWNOACTIVATE = 0, 4
SWP_ORDER_ONLY = 0x0001 | 0x0002 | 0x0010  # NOSIZE | NOMOVE | NOACTIVATE


class Overlay:
    def __init__(self) -> None:
        # Tekken 8's rectangle is in physical pixels; match it on scaled displays.
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError):
            pass
        import tkinter as tk
        from tkinter import font as tkfont

        u32 = ctypes.WinDLL("user32")
        u32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
        u32.GetAncestor.restype = wintypes.HWND
        u32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
        u32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
        u32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
        u32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
        u32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND] + [ctypes.c_int] * 4 + [wintypes.UINT]
        u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        u32.SetLayeredWindowAttributes.argtypes = [wintypes.HWND, wintypes.DWORD, wintypes.BYTE, wintypes.DWORD]
        u32.RedrawWindow.argtypes = [wintypes.HWND, ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
        u32.GetForegroundWindow.restype = wintypes.HWND
        u32.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
        u32.GetWindow.restype = wintypes.HWND
        self.user32 = u32

        self.tkfont = tkfont
        self.fonts: Dict[int, Any] = {}
        self.glyphs = Glyphs()
        self.inbox: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
        self.state: Optional[Dict[str, Any]] = None
        self.shown = False
        self.origin = (0, 0)  # Preset position, before the user's own offset
        self.drag: Optional[Tuple[int, int, int, int]] = None
        # What is on screen now, so each update applies only its differences.
        self.rect: Optional[Dict[str, int]] = None
        self.size = (0, 0)
        self.drawn: Optional[str] = None
        self.surface: Optional[Tuple[bool, float]] = None
        self.placed: Optional[Tuple[int, ...]] = None

        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title("TekkenCoach Overlay")
        self.root.overrideredirect(True)
        self.root.attributes("-toolwindow", True, "-topmost", True, "-alpha", 0.0)
        self.canvas = tk.Canvas(self.root, bg=CARD, highlightthickness=0, bd=0)
        self.canvas.pack(fill="both", expand=True)
        self.canvas.bind("<Button-1>", self.on_press)
        self.canvas.bind("<B1-Motion>", self.on_drag)
        self.canvas.bind("<ButtonRelease-1>", self.on_release)
        self.root.update_idletasks()
        self.hwnd = u32.GetAncestor(self.root.winfo_id(), 2)  # GA_ROOT: Tk's wrapper window
        self.set_surface(True, 0.0)
        self.root.deiconify()  # Lets Tk map its window once, fully transparent and unable to take focus
        self.root.update_idletasks()
        u32.ShowWindow(self.hwnd, SW_HIDE)

        threading.Thread(target=self.read_stdin, daemon=True).start()
        self.root.after(0, self.tick)
        self.root.after(2000, self.keep_on_top)

    def read_stdin(self) -> None:
        for raw in sys.stdin.buffer:  # Bytes, so the console code page never mangles accents
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("type") == "state":
                self.inbox.put(msg)
        self.inbox.put(None)

    def set_surface(self, click_through: bool, opacity: float) -> None:
        """Opaque and draggable needs no layered window. Click-through does, so there 100% means alpha 255."""
        if self.surface == (click_through, opacity):
            return
        self.surface = (click_through, opacity)
        layered = click_through or opacity < 1
        style = self.user32.GetWindowLongPtrW(self.hwnd, GWL_EXSTYLE)
        wanted = (style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~(WS_EX_APPWINDOW | WS_EX_TRANSPARENT | WS_EX_LAYERED)
        if layered:
            wanted |= WS_EX_LAYERED
        if click_through:
            wanted |= WS_EX_TRANSPARENT
        if wanted != style:
            self.user32.SetWindowLongPtrW(self.hwnd, GWL_EXSTYLE, wanted)
        if layered:
            self.user32.SetLayeredWindowAttributes(self.hwnd, 0, round(opacity * 255), LWA_ALPHA)
        elif style & WS_EX_LAYERED:
            self.user32.RedrawWindow(self.hwnd, None, None, RDW_REPAINT)
        self.canvas.configure(cursor="" if click_through else "fleur")

    def raise_window(self) -> None:
        self.user32.SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_ORDER_ONLY)

    def keep_on_top(self) -> None:
        # Tekken 8 can reorder windows when it changes display mode. Raise only if it really is above.
        if self.shown:
            foreground = self.user32.GetForegroundWindow()
            above = self.user32.GetWindow(self.hwnd, GW_HWNDPREV)
            for _ in range(200):
                if not above:
                    break
                if above == foreground:
                    self.raise_window()
                    break
                above = self.user32.GetWindow(above, GW_HWNDPREV)
        self.root.after(2000, self.keep_on_top)

    def tick(self) -> None:
        latest = None
        while not self.inbox.empty():
            latest = self.inbox.get()
            if latest is None:
                self.root.destroy()
                return
        if latest:
            self.state = latest
            self.refresh()
        self.root.after(POLL_MS, self.tick)

    def refresh(self) -> None:
        cfg = self.state["config"]
        visible = cfg["visible"] and (not cfg["autoHideOutsidePractice"] or self.state["hud"]["synced"])
        if visible:
            self.rect = settled_rect(self.rect, self.state["winRect"] or {
                "left": 0, "top": 0,
                "width": self.user32.GetSystemMetrics(0), "height": self.user32.GetSystemMetrics(1),
            })
            signature = content_signature(self.state, self.rect)
            if signature != self.drawn:
                self.drawn = signature
                self.size = self.render(self.rect)
            self.place(self.rect)
            self.set_surface(cfg["clickThrough"], cfg["opacity"])
        if visible != self.shown:
            self.shown = visible
            self.root.update_idletasks()  # Finish drawing before the card appears
            self.user32.ShowWindow(self.hwnd, SW_SHOWNOACTIVATE if visible else SW_HIDE)
            if visible:
                self.raise_window()

    def place(self, rect: Dict[str, int]) -> None:
        """Below the health bars, or above the bottom edge and away from Attack Info."""
        if self.drag:
            return  # The state that follows the release catches up
        cfg = self.state["config"]
        width, height = self.size
        vertical, horizontal = cfg["position"].split("-")
        spare = rect["width"] - width
        x = rect["left"] + (spare / 2 if horizontal == "center" else spare - rect["width"] * 0.02)
        y = rect["top"] + (rect["height"] * 0.135 if vertical == "top" else rect["height"] * 0.96 - height)
        self.origin = (round(x), round(y))
        offset = cfg["offset"] or {"x": 0, "y": 0}
        placed = (width, height, self.origin[0] + offset["x"], self.origin[1] + offset["y"])
        if placed != self.placed:
            self.placed = placed
            self.root.geometry("{}x{}+{}+{}".format(*placed))

    # Dragging (Windows only delivers these clicks while click-through is off)
    def on_press(self, event) -> None:
        self.drag = (event.x_root, event.y_root, self.root.winfo_x(), self.root.winfo_y())

    def on_drag(self, event) -> None:
        if self.drag:
            px, py, wx, wy = self.drag
            self.root.geometry(f"+{wx + event.x_root - px}+{wy + event.y_root - py}")

    def on_release(self, _event) -> None:
        if not self.drag:
            return
        self.drag = None
        self.root.update_idletasks()
        offset = {"x": self.root.winfo_x() - self.origin[0], "y": self.root.winfo_y() - self.origin[1]}
        self.state["config"]["offset"] = offset
        self.placed = None
        sys.stdout.write(json.dumps({"type": "moved", "offset": offset}) + "\n")
        sys.stdout.flush()

    # Drawing
    def font(self, px: float):
        size = max(9, round(px))
        if size not in self.fonts:
            self.fonts[size] = self.tkfont.Font(root=self.root, family=FONT, size=-size)
        return self.fonts[size]

    @staticmethod
    def fit(text: str, font, width: float) -> str:
        if font.measure(text) <= width:
            return text
        while text and font.measure(text + "…") > width:
            text = text[:-1]
        return text.rstrip(" ·") + "…"

    def command_parts(self, cmd: Command, style: str, em: float) -> List[Tuple[str, Any, float]]:
        """(kind, value, width) for every glyph in a command."""
        parts: List[Tuple[str, Any, float]] = []
        pill = self.font(em * 0.46)
        for p in cmd["pre"]:
            if p in ANGLES:
                parts.append(("arrow", p, em * 0.96))
            elif p == "n":
                parts.append(("star", p, em * 0.9))
            else:
                parts.append(("pill", p.upper(), pill.measure(p.upper()) + em * 0.42))
        buttons = cmd["buttons"]
        if buttons and style == "tekken":
            parts.append(("cluster", buttons, em))
        elif buttons:
            keyboard = style == "keyboard"
            caps = self.font(em * 0.56)
            for i, value in enumerate(button_keycaps(buttons, self.state.get("keybinds")) if keyboard else buttons):
                if parts or i:
                    parts.append(("plus", "+", em * 0.34))
                if keyboard:
                    parts.append(("key", value, max(em * 0.88, caps.measure(value) + em * 0.4)))
                else:
                    parts.append(("face", value, em * 0.94))
        for p in cmd["post"]:
            parts.append(("prop", p.upper(), pill.measure(p.upper()) + em * 0.42))
        return parts

    def layout(self, em: float, width: float, style: str) -> List[Tuple[list, float]]:
        """Lines of drawable entries. Wraps between route segments, or inside one only if it must."""
        gap, route = em * 0.2, em * 0.72
        lines: List[list] = [[]]
        x = 0.0
        first = True
        for seg in self.state["segments"]:
            commands = tokenize(seg["notation"])
            if not commands:
                continue
            seg_state, pips = shown_state(seg), hit_pips(seg)
            states = command_states(commands, seg_state, seg["done"])
            blocks = [(self.command_parts(cmd, style, em), state) for cmd, state in zip(commands, states)]
            sizes = [sum(part[2] for part in parts) for parts, _ in blocks]
            lead = 0.0 if first else route
            total = lead + sum(sizes) + gap * (len(sizes) - 1)
            if x and x + total > width and (total <= width or x + lead + sizes[0] > width):
                lines.append([])
                x = 0.0
            if not first:
                lines[-1].append(("route", x, route, seg_state))
                x += route
            start = x
            for i, ((parts, state), size) in enumerate(zip(blocks, sizes)):
                if i and x + size > width:
                    lines.append([])
                    x = start = 0.0
                lines[-1].append(("command", x, size, state, parts))
                x += size + gap
            x -= gap
            if pips:
                lines[-1].append(("pips", start, x - start, seg_state, pips))
            first = False
        return [(line, line[-1][1] + line[-1][2]) for line in lines if line]

    def draw_command(self, x: float, y: float, em: float, size: float, state: str, parts, style: str) -> None:
        c = self.canvas
        color = STATE_COLORS[state]
        if state in STATE_WELLS:
            pad = em * 0.05
            c.create_rectangle(x - pad, y - em * 0.08, x + size + pad, y + em * 1.08, fill=STATE_WELLS[state], width=0)
            c.create_rectangle(x - pad, y + em * 1.08, x + size + pad, y + em * 1.15, fill=color, width=0)
        px = round(em)
        cy = y + em / 2
        for kind, value, width in parts:
            mid = x + width / 2
            if kind == "arrow":
                angle = mirror(ANGLES[value], self.state["side"])
                c.create_image(mid, cy, image=self.glyphs.get(kind, angle, color, px))
            elif kind in ("star", "cluster"):
                c.create_image(mid, cy, image=self.glyphs.get(kind, value, color, px))
            elif kind == "face":
                c.create_image(mid, cy, image=self.glyphs.get(kind, (style, value), color, px))
                if style == "xbox":
                    c.create_text(mid, cy, text=XBOX_LETTERS[value], font=self.font(em * 0.6),
                                  fill=FACE_COLORS["xbox"][value])
            elif kind == "plus":
                c.create_text(mid, cy, text="+", font=self.font(em * 0.44), fill="#a4acbd")
            else:
                key = kind == "key"
                line = "#c4a4ff" if kind == "prop" else color
                inset, half = em * 0.06, em * (0.4 if key else 0.31)
                c.create_rectangle(x + inset, cy - half, x + width - inset, cy + half, fill="#1a1f2b", outline=line,
                                   width=max(1, round(em * 0.045)))
                c.create_text(mid, cy, text=value, font=self.font(em * (0.56 if key else 0.46)), fill=line)
            x += width

    def draw_pips(self, x: float, y: float, em: float, size: float, state: str, pips: Tuple[int, int]) -> None:
        """Dots on the underline of a segment, so they never make the card taller."""
        filled, hollow = pips
        r, step = max(2, round(em * 0.085)), em * 0.3
        left, cy = x + size / 2 - step * (filled + hollow - 1) / 2, y + em * 1.115
        for i in range(filled + hollow):
            cx, hit = left + step * i, i < filled
            self.canvas.create_oval(cx - r, cy - r, cx + r, cy + r, fill=HIT_GREEN if hit else CARD,
                                    outline=HIT_GREEN if hit else STATE_COLORS[state], width=max(1, round(em * 0.045)))

    def render(self, rect: Dict[str, int]) -> Tuple[int, int]:
        """Draws the strip and returns its size: one header line, the notation and a 3px bar."""
        state = self.state
        cfg = state["config"]
        style = cfg["buttonStyle"]
        rec = state.get("recording")
        recording = bool(rec and rec["active"])
        u = max(0.6, rect["height"] / 1080) * SCALES[cfg["scale"]]
        pad = 10 * u
        max_w = rect["width"] * (0.76 if cfg["position"].endswith("center") else 0.56)
        inner = min(1150 * u, max_w) - pad * 2
        c = self.canvas
        c.delete("all")
        if len(self.glyphs.cache) > 300:
            self.glyphs.cache.clear()

        # The biggest glyphs that keep the route on one line, or two smaller lines.
        for size in (34, 31, 28, 25, 21):
            em = size * u
            lines = self.layout(em, inner, style)
            if len(lines) == 1:
                break
        lines = visible_lines(lines)
        line_h = em * 1.28
        width = round(max((440 if rec else 340) * u, max((w for _, w in lines), default=0) + pad * 2))
        inner = width - pad * 2
        hero = 25 * u
        strip = max(44 * u, len(lines) * line_h)
        bar_h = max(2, round(3 * u))
        height = round(hero + strip + 2 * u) + bar_h

        accent = REC if recording else "#e11d48" if state["tone"] == "bad" else "#00d4ff"
        c.create_rectangle(0, 0, max(2, round((5 if recording else 3) * u)), height, fill=accent, width=0)

        # Header: PAUL · 2/3 on the left, 4H 72DMG on the right
        progress, status, mid = state["progress"], state["status"], 13 * u
        font = self.font(15 * u)
        x = pad
        labels = [(state["fighter"].upper(), "#ff5c7c"), (f" · {progress['done']}/{progress['total']}", "#7fe7ff")]
        if recording:
            # A drawn dot: the font has no 🔴
            c.create_oval(x, mid - 5 * u, x + 10 * u, mid + 5 * u, width=0, fill=REC)
            x += 15 * u
            seconds = rec["elapsedMs"] // 1000
            labels = [(f"REC {seconds // 60}:{seconds % 60:02d}", "#ff5c7c"), (" · " + state["fighter"].upper(), "#ffffff")]
            if rec["movesCount"]:
                labels.append((" · " + state["title"], "#a4acbd"))
        elif rec:
            labels = [(state["title"], TONES[state["tone"]])]
        for text, color in labels:
            c.create_text(x, mid, text=text, anchor="w", font=font, fill=color)
            x += font.measure(text)
        dot = 2.5 * u
        right = width - pad
        c.create_oval(right - dot * 2, mid - dot, right, mid + dot, width=0,
                      fill="#43eabd" if state["hud"]["synced"] else "#5a6275")
        right -= dot * 2 + 6 * u
        if recording:
            c.create_text(right, mid, text=rec["hint"], anchor="e", font=font, fill="#ffffff")
            right -= font.measure(rec["hint"]) + 10 * u
        if rec and not status:
            pass  # The label already says it all
        elif status:
            color = "#ffc53d" if state["hud"]["inCombo"] else TONES[state["tone"]]
            c.create_text(right, mid, text=self.fit(status, font, right - x - 8 * u), anchor="e", font=font, fill=color)
        else:
            small = self.font(9 * u)
            hint = "F7" if cfg["clickThrough"] else "ARRASTRA"
            c.create_text(right, mid, text=hint, anchor="e", font=small, fill="#6d7690")
            room = right - small.measure(hint) - x - 8 * u
            c.create_text(x, mid, text=self.fit(" · " + state["title"], font, room), anchor="w", font=font,
                          fill="#a4acbd")

        if recording and not lines:
            c.create_text(width / 2, hero + strip / 2, text=self.fit(state["title"], self.font(17 * u), inner),
                          font=self.font(17 * u), fill="#c3c9d6")

        # Notation
        top = hero + (strip - len(lines) * line_h) / 2 + em * 0.08
        for row, (line, line_w) in enumerate(lines):
            ox = pad + max(0.0, (inner - line_w) / 2)
            y = top + row * line_h
            for entry in line:
                if entry[0] == "command":
                    _, x, size, cmd_state, parts = entry
                    self.draw_command(ox + x, y, em, size, cmd_state, parts, style)
                    continue
                if entry[0] == "pips":
                    _, x, size, seg_state, pips = entry
                    self.draw_pips(ox + x, y, em, size, seg_state, pips)
                    continue
                _, x, _, seg_state = entry
                tint = "#6d7690" if seg_state == "pending" else STATE_COLORS[seg_state]
                for shift in (0.17, 0.35):
                    a, h, cy = ox + x + em * shift, em * 0.17, y + em / 2
                    c.create_line(a, cy - h, a + h, cy, a, cy + h, fill=tint, joinstyle="miter",
                                  width=max(1, round(em * 0.065)))

        # Progress along the bottom edge
        done = min(1.0, progress["done"] / max(1, progress["total"]))
        c.create_rectangle(0, height - bar_h, width, height, fill=REC if recording else "#232938", width=0)
        if done and not recording:
            c.create_rectangle(0, height - bar_h, width * done, height, fill="#43eabd" if done == 1 else "#00d4ff",
                               width=0)
        return width, height


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    else:
        Overlay().root.mainloop()
