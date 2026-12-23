"""
TekkenCoach Fair-Play Windows Telemetry Bridge
- Reads global XInput controller state (60Hz) via xinput1_4.dll even when Tekken 8 is focused.
- Detects Tekken 8 window bounds via Win32 user32 (NO memory reading, NO DLL injection).
- Captures Practice/Replay screenshots on demand via PIL.ImageGrab for Codex multimodal coaching.
"""

import ctypes
import ctypes.wintypes as wintypes
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

try:
    from PIL import Image, ImageGrab
    import numpy as np
    HAS_CAPTURE = True
except Exception:
    HAS_CAPTURE = False

try:
    from practice_setup import run_practice_auto_setup, run_practice_punishment_training, run_practice_quick_restart
    HAS_PRACTICE_SETUP = True
except Exception:
    try:
        from telemetry.practice_setup import run_practice_auto_setup, run_practice_punishment_training, run_practice_quick_restart
        HAS_PRACTICE_SETUP = True
    except Exception:
        HAS_PRACTICE_SETUP = False

# The server sets this. An installed app cannot count on writing next to its own files.
CACHE_DIR = os.environ.get("TEKKENCOACH_DATA_DIR") or os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".cache"))

class OcrWorker:
    """
    Owns the WinRT OCR process: one image path in, one JSON line out. Every wait is bounded. A worker that
    died or hung is killed and replaced on a later request, waiting longer after each failure in a row.
    """
    START_TIMEOUT = 20.0  # A cold PowerShell start on a busy PC
    READ_TIMEOUT = 6.0
    MAX_BACKOFF = 30.0

    def __init__(self, command: List[str]) -> None:
        self.command = command
        self.lock = threading.Lock()
        self.proc: Optional[subprocess.Popen] = None
        self.replies: "queue.Queue[Optional[str]]" = queue.Queue()
        self.failures = 0
        self.retry_at = 0.0

    def warm_up(self) -> None:
        with self.lock:
            self._ensure()

    def read(self, img_path: str) -> List[Dict[str, Any]]:
        """OCR lines of an image, or none when the worker cannot answer now."""
        with self.lock:
            if not self._ensure():
                return []
            try:
                self.proc.stdin.write(img_path + "\n")
                self.proc.stdin.flush()
                reply = json.loads(self._next_line(self.READ_TIMEOUT))
            except (OSError, ValueError, queue.Empty):
                self._fail()  # Also drops a late answer, which would belong to the wrong image
                return []
            self.failures = 0
            return (reply.get("lines") or []) if reply.get("ok") else []

    def _ensure(self) -> bool:
        if self.proc and self.proc.poll() is None:
            return True
        if self.proc:
            self._fail()  # It died while idle
        if time.monotonic() < self.retry_at:
            return False
        try:
            self.proc = subprocess.Popen(
                self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                text=True, encoding="utf-8", creationflags=0x08000000,  # CREATE_NO_WINDOW
            )
            self.replies = queue.Queue()
            threading.Thread(target=self._pump, args=(self.proc, self.replies), daemon=True).start()
            if "ready" in self._next_line(self.START_TIMEOUT):
                return True
        except (OSError, queue.Empty):
            pass
        self._fail()
        return False

    @staticmethod
    def _pump(proc: subprocess.Popen, replies: "queue.Queue[Optional[str]]") -> None:
        try:
            with proc.stdout:
                for line in proc.stdout:
                    replies.put(line)
        except (OSError, ValueError):
            pass
        replies.put(None)

    def _next_line(self, timeout: float) -> str:
        line = self.replies.get(timeout=timeout)
        if line is None:
            raise OSError("OCR worker exited")
        return line

    def _fail(self) -> None:
        if self.proc:
            try:
                self.proc.kill()
                self.proc.wait(2)
                self.proc.stdin.close()
            except (OSError, subprocess.TimeoutExpired):
                pass
            self.proc = None
        self.failures += 1
        self.retry_at = time.monotonic() + min(self.MAX_BACKOFF, 2.0 ** min(self.failures - 1, 10))


ocr_worker = OcrWorker([
    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "ocr_worker.ps1"),
])


def run_shared_ocr(img_path: str) -> List[Dict[str, Any]]:
    return ocr_worker.read(img_path)


# --- XInput structs ---
class XINPUT_GAMEPAD(ctypes.Structure):
    _fields_ = [
        ("wButtons", ctypes.c_ushort),
        ("bLeftTrigger", ctypes.c_ubyte),
        ("bRightTrigger", ctypes.c_ubyte),
        ("sThumbLX", ctypes.c_short),
        ("sThumbLY", ctypes.c_short),
        ("sThumbRX", ctypes.c_short),
        ("sThumbRY", ctypes.c_short),
    ]


class XINPUT_STATE(ctypes.Structure):
    _fields_ = [
        ("dwPacketNumber", ctypes.c_uint),
        ("Gamepad", XINPUT_GAMEPAD),
    ]


# XInput button bitmasks
DPAD_UP = 0x0001
DPAD_DOWN = 0x0002
DPAD_LEFT = 0x0004
DPAD_RIGHT = 0x0008
LEFT_SHOULDER = 0x0100
RIGHT_SHOULDER = 0x0200
BTN_A = 0x1000  # Tekken 3 (Left Kick)
BTN_B = 0x2000  # Tekken 4 (Right Kick)
BTN_X = 0x4000  # Tekken 1 (Left Punch)
BTN_Y = 0x8000  # Tekken 2 (Right Punch)

ERROR_SUCCESS = 0


def load_xinput():
    for dll_name in ("xinput1_4", "xinput1_3", "xinput9_1_0"):
        try:
            lib = ctypes.windll.LoadLibrary(dll_name)
            lib.XInputGetState.argtypes = [ctypes.c_uint, ctypes.POINTER(XINPUT_STATE)]
            lib.XInputGetState.restype = ctypes.c_uint
            return lib
        except OSError:
            continue
    return None


# --- Win32 window detection (read-only metadata, zero memory access) ---
user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
winmm = ctypes.windll.winmm
EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class JOYINFOEX(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("dwXpos", wintypes.DWORD),
        ("dwYpos", wintypes.DWORD),
        ("dwZpos", wintypes.DWORD),
        ("dwRpos", wintypes.DWORD),
        ("dwUpos", wintypes.DWORD),
        ("dwVpos", wintypes.DWORD),
        ("dwButtons", wintypes.DWORD),
        ("dwButtonNumber", wintypes.DWORD),
        ("dwPOV", wintypes.DWORD),
        ("dwReserved1", wintypes.DWORD),
        ("dwReserved2", wintypes.DWORD),
    ]


JOY_RETURNALL = 0x000000FF


def get_window_process_name(hwnd) -> str:
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not pid.value:
        return ""
    hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not hproc:
        return ""
    try:
        buf_len = wintypes.DWORD(512)
        buf = ctypes.create_unicode_buffer(512)
        if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(buf_len)):
            return os.path.basename(buf.value).lower()
    finally:
        kernel32.CloseHandle(hproc)
    return ""


def is_tekken8_window(hwnd, title: str) -> bool:
    proc_name = get_window_process_name(hwnd)
    if proc_name == "polaris-win64-shipping.exe":
        return True
    normalized = title.replace("\u2122", "").replace(" ", "").strip().upper()
    return normalized == "TEKKEN8"


BROWSERS = {"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "zen.exe",
            "arc.exe", "chromium.exe", "librewolf.exe", "waterfox.exe"}


def is_coach_window(process: str, title: str) -> bool:
    """The desktop app, or a browser showing the TekkenCoach page (its <title> starts with the app's name)."""
    return process == "tekkencoach.exe" or (
        process in BROWSERS and re.match(r"TekkenCoach\s+[\u2014\u2013-]", title) is not None)


def is_hotkey_context() -> bool:
    """Hotkeys only belong to us while Tekken 8 or TekkenCoach is in the foreground."""
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return False
    buff = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(hwnd, buff, 512)
    title = buff.value.strip()
    return is_tekken8_window(hwnd, title) or is_coach_window(get_window_process_name(hwnd), title)


NO_TEKKEN = {"ok": False, "error": "Tekken 8 no detectado.", "errorCode": "tekken_not_detected"}


# F6 = Record combo, F7 = Overlay, F8 = Reset, F9 = Capture & Luna Vision, F10 = Next
HOTKEYS = {"F6": 0x75, "F7": 0x76, "F8": 0x77, "F9": 0x78, "F10": 0x79}


def hotkey_message(name: str) -> Optional[Dict[str, Any]]:
    """What a fresh press of F6-F10 means now: nothing in other apps, and no F9 without a game to capture."""
    if not is_hotkey_context():
        return None
    if name == "F9" and not find_tekken_window()["detected"]:
        return {"type": "hotkey_rejected", "key": name, **NO_TEKKEN}
    return {"type": "hotkey", "key": name}


def find_tekken_window() -> Dict[str, Any]:
    found: Dict[str, Any] = {
        "detected": False,
        "hwnd": 0,
        "title": "",
        "focused": False,
        "rect": None,
        "hudCue": "unknown",
    }
    fg_hwnd = user32.GetForegroundWindow()

    def callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buff = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buff, length + 1)
        title = buff.value.strip()
        if is_tekken8_window(hwnd, title):
            rect = RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                width = max(0, rect.right - rect.left)
                height = max(0, rect.bottom - rect.top)
                if width >= 320 and height >= 200:
                    found["detected"] = True
                    found["hwnd"] = int(hwnd)
                    found["title"] = title
                    found["focused"] = (hwnd == fg_hwnd)
                    found["rect"] = {
                        "left": int(rect.left),
                        "top": int(rect.top),
                        "width": int(width),
                        "height": int(height),
                    }
                    return False
        return True

    user32.EnumWindows(EnumWindowsProc(callback), 0)
    return found


DEFAULT_KEYBINDS = {
    "up": "KeyW",
    "down": "KeyS",
    "left": "KeyA",
    "right": "KeyD",
    "b1": "KeyU",
    "b2": "KeyI",
    "b3": "KeyJ",
    "b4": "KeyK",
    "b12": "KeyO",
    "b34": "KeyL",
    "b23": "KeyH",
    "b14": "KeyP",
}


def code_to_vks(code: str, allow_numlock_off: bool = True) -> List[int]:
    """
    Maps a DOM KeyboardEvent.code (e.g. 'Numpad8', 'Digit2', 'KeyI') to Windows VK code(s).
    For Numpad keys, also includes the NumLock-OFF VK code when WASD is used for movement
    so Numpad ALWAYS works whether NumLock is ON or OFF!
    """
    if not code:
        return []
    if code.startswith("Key") and len(code) == 4:
        return [ord(code[3].upper())]
    if code.startswith("Digit") and len(code) == 6:
        return [ord(code[5])]
    numpad_numlock_off = {
        "Numpad0": 0x2D,  # VK_INSERT
        "Numpad1": 0x23,  # VK_END
        "Numpad2": 0x28,  # VK_DOWN
        "Numpad3": 0x22,  # VK_NEXT (PgDn)
        "Numpad4": 0x25,  # VK_LEFT
        "Numpad5": 0x0C,  # VK_CLEAR
        "Numpad6": 0x27,  # VK_RIGHT
        "Numpad7": 0x24,  # VK_HOME
        "Numpad8": 0x26,  # VK_UP
        "Numpad9": 0x21,  # VK_PRIOR (PgUp)
    }
    if code.startswith("Numpad") and len(code) == 7 and code[6].isdigit():
        vks = [0x60 + int(code[6])]
        if allow_numlock_off and code in numpad_numlock_off:
            vks.append(numpad_numlock_off[code])
        return vks
    special = {
        "ArrowUp": 0x26,
        "ArrowDown": 0x28,
        "ArrowLeft": 0x25,
        "ArrowRight": 0x27,
        "Space": 0x20,
        "ShiftLeft": 0xA0,
        "ShiftRight": 0xA1,
        "ControlLeft": 0xA2,
        "ControlRight": 0xA3,
        "Semicolon": 0xBA,
        "Comma": 0xBC,
        "Period": 0xBE,
        "Slash": 0xBF,
        "BracketLeft": 0xDB,
        "BracketRight": 0xDD,
        "NumpadAdd": 0x6B,
        "NumpadSubtract": 0x6D,
        "NumpadMultiply": 0x6A,
        "NumpadDivide": 0x6F,
        "NumpadDecimal": 0x6E,
        "NumpadEnter": 0x0D,
    }
    vk = special.get(code)
    return [vk] if vk is not None else []


# Safe diagnostic scanner for unmapped number/numpad keys pressed while Tekken 8 is focused
NUMBER_PROBE_VKS: List[Tuple[int, str]] = [
    (0x31, "Digit1"), (0x32, "Digit2"), (0x33, "Digit3"), (0x34, "Digit4"),
    (0x35, "Digit5"), (0x36, "Digit6"),
    (0x60, "Numpad0"), (0x61, "Numpad1"), (0x62, "Numpad2"), (0x63, "Numpad3"),
    (0x64, "Numpad4"), (0x65, "Numpad5"), (0x66, "Numpad6"), (0x67, "Numpad7"),
    (0x68, "Numpad8"), (0x69, "Numpad9"),
    (0x6A, "NumpadMultiply"), (0x6B, "NumpadAdd"), (0x6D, "NumpadSubtract"),
    (0x6E, "NumpadDecimal"), (0x6F, "NumpadDivide"),
]


def poll_keyboard_in_tekken(side: str, keybinds: Dict[str, str]) -> Tuple[str, List[str], Optional[str]]:
    """
    Reads Tekken 8 PC keyboard controls ONLY when Tekken 8 is the active foreground window.
    - Respects custom user keybinds (WASD, Arrows, Letters, Numpad with NumLock ON or OFF, top-row Digits).
    - Also detects unmapped Numpad/Digit keys so the UI can offer a 1-click preset match!
    """
    def any_down(vks: List[int]) -> bool:
        return any(bool(user32.GetAsyncKeyState(vk) & 0x8000) for vk in vks)

    up_code = keybinds.get("up", "KeyW")
    dn_code = keybinds.get("down", "KeyS")
    lt_code = keybinds.get("left", "KeyA")
    rt_code = keybinds.get("right", "KeyD")
    using_wasd = not any(c.startswith("Arrow") for c in (up_code, dn_code, lt_code, rt_code))

    up = any_down(code_to_vks(up_code, False))
    dn = any_down(code_to_vks(dn_code, False))
    lt = any_down(code_to_vks(lt_code, False))
    rt = any_down(code_to_vks(rt_code, False))

    if up and dn:
        up = dn = False
    if lt and rt:
        lt = rt = False

    fwd = rt if side == "p1" else lt
    back = lt if side == "p1" else rt

    direction = "n"
    if up and fwd:
        direction = "uf"
    elif up and back:
        direction = "ub"
    elif dn and fwd:
        direction = "df"
    elif dn and back:
        direction = "db"
    elif up:
        direction = "u"
    elif dn:
        direction = "d"
    elif fwd:
        direction = "f"
    elif back:
        direction = "b"

    btns = set()
    used_vks = set()
    slot_map = [
        ("b1", ["1"], "KeyU"),
        ("b2", ["2"], "KeyI"),
        ("b3", ["3"], "KeyJ"),
        ("b4", ["4"], "KeyK"),
        ("b12", ["1", "2"], "KeyO"),
        ("b34", ["3", "4"], "KeyL"),
        ("b23", ["2", "3"], "KeyH"),
        ("b14", ["1", "4"], "KeyP"),
    ]
    for slot, out_btns, default_code in slot_map:
        vks = code_to_vks(keybinds.get(slot, default_code), allow_numlock_off=using_wasd)
        used_vks.update(vks)
        if any_down(vks):
            btns.update(out_btns)

    # Also support top-row 1/2/3/4 AND Numpad 4/5/1/2 simultaneously ONLY when default UIJK is active
    using_default_uijk = (
        keybinds.get("b1", "KeyU") == "KeyU"
        and keybinds.get("b2", "KeyI") == "KeyI"
        and keybinds.get("b3", "KeyJ") == "KeyJ"
        and keybinds.get("b4", "KeyK") == "KeyK"
    )
    if using_default_uijk:
        # Top-row 1=1, 2=2, 3=3, 4=4
        for vk, b in ((0x31, "1"), (0x32, "2"), (0x33, "3"), (0x34, "4")):
            used_vks.add(vk)
            if user32.GetAsyncKeyState(vk) & 0x8000:
                btns.add(b)
        # Numpad 4/5/1/2 + 6/3/0/+
        for code, out_btns in (
            ("Numpad4", ["1"]), ("Numpad5", ["2"]), ("Numpad1", ["3"]), ("Numpad2", ["4"]),
            ("Numpad6", ["1", "2"]), ("Numpad3", ["3", "4"]), ("Numpad0", ["2", "3"]), ("NumpadAdd", ["1", "4"]),
        ):
            vks = code_to_vks(code, allow_numlock_off=using_wasd)
            used_vks.update(vks)
            if any_down(vks):
                btns.update(out_btns)

    # Detect if user pressed an unmapped Numpad/Digit key (e.g. Numpad7, Numpad8, Numpad9)
    unmapped_code: Optional[str] = None
    if not btns:
        for vk, code_name in NUMBER_PROBE_VKS:
            if vk not in used_vks and (user32.GetAsyncKeyState(vk) & 0x8000):
                unmapped_code = code_name
                break

    return (direction, sorted(btns), unmapped_code)


def poll_winmm_joystick(side: str) -> Tuple[bool, Optional[int], str, List[str]]:
    """
    Fallback for DirectInput / DualSense / DualShock / generic USB arcade sticks via winmm.dll.
    """
    info = JOYINFOEX()
    info.dwSize = ctypes.sizeof(JOYINFOEX)
    info.dwFlags = JOY_RETURNALL
    for idx in range(4):
        if winmm.joyGetPosEx(idx, ctypes.byref(info)) == 0:
            up = dn = lt = rt = False
            pov = info.dwPOV
            if pov != 0xFFFF and pov <= 35999:
                if pov in (0, 4500, 31500):
                    up = True
                if pov in (13500, 18000, 22500):
                    dn = True
                if pov in (4500, 9000, 13500):
                    rt = True
                if pov in (22500, 27000, 31500):
                    lt = True
            else:
                if info.dwYpos < 16000:
                    up = True
                elif info.dwYpos > 49000:
                    dn = True
                if info.dwXpos < 16000:
                    lt = True
                elif info.dwXpos > 49000:
                    rt = True

            fwd = rt if side == "p1" else lt
            back = lt if side == "p1" else rt
            direction = "n"
            if up and fwd:
                direction = "uf"
            elif up and back:
                direction = "ub"
            elif dn and fwd:
                direction = "df"
            elif dn and back:
                direction = "db"
            elif up:
                direction = "u"
            elif dn:
                direction = "d"
            elif fwd:
                direction = "f"
            elif back:
                direction = "b"

            # Common DualSense/PS4 DirectInput layout: bit0=Square(1), bit1=Cross(3), bit2=Circle(4), bit3=Triangle(2)
            bmask = info.dwButtons
            btns = set()
            if bmask & (1 << 0):
                btns.add("1")
            if bmask & (1 << 3):
                btns.add("2")
            if bmask & (1 << 1):
                btns.add("3")
            if bmask & (1 << 2):
                btns.add("4")
            if bmask & (1 << 4):  # L1 -> 1+2
                btns.update(["1", "2"])
            if bmask & (1 << 5):  # R1 -> 2+3
                btns.update(["2", "3"])
            if bmask & (1 << 6):  # L2 -> 3+4
                btns.update(["3", "4"])
            if bmask & (1 << 7):  # R2 -> 1+4
                btns.update(["1", "4"])
            return (True, idx, direction, sorted(btns))
    return (False, None, "n", [])


Reading = Tuple[str, Tuple[str, ...]]
NEUTRAL: Reading = ("n", ())


class InputArbiter:
    """
    Follows the device the player is using: the last one with a new press. A pad lying on the desk, or a
    device merely returning to neutral, never takes over.
    """

    def __init__(self) -> None:
        self.active: Optional[str] = None
        self.last: Dict[str, Reading] = {}

    def update(self, readings: Dict[str, Reading]) -> Optional[str]:
        """`readings` holds every device available now. Returns the one to follow."""
        pressed = [source for source, reading in readings.items()
                   if reading != NEUTRAL and reading != self.last.get(source, NEUTRAL)]
        self.last = dict(readings)
        if self.active not in readings:
            self.active = next(iter(readings), None)
        if pressed and self.active not in pressed:
            self.active = pressed[0]
        return self.active


def decode_direction(gp: XINPUT_GAMEPAD, side: str) -> str:
    btns = gp.wButtons
    up = bool(btns & DPAD_UP)
    down = bool(btns & DPAD_DOWN)
    left = bool(btns & DPAD_LEFT)
    right = bool(btns & DPAD_RIGHT)

    # Also read left analog stick if D-pad is neutral
    if not (up or down or left or right):
        deadzone = 14000
        if gp.sThumbLY > deadzone:
            up = True
        elif gp.sThumbLY < -deadzone:
            down = True
        if gp.sThumbLX > deadzone:
            right = True
        elif gp.sThumbLX < -deadzone:
            left = True

    # Cancel SOCD cleanly
    if up and down:
        up = down = False
    if left and right:
        left = right = False

    forward = right if side == "p1" else left
    back = left if side == "p1" else right

    if up and forward:
        return "uf"
    if up and back:
        return "ub"
    if down and forward:
        return "df"
    if down and back:
        return "db"
    if up:
        return "u"
    if down:
        return "d"
    if forward:
        return "f"
    if back:
        return "b"
    return "n"


def decode_buttons(gp: XINPUT_GAMEPAD) -> List[str]:
    btns = gp.wButtons
    pressed = set()
    if btns & BTN_X:
        pressed.add("1")
    if btns & BTN_Y:
        pressed.add("2")
    if btns & BTN_A:
        pressed.add("3")
    if btns & BTN_B:
        pressed.add("4")
    # Default Tekken 8 shoulder bindings
    if btns & LEFT_SHOULDER:
        pressed.update(["1", "2"])
    if btns & RIGHT_SHOULDER:
        pressed.update(["2", "3"])
    if gp.bLeftTrigger > 120:
        pressed.update(["3", "4"])
    if gp.bRightTrigger > 120:
        pressed.update(["1", "4"])
    return sorted(pressed)


def analyze_practice_hud_cue(img) -> Tuple[str, str]:
    """
    Lightweight non-invasive heuristic on the Practice Mode lower frame-bar region.
    Returns (hudCue, hexColor).
    """
    try:
        arr = np.asarray(img.convert("RGB"))
        h, w, _ = arr.shape
        # Tekken 8 Practice Mode frame data strip sits near bottom-left/bottom-center (~82-92% height)
        roi = arr[int(h * 0.80):int(h * 0.93), int(w * 0.12):int(w * 0.48)]
        if roi.size == 0:
            return ("unknown", "#64748b")
        r = roi[:, :, 0].astype(np.float32)
        g = roi[:, :, 1].astype(np.float32)
        b = roi[:, :, 2].astype(np.float32)

        blue_mask = (b > 150) & (b > r * 1.4) & (g > 80)
        red_mask = (r > 170) & (r > b * 1.5) & (r > g * 1.35)
        blue_ratio = float(np.mean(blue_mask))
        red_ratio = float(np.mean(red_mask))

        if blue_ratio > 0.03 and blue_ratio > red_ratio:
            return ("plus_frame", "#38bdf8")
        if red_ratio > 0.04 and red_ratio > blue_ratio:
            return ("minus_frame", "#f43f5e")
        return ("neutral", "#94a3b8")
    except Exception:
        return ("unknown", "#64748b")


def capture_screen(out_path: str, win_info: Dict[str, Any]) -> Dict[str, Any]:
    if not HAS_CAPTURE:
        return {"ok": False, "error": "PIL/numpy unavailable for screen capture"}
    if not win_info.get("detected") or not win_info.get("rect"):
        return dict(NO_TEKKEN)  # Never fall back to the desktop: this image goes to an AI service
    try:
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        r = win_info["rect"]
        bbox = (r["left"], r["top"], r["left"] + r["width"], r["top"] + r["height"])
        img = ImageGrab.grab(bbox=bbox, all_screens=True)
        # Downscale gently if > 1600px wide so Codex vision runs fast & sharp
        if img.width > 1600:
            ratio = 1600 / float(img.width)
            img = img.resize((1600, int(img.height * ratio)))
        img.save(out_path, format="PNG")
        hud_cue, color = analyze_practice_hud_cue(img)
        return {
            "ok": True,
            "path": out_path,
            "width": img.width,
            "height": img.height,
            "capturedWindow": win_info.get("title"),
            "hudCue": hud_cue,
            "practiceBarColor": color,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


# Word stems of the Attack Info labels, compared without spaces because WinRT OCR puts one between
# every Japanese character. A missing or misread label is not fatal: see looks_like_attack_info.
HUD_LABEL_STEMS = (
    "damage", "hitpropert", "startup", "advantage", "frame", "status", "distance",  # English
    "daño", "dano", "propiedad", "ventaja", "estado", "distancia",  # Spanish
    "propriedade", "vantagem", "quadro", "distância",  # Portuguese (dano, estado and status as above)
    "ダメージ", "判定", "属性", "発生", "硬直", "フレーム", "状態", "距離",  # Japanese
    "대미지", "데미지", "판정", "속성", "발생", "프레임", "상태", "거리",  # Korean
    "урон", "свойств", "кадр", "преимуществ", "статус", "состояни", "дистанци", "расстояни",  # Russian
)


def normalize_ocr(text: str) -> str:
    """Full-width digits and signs become ASCII, and every kind of minus becomes '-'."""
    return re.sub("[\u2010-\u2015\u2212]", "-", unicodedata.normalize("NFKC", text)).strip()


def looks_like_attack_info(total: str, best: str, damage: str, startup: str, advantage: str, distance: str) -> bool:
    """
    Recognizes the panel from its values alone, for labels the OCR language pack cannot read. The rows are fixed:
    both totals must be plain integers, and two more rows must hold the kind of number that belongs there.
    """
    if not all(re.fullmatch(r"\d{1,5}", value) for value in (total, best)):
        return False
    shapes = (
        (damage, r"\d{1,3}(\s*\(?\s*\d{1,3}\s*%\s*\)?)?"),
        (startup, r"i?\d{1,3}(\s*[~-]\s*\d{1,3})?\s*F?"),
        (advantage, r"[+-]?\s*\d{1,3}\s*F?"),
        (distance, r"\d{1,2}[.,]\d{1,2}\s*m?"),
    )
    return sum(re.fullmatch(shape, value, re.I) is not None for value, shape in shapes) >= 2


def parse_practice_hud_lines(lines: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    Parses Tekken 8 Practice Mode Attack Info HUD lines (x/y normalized 0..1) into structured real telemetry.
    Works across 1080p, 1440p and 4K. Values come from fixed row Y-bands, so the UI language only matters for
    confirming that the panel is there: by a known label, or else by the shape of its numbers.
    """
    if not lines or len(lines) < 4:
        return None
    lines = [{**l, "text": normalize_ocr(l.get("text", ""))} for l in lines]

    # Collect right-column values (x >= 0.50) grouped by row Y-band
    right_vals = [l for l in lines if l.get("x", 0.0) >= 0.50]

    def val_in_band(y_min: float, y_max: float) -> str:
        matches = [l.get("text", "").strip() for l in right_vals if y_min <= l.get("y", -1.0) <= y_max]
        return " ".join(matches).strip()

    def parse_int(s: str) -> Optional[int]:
        m = re.search(r"\d+", s)
        return int(m.group(0)) if m else None

    def parse_float(s: str) -> Optional[float]:
        m = re.search(r"\d+(?:[.,]\d+)?", s)
        return float(m.group(0).replace(",", ".")) if m else None

    total_str = val_in_band(0.01, 0.11)
    max_str = val_in_band(0.11, 0.20)
    prop_str = val_in_band(0.20, 0.29)
    dmg_str = val_in_band(0.29, 0.38)
    start_str = val_in_band(0.58, 0.69)
    adv_str = val_in_band(0.69, 0.78)
    status_str = val_in_band(0.78, 0.87)
    dist_str = val_in_band(0.87, 0.98)

    labels = ["".join(l["text"].lower().split()) for l in lines if l.get("x", 1.0) < 0.45]
    if not any(stem in label for label in labels for stem in HUD_LABEL_STEMS) and not looks_like_attack_info(
            total_str, max_str, dmg_str, start_str, adv_str, dist_str):
        return None

    total_dmg = parse_int(total_str)
    max_combo = parse_int(max_str)
    last_hit_dmg = parse_int(dmg_str)
    scale_m = re.search(r"(\d+)\s*%", dmg_str)
    scaling = scale_m.group(1) + "%" if scale_m else ""
    distance = parse_float(dist_str)

    if total_dmg is None and max_combo is None and not status_str:
        return None

    return {
        "synced": True,
        "totalDamage": total_dmg,
        "maxComboDamage": max_combo,
        "hitProperty": prop_str,
        "lastHitDamage": last_hit_dmg,
        "lastHitScaling": scaling,
        "startupFrames": start_str,
        "frameAdvantage": adv_str,
        "status": status_str,
        "distance": distance,
    }


def parse_combo_counter_lines(lines: List[Dict[str, Any]]) -> Dict[str, int]:
    text = " ".join(normalize_ocr(line.get("text", "")) for line in lines)
    hits = re.search(r"\b(\d+)\s*(?:(?:HITS?|GOLPES?|ACERTOS?|УДАР\w*)\b|ヒ\s*ッ\s*ト|히\s*트)", text, re.I)
    damage = re.search(
        r"\b(\d+)\s*(?:(?:DAMAGE|DA[ÑN]O|УРОН\w*)\b|ダ\s*メ\s*ー\s*ジ|[대데]\s*미\s*지)", text, re.I)
    result = {}
    if hits and 1 <= int(hits[1]) <= 99:
        result["comboHits"] = int(hits[1])
    if damage and 1 <= int(damage[1]) <= 300:
        result["comboDamage"] = int(damage[1])
    return result


def hud_box(rect, shifted=False, counter=False):
    # Displaying Command History moves the entire Attack Info panel ~9% right.
    # Preserve the calibrated width and vertical bands in both layouts.
    x1, y1, x2, y2 = (0.02, 0.24, 0.28, 0.52) if counter else (0.04, 0.575, 0.285, 0.905)
    offset = 0.09 if shifted else 0
    return (int(rect["left"] + rect["width"] * (x1 + offset)),
            int(rect["top"] + rect["height"] * y1),
            int(rect["left"] + rect["width"] * (x2 + offset)),
            int(rect["top"] + rect["height"] * y2))


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD),
    ]


def make_region_grabber():
    """
    Returns grab(bbox), which copies only those screen pixels. ImageGrab.grab(bbox=...) reads back
    the whole desktop and crops it afterwards, which stalls the GPU while Tekken 8 renders.
    """
    # Private DLL handles, so these prototypes do not affect other users of ctypes.windll.
    u32, gdi = ctypes.WinDLL("user32"), ctypes.WinDLL("gdi32")
    handle, integer = ctypes.c_void_p, ctypes.c_int
    for fn, restype, argtypes in (
        (u32.GetDC, handle, [handle]),
        (u32.ReleaseDC, integer, [handle, handle]),
        (gdi.CreateCompatibleDC, handle, [handle]),
        (gdi.CreateDIBSection, handle, [handle, handle, wintypes.UINT, handle, handle, wintypes.DWORD]),
        (gdi.SelectObject, handle, [handle, handle]),
        (gdi.BitBlt, wintypes.BOOL, [handle] + [integer] * 4 + [handle, integer, integer, wintypes.DWORD]),
        (gdi.DeleteObject, wintypes.BOOL, [handle]),
        (gdi.DeleteDC, wintypes.BOOL, [handle]),
    ):
        fn.restype, fn.argtypes = restype, argtypes

    def grab(bbox):
        left, top, right, bottom = bbox
        w, h = right - left, bottom - top
        info = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32)  # Negative height: top row first
        bits = ctypes.c_void_p()
        pixels = b""
        screen = u32.GetDC(None)
        memory = gdi.CreateCompatibleDC(screen)
        bitmap = gdi.CreateDIBSection(screen, ctypes.byref(info), 0, ctypes.byref(bits), None, 0)
        try:
            if bitmap:
                previous = gdi.SelectObject(memory, bitmap)
                if gdi.BitBlt(memory, 0, 0, w, h, screen, left, top, 0x00CC0020):  # SRCCOPY
                    gdi.GdiFlush()
                    pixels = ctypes.string_at(bits, w * h * 4)
                gdi.SelectObject(memory, previous)
        finally:
            gdi.DeleteObject(bitmap)
            gdi.DeleteDC(memory)
            u32.ReleaseDC(None, screen)
        if not pixels:
            raise OSError("Screen region copy failed")
        return Image.frombytes("RGB", (w, h), pixels, "raw", "BGRX")

    return grab


HUD_IDLE_POLL = 0.15
HUD_COMBO_POLL = 0.12
HUD_LOST_POLL = 0.5  # Menus and matches have no Attack Info panel to read


def hud_ocr_worker_loop(get_window_fn) -> None:
    """
    Polls ~6.5 Hz (8 Hz during a combo) in a background thread reading Tekken 8's Practice Mode Attack Info HUD
    using native Windows WinRT OCR (zero memory hacks, skips OCR when pixels haven't changed).
    """
    if not HAS_CAPTURE:
        return

    cache_dir = CACHE_DIR
    os.makedirs(cache_dir, exist_ok=True)
    crop_slots = [
        os.path.join(cache_dir, "hud_live_ocr_0.png"),
        os.path.join(cache_dir, "hud_live_ocr_1.png"),
    ]
    slot_idx = 0
    combo_slots = [os.path.join(cache_dir, f"hud_combo_ocr_{i}.png") for i in range(2)]
    combo_slot = 0
    last_total = None
    pending_total = None
    active_until = 0

    ocr_worker.warm_up()
    prev_thumb = None
    last_emitted: Optional[Dict[str, Any]] = None
    last_sync_lost_emitted = False
    shifted = False
    misses = 0
    lost_reads = 0
    grab = make_region_grabber()

    def rest() -> None:
        # Capture and OCR time count toward the interval.
        interval = (HUD_LOST_POLL if lost_reads >= 6
                    else HUD_COMBO_POLL if time.time() * 1000 < active_until else HUD_IDLE_POLL)
        time.sleep(max(0.02, interval - (time.monotonic() - poll_started)))

    while True:
        poll_started = time.monotonic()
        try:
            win = get_window_fn()
            if not win or not win.get("detected") or not win.get("rect"):
                prev_thumb = None
                if last_emitted and not last_sync_lost_emitted:
                    last_sync_lost_emitted = True
                    emit({"type": "hud_state", "synced": False, "timestamp": int(time.time() * 1000)})
                time.sleep(0.5)
                continue

            r = win["rect"]
            w = r["width"]
            h = r["height"]
            if w < 640 or h < 360:
                time.sleep(0.5)
                continue

            bbox = hud_box(r, shifted)
            captured_at = int(time.time() * 1000)
            crop = grab(bbox)

            # Fast pixel-change check on right value column so idle frames take ~0ms CPU
            values = crop.crop((crop.width // 2, 0, crop.width, crop.height))
            small = np.asarray(values.resize((64, 48)).convert("L"), dtype=np.int16)
            if prev_thumb is not None:
                diff = float(np.mean(np.abs(small - prev_thumb)))
                if diff < 0.55:
                    rest()
                    continue
            crop_path = crop_slots[slot_idx]
            slot_idx = 1 - slot_idx
            crop.save(crop_path, format="PNG", compress_level=1)
            lines = run_shared_ocr(crop_path)
            hud = parse_practice_hud_lines(lines)
            if not hud or hud["totalDamage"] is None:
                prev_thumb = None
                misses += 1
                lost_reads += 1
                if misses >= 2:
                    shifted = not shifted
                    misses = 0
                    if last_emitted and not last_sync_lost_emitted:
                        last_sync_lost_emitted = True
                        emit({"type": "hud_state", "synced": False, "timestamp": captured_at})
                rest()
                continue
            misses = lost_reads = 0
            total = hud["totalDamage"]
            # WinRT can briefly drop a digit (8017 -> 8 -> 8017) or mistake
            # the last digit. Never turn a single suspect reading into a reset.
            if last_total is not None and total != last_total and total != 0:
                delta = total - last_total
                suspicious = delta < 0 or delta > 150 or (
                    hud["lastHitDamage"] is not None and delta < hud["lastHitDamage"])
                if suspicious and pending_total != total:
                    pending_total = total
                    prev_thumb = None
                    rest()
                    continue
            pending_total = None
            prev_thumb = small
            # Closing the practice menu can restore the exact same HUD values.
            if last_sync_lost_emitted or hud != last_emitted:
                increased = last_total is not None and total > last_total
                if last_total is not None and total != last_total:
                    active_until = captured_at + 1750 if increased else 0
                last_total = total
                counter = {}
                if increased:
                    # Separate crop preserves Attack Info row coordinates. Counter failure
                    # must never discard a valid Total Damage sample.
                    try:
                        box = hud_box(r, shifted, counter=True)
                        combo_path = combo_slots[combo_slot]
                        combo_slot = 1 - combo_slot
                        grab(box).save(combo_path, format="PNG", compress_level=1)
                        counter = parse_combo_counter_lines(run_shared_ocr(combo_path))
                    except OSError:
                        pass
                last_emitted = hud
                emit({"type": "hud_state", "timestamp": captured_at, **hud, **counter})
            last_sync_lost_emitted = False
        except Exception:
            pass

        rest()


def emit(payload: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def stdin_reader(cmd_queue: "queue.Queue[Dict[str, Any]]") -> None:
    for raw in sys.stdin.buffer:  # Bytes, so the console code page never mangles an accented Windows username
        try:
            cmd = json.loads(raw.decode("utf-8"))
        except ValueError:  # Not UTF-8, or not JSON
            continue
        if isinstance(cmd, dict):
            cmd_queue.put(cmd)
    # EOF: the server is gone, so never outlive it.
    os._exit(0)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    # Report window rectangles in physical pixels, matching ImageGrab and the overlay on scaled displays.
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except (AttributeError, OSError):
        pass
    xinput = load_xinput()
    cmd_queue: "queue.Queue[Dict[str, Any]]" = queue.Queue()
    t = threading.Thread(target=stdin_reader, args=(cmd_queue,), daemon=True)
    t.start()

    side = "p1"
    keybinds = dict(DEFAULT_KEYBINDS)
    hotkey_prev = dict.fromkeys(HOTKEYS, False)
    last_unmapped = None
    last_unmapped_ts = 0.0
    last_dir = "n"
    last_btns: List[str] = []
    last_connected = False
    last_label = ""
    arbiter = InputArbiter()
    xinput_idx: Optional[int] = None
    last_status_ts = 0.0
    last_win = find_tekken_window()
    practice_lock = threading.Lock()

    def run_practice_command(cmd: Dict[str, Any], win: Dict[str, Any]) -> None:
        rid = cmd.get("requestId")
        try:
            hwnd = int(win.get("hwnd", 0))
            menu_keys = cmd.get("menuKeys") or {}
            cache_dir = CACHE_DIR
            if cmd["cmd"] == "practice_punishment":
                res = run_practice_punishment_training(hwnd, win["rect"], menu_keys, run_shared_ocr, cache_dir)
            elif cmd["cmd"] == "practice_restart":
                res = run_practice_quick_restart(hwnd, menu_keys)
            else:
                res = run_practice_auto_setup(
                    hwnd, win["rect"], cmd.get("scenario") or {}, menu_keys, run_shared_ocr, cache_dir
                )
        except Exception as exc:
            res = {"ok": False, "error": str(exc)}
        finally:
            practice_lock.release()
        emit({"type": "practice_result", "requestId": rid, **res})

    hud_thread = threading.Thread(
        target=hud_ocr_worker_loop,
        args=(lambda: last_win,),
        daemon=True,
    )
    hud_thread.start()

    emit({
        "type": "ready",
        "xinputAvailable": xinput is not None,
        "captureAvailable": HAS_CAPTURE,
    })

    state = XINPUT_STATE()

    while True:
        now = time.time()

        # Process commands from Node server
        while not cmd_queue.empty():
            cmd = cmd_queue.get()
            action = cmd.get("cmd")
            if action == "set_side" and cmd.get("side") in ("p1", "p2"):
                side = cmd["side"]
            elif action == "set_keybinds" and isinstance(cmd.get("keybinds"), dict):
                keybinds.update({k: str(v) for k, v in cmd["keybinds"].items()})
            elif action in ("practice_setup", "practice_punishment", "practice_restart"):
                req_id = cmd.get("requestId")
                last_win = find_tekken_window()
                if not HAS_PRACTICE_SETUP or not last_win.get("detected") or not last_win.get("rect"):
                    emit({"type": "practice_result", "requestId": req_id, **NO_TEKKEN})
                elif not practice_lock.acquire(blocking=False):
                    emit({"type": "practice_result", "requestId": req_id, "ok": False, "error": "Ya hay una operación de práctica en curso."})
                else:
                    threading.Thread(target=run_practice_command, args=(cmd, last_win), daemon=True).start()
            elif action == "capture":
                req_id = cmd.get("requestId")
                out_path = cmd.get("outPath", "")
                last_win = find_tekken_window()
                result = capture_screen(out_path, last_win)
                emit({"type": "capture_result", "requestId": req_id, **result})
            elif action == "ping":
                emit({"type": "pong", "ts": int(now * 1000)})

        # Poll the pad (XInput, or DirectInput/DualSense as a fallback) and, while Tekken 8 is focused, the keyboard
        readings: Dict[str, Reading] = {}
        pad_idx: Optional[int] = None
        pad_label = ""

        if xinput is not None:
            for idx in [xinput_idx] if xinput_idx is not None else range(4):
                if xinput.XInputGetState(idx, ctypes.byref(state)) == ERROR_SUCCESS:
                    pad_idx = idx
                    pad_label = f"XInput Controller #{idx + 1}"
                    readings["pad"] = (decode_direction(state.Gamepad, side), tuple(decode_buttons(state.Gamepad)))
                    break
            xinput_idx = pad_idx

        if pad_idx is None:
            d_ok, pad_idx, d_dir, d_btns = poll_winmm_joystick(side)
            if d_ok:
                pad_label = f"DirectInput Pad #{(pad_idx or 0) + 1}"
                readings["pad"] = (d_dir, tuple(d_btns))

        # Instant 0ms foreground check for Tekken 8 window
        tekken_hwnd = last_win.get("hwnd", 0)
        tekken_focused = bool(tekken_hwnd and user32.GetForegroundWindow() == tekken_hwnd)
        last_win["focused"] = tekken_focused

        if last_win.get("detected") and tekken_focused:
            key_dir, key_btns, unmapped = poll_keyboard_in_tekken(side, keybinds)
            readings["keyboard"] = (key_dir, tuple(key_btns))
            if unmapped and (unmapped != last_unmapped or now - last_unmapped_ts > 2.0):
                last_unmapped = unmapped
                last_unmapped_ts = now
                emit({"type": "unmapped_key", "code": unmapped, "timestamp": int(now * 1000)})

        source = arbiter.update(readings)
        connected = source is not None
        cur_dir, pressed = readings[source] if source else NEUTRAL
        cur_btns = list(pressed)
        device_label = (pad_label if source == "pad" else "Tekken 8 Keyboard (Live 120Hz)" if source
                        else "Standby (Controller or Tekken 8 Keyboard)")

        for hk_name, hk_vk in HOTKEYS.items():
            is_down = bool(user32.GetAsyncKeyState(hk_vk) & 0x8000)
            if is_down and not hotkey_prev[hk_name]:
                message = hotkey_message(hk_name)
                if message:
                    emit({**message, "timestamp": int(now * 1000)})
            hotkey_prev[hk_name] = is_down

        if connected and (cur_dir != last_dir or cur_btns != last_btns):
            # Skip emitting a sterile initial neutral when first focusing Tekken 8
            if not (last_dir == "n" and not last_btns and cur_dir == "n" and not cur_btns):
                emit({
                    "type": "input",
                    "timestamp": int(now * 1000),
                    "direction": cur_dir,
                    "buttons": cur_btns,
                    "source": "keyboard" if source == "keyboard" else "xinput",
                })
            last_dir = cur_dir
            last_btns = cur_btns
        elif not connected and last_connected:
            last_dir = "n"
            last_btns = []

        # Periodically refresh Tekken 8 window geometry & controller status (~0.8s)
        if now - last_status_ts >= 0.8 or connected != last_connected or device_label != last_label:
            last_connected = connected
            last_label = device_label
            last_status_ts = now
            last_win = find_tekken_window()
            emit({
                "type": "status",
                "window": {k: v for k, v in last_win.items() if k != "hwnd"},
                "controller": {
                    "connected": connected,
                    "controllerIndex": pad_idx if source == "pad" else None,
                    "deviceName": device_label,
                    "side": side,
                    "direction": cur_dir,
                    "buttons": cur_btns,
                },
            })

        time.sleep(0.008)  # ~120Hz (2x Tekken 8 60fps tick rate)


if __name__ == "__main__":
    main()
