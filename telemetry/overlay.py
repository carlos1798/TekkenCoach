"""
TekkenCoach In-Game Overlay (fair play)
- A standard Windows layered, topmost, no-activate window. It never opens, hooks or reads Tekken 8.
- server/index.ts drives it with newline-delimited JSON on stdin, and it exits when stdin closes.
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


def mirror(angle: int, side: str) -> int:
    return (180 - angle) % 360 if side == "p2" else angle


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
    if not all(checks):
        raise SystemExit(f"progress checks failed: {checks}")
    print("overlay self-test ok")


# --- Look ---------------------------------------------------------------------
KEY = "#010203"  # Painted outside the chamfered corners; Windows makes it transparent
CARD = "#0b0e16"
STATE_COLORS = {"matched": "#43eabd", "current": "#00d4ff", "pending": "#ffffff", "dropped": "#ff4d6d"}
STATE_WELLS = {"matched": "#0d2520", "current": "#0a2836", "dropped": "#2c121b"}
TONES = {"ok": "#43eabd", "bad": "#ff8ea1", "live": "#7fe7ff", "info": "#c3c9d6"}
FONT = "Bahnschrift SemiBold Condensed"
SCALES = {"sm": 0.8, "md": 1.0, "lg": 1.25}
KEYCAPS = {"1": "U", "2": "I", "3": "J", "4": "K", "12": "O", "34": "L", "23": "H", "14": "P"}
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
GWL_EXSTYLE = -20
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_LAYERED = 0x00080000
WS_EX_NOACTIVATE = 0x08000000
HWND_TOPMOST = -1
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
        self.user32 = u32

        self.tkfont = tkfont
        self.fonts: Dict[int, Any] = {}
        self.glyphs = Glyphs()
        self.inbox: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
        self.state: Optional[Dict[str, Any]] = None
        self.shown = False
        self.origin = (0, 0)  # Preset position, before the user's own offset
        self.drag: Optional[Tuple[int, int, int, int]] = None
        self.bar = 0.0
        self.bar_target = 0.0
        self.bar_box = (0.0, 0.0, 0.0, 0.0)

        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title("TekkenCoach Overlay")
        self.root.overrideredirect(True)
        self.root.attributes("-toolwindow", True, "-topmost", True, "-transparentcolor", KEY, "-alpha", 0.0)
        self.canvas = tk.Canvas(self.root, bg=KEY, highlightthickness=0, bd=0)
        self.canvas.pack(fill="both", expand=True)
        self.canvas.bind("<Button-1>", self.on_press)
        self.canvas.bind("<B1-Motion>", self.on_drag)
        self.canvas.bind("<ButtonRelease-1>", self.on_release)
        self.root.update_idletasks()
        self.hwnd = u32.GetAncestor(self.root.winfo_id(), 2)  # GA_ROOT: Tk's wrapper window
        self.apply_styles(True)
        self.root.deiconify()  # Lets Tk map its window once, fully transparent and unable to take focus
        self.root.update_idletasks()
        u32.ShowWindow(self.hwnd, SW_HIDE)

        threading.Thread(target=self.read_stdin, daemon=True).start()
        self.root.after(0, self.tick)
        self.root.after(1000, self.keep_on_top)

    def read_stdin(self) -> None:
        for raw in sys.stdin.buffer:  # Bytes, so the console code page never mangles accents
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("type") == "state":
                self.inbox.put(msg)
        self.inbox.put(None)

    def apply_styles(self, click_through: bool) -> None:
        style = self.user32.GetWindowLongPtrW(self.hwnd, GWL_EXSTYLE)
        wanted = (style | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~WS_EX_APPWINDOW
        wanted = wanted | WS_EX_TRANSPARENT if click_through else wanted & ~WS_EX_TRANSPARENT
        if wanted != style:
            self.user32.SetWindowLongPtrW(self.hwnd, GWL_EXSTYLE, wanted)

    def raise_window(self) -> None:
        self.user32.SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_ORDER_ONLY)

    def keep_on_top(self) -> None:
        # Tekken 8 can reorder windows when it changes display mode.
        if self.shown:
            self.raise_window()
        self.root.after(1000, self.keep_on_top)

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
        if self.shown and abs(self.bar - self.bar_target) > 0.001:
            self.bar += (self.bar_target - self.bar) * 0.22
            self.place_bar()
        self.root.after(15, self.tick)

    def refresh(self) -> None:
        cfg = self.state["config"]
        visible = cfg["visible"] and (not cfg["autoHideOutsidePractice"] or self.state["hud"]["synced"])
        if visible:
            self.render()
            self.root.attributes("-alpha", cfg["opacity"])
            self.root.update_idletasks()
            self.apply_styles(cfg["clickThrough"])  # Tk rewrites the extended style along with -alpha
            self.canvas.configure(cursor="" if cfg["clickThrough"] else "fleur")
        if visible != self.shown:
            self.shown = visible
            self.user32.ShowWindow(self.hwnd, SW_SHOWNOACTIVATE if visible else SW_HIDE)
            if visible:
                self.raise_window()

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

    def chamfer(self, x1, y1, x2, y2, cut, **kw) -> None:
        self.canvas.create_polygon(x1, y1, x2 - cut, y1, x2, y1 + cut, x2, y2, x1 + cut, y2, x1, y2 - cut, **kw)

    def badge(self, right: float, y: float, h: float, text: str, color: str, fill: str) -> float:
        font = self.font(h * 0.68)
        left = right - font.measure(text) - h * 0.8
        self.chamfer(left, y, right, y + h, h * 0.25, fill=fill, outline=color)
        self.canvas.create_text((left + right) / 2, y + h / 2, text=text, font=font, fill=color)
        return left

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
            chord = [buttons] if style == "keyboard" and buttons in KEYCAPS else list(buttons)
            for i, b in enumerate(chord):
                if parts or i:
                    parts.append(("plus", "+", em * 0.34))
                parts.append(("key", KEYCAPS[b], em * 0.88) if style == "keyboard" else ("face", b, em * 0.94))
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
            states = command_states(commands, seg["state"], seg["done"])
            blocks = [(self.command_parts(cmd, style, em), state) for cmd, state in zip(commands, states)]
            sizes = [sum(part[2] for part in parts) for parts, _ in blocks]
            lead = 0.0 if first else route
            total = lead + sum(sizes) + gap * (len(sizes) - 1)
            if x and x + total > width and (total <= width or x + lead + sizes[0] > width):
                lines.append([])
                x = 0.0
            if not first:
                lines[-1].append(("route", x, route, seg["state"]))
                x += route
            for i, ((parts, state), size) in enumerate(zip(blocks, sizes)):
                if i and x + size > width:
                    lines.append([])
                    x = 0.0
                lines[-1].append(("command", x, size, state, parts))
                x += size + gap
            x -= gap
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

    def place_bar(self) -> None:
        x1, y1, x2, y2 = self.bar_box
        self.canvas.coords("bar", x1, y1, x1 + (x2 - x1) * self.bar, y2)
        self.canvas.itemconfigure("bar", state="normal" if self.bar > 0.002 else "hidden")

    def render(self) -> None:
        state = self.state
        cfg = state["config"]
        rect = state["winRect"] or {
            "left": 0, "top": 0,
            "width": self.user32.GetSystemMetrics(0), "height": self.user32.GetSystemMetrics(1),
        }
        u = max(0.45, rect["height"] / 1080) * SCALES[cfg["scale"]]
        width = round(min(720 * u, rect["width"] * 0.94))
        pad = 18 * u
        inner = width - pad * 2
        style = cfg["buttonStyle"]
        c = self.canvas
        c.delete("all")
        if len(self.glyphs.cache) > 300:
            self.glyphs.cache.clear()

        # The biggest glyphs that fit in two lines. Imported prose routes are cut at three.
        em = 50 * u
        lines = self.layout(em, inner, style)
        while len(lines) > 2 and em > 25 * u:
            em *= 0.92
            lines = self.layout(em, inner, style)
        lines = lines[:3]
        line_h = em * 1.34

        top = 12 * u
        strip = 26 * u
        hero = top + strip + 14 * u
        bar_y = hero + max(1, len(lines)) * line_h + 4 * u
        text_y = bar_y + 24 * u
        height = round(text_y + 17 * u)

        border = "#e11d48" if state["tone"] == "bad" else "#00d4ff"
        edge = max(1, round(1.6 * u))
        self.chamfer(0, 0, width - 1, height - 1, 16 * u, fill=border)
        self.chamfer(edge, edge, width - 1 - edge, height - 1 - edge, 16 * u, fill=CARD)
        c.create_rectangle(edge, edge, width * 0.24, edge + 3 * u, fill="#e11d48", width=0)

        # Top strip
        hud, progress = state["hud"], state["progress"]
        right = width - pad
        if hud["inCombo"]:
            right = self.badge(right, top, strip, f"{hud['hits']} HITS · {hud['damage']} DMG", "#ffc53d", "#2a2110")
        elif hud["synced"]:
            right = self.badge(right, top, strip, "HUD LIVE", "#43eabd", "#0c241f")
        else:
            right = self.badge(right, top, strip, "SIN HUD", "#8a93a6", "#151a25")
        right = self.badge(right - 6 * u, top, strip, f"{progress['done']}/{progress['total']} {progress['label']}",
                           "#7fe7ff", "#0a2230")
        title = self.font(20 * u)
        mid = top + strip / 2
        name = state["fighter"].upper()
        c.create_text(pad, mid, text=name, anchor="w", font=title, fill="#ff5c7c")
        tx = pad + title.measure(name) + 6 * u
        c.create_text(tx, mid, text=self.fit("· " + state["title"], title, right - tx - 10 * u), anchor="w",
                      font=title, fill="#f7f8fb")

        # Notation
        for row, (line, line_w) in enumerate(lines):
            ox = pad + max(0.0, (inner - line_w) / 2)
            y = hero + row * line_h
            for entry in line:
                if entry[0] == "command":
                    _, x, size, cmd_state, parts = entry
                    self.draw_command(ox + x, y, em, size, cmd_state, parts, style)
                    continue
                _, x, _, seg_state = entry
                tint = "#6d7690" if seg_state == "pending" else STATE_COLORS[seg_state]
                for shift in (0.17, 0.35):
                    a, h, cy = ox + x + em * shift, em * 0.17, y + em / 2
                    c.create_line(a, cy - h, a + h, cy, a, cy + h, fill=tint, joinstyle="miter",
                                  width=max(2, round(em * 0.065)))

        # Progress
        self.bar_target = min(1.0, progress["done"] / max(1, progress["total"]))
        self.bar = min(self.bar, self.bar_target)  # Resets and new steps snap; only gains animate
        self.bar_box = (pad, bar_y, width - pad, bar_y + 6 * u)
        c.create_rectangle(*self.bar_box, fill="#232938", width=0)
        c.create_rectangle(*self.bar_box, fill="#43eabd" if self.bar_target == 1 else "#00d4ff", width=0, tags="bar")
        self.place_bar()
        for i in range(1, progress["total"]):
            x = pad + inner * i / progress["total"]
            c.create_line(x, bar_y, x, bar_y + 6 * u, fill=CARD, width=max(1, round(2 * u)))

        # Status and hotkeys
        small = self.font(13 * u)
        keys = "F7 Overlay · F8 Reset · F10 Siguiente" if cfg["clickThrough"] else "Arrastra para mover · F7 Ocultar"
        c.create_text(width - pad, text_y, text=keys, anchor="e", font=small, fill="#858fa5")
        status = self.font(16 * u)
        room = inner - small.measure(keys) - 16 * u
        c.create_text(pad, text_y, text=self.fit(state["status"], status, room), anchor="w", font=status,
                      fill=TONES[state["tone"]])

        # Position: below the health bars, or above the bottom edge and away from Attack Info
        vertical, horizontal = cfg["position"].split("-")
        spare = rect["width"] - width
        x = rect["left"] + (spare / 2 if horizontal == "center" else spare - rect["width"] * 0.02)
        y = rect["top"] + (rect["height"] * 0.135 if vertical == "top" else rect["height"] * 0.96 - height)
        self.origin = (round(x), round(y))
        geometry = f"{width}x{height}"
        if not self.drag:
            offset = cfg["offset"] or {"x": 0, "y": 0}
            geometry += f"+{self.origin[0] + offset['x']}+{self.origin[1] + offset['y']}"
        self.root.geometry(geometry)


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    else:
        Overlay().root.mainloop()
