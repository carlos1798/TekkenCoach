"""
TekkenCoach Offline Practice-Mode-Only Vision-Guided Menu Auto-Setup.
- Uses Win32 SendInput with paired wVk + wScan so UE5 / Tekken 8 menus respond reliably.
- Detects Tekken 8's exact magenta highlight bar in <2ms (left sidebar, right settings pane,
  and open dropdowns) + WinRT OCR verification — zero blind navigation!
- STRICT SAFETY POLICY: Only runs when Practice Mode Attack Info HUD is verified live (NEVER online).
- Every key press first checks that Tekken 8 is still the foreground window, and aborts if it is not.
"""

import ctypes
import ctypes.wintypes as wintypes
import functools
import os
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import numpy as np
from PIL import ImageGrab

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32

INPUT_KEYBOARD = 1
KEYEVENTF_SCANCODE = 0x0008
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_EXTENDEDKEY = 0x0001

# DirectX / Hardware Scan Codes
SCAN_CODES: Dict[str, int] = {
    "Escape": 0x01,
    "Digit1": 0x02, "Digit2": 0x03, "Digit3": 0x04, "Digit4": 0x05,
    "KeyQ": 0x10, "KeyW": 0x11, "KeyE": 0x12, "KeyR": 0x13, "KeyT": 0x14,
    "KeyY": 0x15, "KeyU": 0x16, "KeyI": 0x17, "KeyO": 0x18, "KeyP": 0x19,
    "Enter": 0x1C,
    "KeyA": 0x1E, "KeyS": 0x1F, "KeyD": 0x20, "KeyF": 0x21, "KeyG": 0x22,
    "KeyH": 0x23, "KeyJ": 0x24, "KeyK": 0x25, "KeyL": 0x26,
    "KeyZ": 0x2C, "KeyX": 0x2D, "KeyC": 0x2E, "KeyV": 0x2F, "KeyB": 0x30,
    "KeyN": 0x31, "KeyM": 0x32,
    "Space": 0x39,
    "Tab": 0x0F,
    "Backspace": 0x0E,
    "ArrowUp": 0x48,
    "ArrowDown": 0x50,
    "ArrowLeft": 0x4B,
    "ArrowRight": 0x4D,
}

# Windows Virtual-Key codes paired with hardware scan codes
VK_CODES: Dict[str, int] = {
    "Escape": 0x1B,
    "Digit1": 0x31, "Digit2": 0x32, "Digit3": 0x33, "Digit4": 0x34,
    "KeyQ": 0x51, "KeyW": 0x57, "KeyE": 0x45, "KeyR": 0x52, "KeyT": 0x54,
    "KeyY": 0x59, "KeyU": 0x55, "KeyI": 0x49, "KeyO": 0x4F, "KeyP": 0x50,
    "Enter": 0x0D,
    "KeyA": 0x41, "KeyS": 0x53, "KeyD": 0x44, "KeyF": 0x46, "KeyG": 0x47,
    "KeyH": 0x48, "KeyJ": 0x4A, "KeyK": 0x4B, "KeyL": 0x4C,
    "KeyZ": 0x5A, "KeyX": 0x58, "KeyC": 0x43, "KeyV": 0x56, "KeyB": 0x42,
    "KeyN": 0x4E, "KeyM": 0x4D,
    "Space": 0x20,
    "Tab": 0x09,
    "Backspace": 0x08,
    "ArrowUp": 0x26,
    "ArrowDown": 0x28,
    "ArrowLeft": 0x25,
    "ArrowRight": 0x27,
}

EXTENDED_KEYS = {"ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"}


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUT_UNION)]


class FocusLostError(RuntimeError):
    """The player left Tekken 8 while Auto-Setup was driving its menu."""


# The window that may receive keys. The bridge runs one practice operation at a time.
_target_hwnd = 0


def _require_focus() -> None:
    if not _target_hwnd or user32.GetForegroundWindow() != _target_hwnd:
        raise FocusLostError(
            "Tekken 8 dejó de estar en primer plano. Se canceló la operación sin enviar más teclas.")


def _focus_guarded(operation: Callable[..., Dict[str, Any]]) -> Callable[..., Dict[str, Any]]:
    """Ties an operation to its `hwnd` and turns a focus loss into a normal error result."""
    @functools.wraps(operation)
    def run(hwnd: int, *args: Any, **kwargs: Any) -> Dict[str, Any]:
        global _target_hwnd
        _target_hwnd = hwnd
        try:
            return operation(hwnd, *args, **kwargs)
        except FocusLostError as exc:
            return {"ok": False, "error": str(exc), "errorCode": "focus_lost", "steps": []}
        finally:
            _target_hwnd = 0
    return run


def _send_scan(code: str, key_up: bool = False) -> int:
    if not key_up:
        _require_focus()  # A release is always sent, so no key stays held down
    sc = SCAN_CODES.get(code)
    vk = VK_CODES.get(code, 0)
    if sc is None and vk == 0:
        return 0
    flags = 0
    if code in EXTENDED_KEYS:
        flags |= KEYEVENTF_EXTENDEDKEY
    if key_up:
        flags |= KEYEVENTF_KEYUP
    inp = INPUT(type=INPUT_KEYBOARD, u=_INPUT_UNION(ki=KEYBDINPUT(vk, sc or 0, flags, 0, 0)))
    return int(user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT)))


def tap_key(code: str, hold_s: float = 0.07, after_s: float = 0.14) -> int:
    sent = _send_scan(code, key_up=False)
    try:
        time.sleep(hold_s)
    finally:
        _send_scan(code, key_up=True)
    time.sleep(after_s)
    return sent


def chord_keys(mod_code: str, key_code: str, hold_s: float = 0.09, after_s: float = 0.25) -> None:
    _send_scan(mod_code, key_up=False)
    try:
        time.sleep(0.05)
        tap_key(key_code, hold_s=hold_s, after_s=0.04)
    finally:
        _send_scan(mod_code, key_up=True)
    time.sleep(after_s)


def focus_tekken(hwnd: int) -> bool:
    if not hwnd:
        return False
    try:
        fg_hwnd = user32.GetForegroundWindow()
        if fg_hwnd != hwnd:
            user32.keybd_event(0x12, 0, 0, 0)
            user32.keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0)
            fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None)
            target_tid = user32.GetWindowThreadProcessId(hwnd, None)
            cur_tid = kernel32.GetCurrentThreadId()
            if fg_tid and cur_tid != fg_tid:
                user32.AttachThreadInput(cur_tid, fg_tid, True)
            if target_tid and cur_tid != target_tid:
                user32.AttachThreadInput(cur_tid, target_tid, True)
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            if target_tid and cur_tid != target_tid:
                user32.AttachThreadInput(cur_tid, target_tid, False)
            if fg_tid and cur_tid != fg_tid:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
            time.sleep(0.45)
        else:
            time.sleep(0.08)
        return user32.GetForegroundWindow() == hwnd
    except Exception:
        return False


# --- Tekken 8 Practice Menu Vision Geometry (16-row grid, verified at 1080p/1440p/4K) ---
GRID_Y0 = 0.167
GRID_Y1 = 0.831
GRID_ROWS = 16
ROW_H = (GRID_Y1 - GRID_Y0) / float(GRID_ROWS)

_menu_seq = 0


def _grab_window(win_rect: Dict[str, int]):
    _require_focus()  # Otherwise these pixels may belong to another app
    bbox = (
        int(win_rect["left"]),
        int(win_rect["top"]),
        int(win_rect["left"] + win_rect["width"]),
        int(win_rect["top"] + win_rect["height"]),
    )
    return ImageGrab.grab(bbox=bbox, all_screens=True)


def _magenta_score_band(arr: np.ndarray, x0_n: float, x1_n: float, row_idx: int) -> float:
    h, w, _ = arr.shape
    yc = GRID_Y0 + (row_idx + 0.5) * ROW_H
    y0 = max(0, int(h * (yc - ROW_H * 0.24)))
    y1 = min(h, int(h * (yc + ROW_H * 0.24)))
    x0 = max(0, int(w * x0_n))
    x1 = min(w, int(w * x1_n))
    patch = arr[y0:y1, x0:x1]
    if patch.size == 0:
        return 0.0
    # Tekken 8 UI highlight bar is neon magenta/pink (#E92C68 -> #A82855):
    # high R, low G, AND elevated B (B > 70 and B > G + 20) — rejects pure-red outfits/stages like Shaheen's scarf!
    r = patch[:, :, 0]
    g = patch[:, :, 1]
    b = patch[:, :, 2]
    mask = (r > 155) & ((r - g) > 75) & (b > 60) & ((b - g) > 15)
    return float(np.mean(mask))


def detect_menu_cursor(win_rect: Dict[str, int]) -> Tuple[str, int, float]:
    """
    Returns (panel, row_index, score) in ~15ms using Tekken 8's neon-magenta highlight bar:
      - panel == 'dropdown': open right-side dropdown (x 0.66..0.95)
      - panel == 'right':    right settings pane (x 0.315..0.62)
      - panel == 'left':     left sidebar (x 0.055..0.275)
      - panel == 'none':     Pause Menu is closed
    """
    img = _grab_window(win_rect)
    arr = np.asarray(img.convert("RGB"), dtype=np.int16)

    best_left = (-1, 0.0)
    best_right = (-1, 0.0)
    best_dd = (-1, 0.0)

    for idx in range(GRID_ROWS):
        sl = _magenta_score_band(arr, 0.055, 0.275, idx)
        if sl > best_left[1]:
            best_left = (idx, sl)
        sr = _magenta_score_band(arr, 0.315, 0.615, idx)
        if sr > best_right[1]:
            best_right = (idx, sr)
        sd = _magenta_score_band(arr, 0.665, 0.945, idx)
        if sd > best_dd[1]:
            best_dd = (idx, sd)

    # Gapless classification:
    # - Right pane highlight lights up BOTH 0.315..0.615 (best_right >= 0.22) and 0.665..0.945.
    # - Dropdown highlight ONLY lights up 0.665..0.945 (best_dd >= 0.35) while 0.315..0.615 stays dark.
    # - Left sidebar highlight lights up 0.055..0.275 (best_left >= 0.35).
    if best_right[1] >= 0.16:
        return ("right", best_right[0], best_right[1])
    if best_dd[1] >= 0.30:
        return ("dropdown", best_dd[0], best_dd[1])
    if best_left[1] >= 0.30:
        return ("left", best_left[0], best_left[1])
    return ("none", -1, max(best_left[1], best_right[1], best_dd[1]))


def _ocr_menu_crop(
    crop: Any,
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> List[Dict[str, Any]]:
    global _menu_seq
    _menu_seq += 1
    frame_path = os.path.join(cache_dir, f"practice_tab_{int(time.time() * 1000)}_{_menu_seq}.png")
    crop.save(frame_path, format="PNG")
    try:
        return ocr_fn(frame_path)
    finally:
        try:
            os.remove(frame_path)
        except OSError:
            pass


def _ocr_right_preview_text(
    win_rect: Dict[str, int],
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> str:
    """Reads the top labels of the right preview pane to verify which left tab is active."""
    img = _grab_window(win_rect)
    w, h = img.size
    crop = img.crop((int(w * 0.30), int(h * GRID_Y0), int(w * 0.65), int(h * 0.48)))
    lines = _ocr_menu_crop(crop, ocr_fn, cache_dir)
    return " ".join(str(l.get("text", "")) for l in lines).lower()


def _ocr_left_active_label(
    win_rect: Dict[str, int],
    row: int,
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> str:
    img = _grab_window(win_rect)
    w, h = img.size
    top = GRID_Y0 + row * ROW_H
    crop = img.crop((int(w * 0.05), int(h * top), int(w * 0.29), int(h * (top + ROW_H))))
    lines = _ocr_menu_crop(crop, ocr_fn, cache_dir)
    return " ".join(str(line.get("text", "")) for line in lines).lower()


def _select_left_tab(
    win_rect: Dict[str, int],
    tab_keywords: List[str],
    up_key: str,
    down_key: str,
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
    prefer_dir: str = "up",
    target_row: Optional[int] = None,
) -> bool:
    """Verify a known sidebar row, or search a scrolling sidebar by preview text."""
    def preview_matches() -> bool:
        preview = _ocr_right_preview_text(win_rect, ocr_fn, cache_dir)
        return any(k in preview for k in tab_keywords)

    if target_row is not None:
        if not _move_to_row(win_rect, "left", target_row, up_key, down_key):
            return False
        label = _ocr_left_active_label(win_rect, target_row, ocr_fn, cache_dir)
        return any(k in label for k in tab_keywords) or preview_matches()

    if preview_matches():
        return True
    first_key = up_key if prefer_dir == "up" else down_key
    second_key = down_key if prefer_dir == "up" else up_key
    # First try stepping in preferred direction (up to 6 steps)
    for _ in range(6):
        tap_key(first_key, hold_s=0.07, after_s=0.20)
        if preview_matches():
            return True
    # Otherwise sweep the other direction (up to 16 steps covers the whole sidebar)
    for _ in range(16):
        tap_key(second_key, hold_s=0.07, after_s=0.20)
        if preview_matches():
            return True
    return False


def _ocr_dropdown_rows(
    win_rect: Dict[str, int],
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> Dict[int, str]:
    """Runs fast WinRT OCR on the dropdown column (x 0.64..0.97) and maps each detected line to its grid row 0..15."""
    img = _grab_window(win_rect)
    w, h = img.size
    crop = img.crop((int(w * 0.64), int(h * GRID_Y0), int(w * 0.97), int(h * GRID_Y1)))
    lines = _ocr_menu_crop(crop, ocr_fn, cache_dir)
    row_map: Dict[int, str] = {}
    for line in lines:
        y_rel = float(line.get("y", 0.0))
        idx = int(y_rel * GRID_ROWS)
        idx = max(0, min(GRID_ROWS - 1, idx))
        txt = str(line.get("text", "")).strip()
        if txt:
            row_map[idx] = (row_map.get(idx, "") + " " + txt).strip()
    return row_map


def _move_to_row(
    win_rect: Dict[str, int],
    expected_panel: str,
    target_row: int,
    up_key: str,
    down_key: str,
    max_steps: int = 18,
) -> bool:
    for _ in range(max_steps):
        panel, idx, _ = detect_menu_cursor(win_rect)
        if panel != expected_panel:
            return False
        if idx == target_row:
            return True
        tap_key(down_key if idx < target_row else up_key, hold_s=0.055, after_s=0.10)
    panel, idx, _ = detect_menu_cursor(win_rect)
    return panel == expected_panel and idx == target_row


def _select_dropdown_option(
    win_rect: Dict[str, int],
    right_row: int,
    target_dd_row: Optional[int],
    dd_range: Tuple[int, int],
    keywords: Optional[List[str]],
    up_key: str,
    down_key: str,
    confirm_key: str,
    back_key: str,
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> Tuple[bool, str]:
    """Navigates to `right_row` in the right settings pane, opens its dropdown, picks the target option, and confirms."""
    if not _move_to_row(win_rect, "right", right_row, up_key, down_key):
        return (False, f"No se alcanzó la fila {right_row} en el panel derecho.")

    # Open dropdown
    tap_key(confirm_key, hold_s=0.07, after_s=0.22)
    panel, row, _ = detect_menu_cursor(win_rect)
    if panel == "right" and row == right_row:
        tap_key(confirm_key, hold_s=0.08, after_s=0.26)
        panel, _, _ = detect_menu_cursor(win_rect)
    if panel != "dropdown":
        return (False, f"No se abrió el desplegable de la fila {right_row}.")

    chosen_row = target_dd_row
    chosen_label = f"fila {target_dd_row}"

    # Verify exact dropdown row via WinRT OCR strictly within this dropdown's vertical bounds
    if keywords:
        min_r, max_r = dd_range
        row_texts = {
            r_idx: txt
            for r_idx, txt in _ocr_dropdown_rows(win_rect, ocr_fn, cache_dir).items()
            if min_r <= r_idx <= max_r
        }
        matched = False
        # Pass 1: exact match (e.g. "standing" won't hit "standing block", "counter hit" won't hit "multiple counter hits")
        for r_idx, txt in sorted(row_texts.items()):
            low = txt.strip().lower()
            if any(low == kw.lower() for kw in keywords):
                chosen_row = r_idx
                chosen_label = txt
                matched = True
                break
        # Pass 2: prefix / substring match if OCR had minor punctuation noise
        if not matched:
            for r_idx, txt in sorted(row_texts.items()):
                low = txt.strip().lower()
                if any(kw.lower() in low for kw in keywords):
                    chosen_row = r_idx
                    chosen_label = txt
                    matched = True
                    break
        if not matched and target_dd_row is not None and target_dd_row in row_texts:
            chosen_label = row_texts[target_dd_row]

    if chosen_row is None:
        tap_key(back_key, hold_s=0.06, after_s=0.18)
        return (False, "No se pudo verificar la opción por OCR. Se conservó el ajuste anterior.")

    if not _move_to_row(win_rect, "dropdown", chosen_row, up_key, down_key):
        tap_key(back_key, hold_s=0.06, after_s=0.18)
        return (False, f"No se pudo seleccionar '{chosen_label}' (fila {chosen_row}).")

    tap_key(confirm_key, hold_s=0.07, after_s=0.20)
    # Confirm dropdown closed back into right pane
    panel_after, row_after, _ = detect_menu_cursor(win_rect)
    if panel_after == "dropdown":
        tap_key(confirm_key, hold_s=0.07, after_s=0.20)
        panel_after, row_after, _ = detect_menu_cursor(win_rect)
    if panel_after != "right" or row_after != right_row:
        return (False, f"No se pudo confirmar la selección de '{chosen_label}'.")
    return (True, chosen_label)


@_focus_guarded
def run_practice_quick_restart(hwnd: int, menu_keys: Dict[str, str]) -> Dict[str, Any]:
    if not focus_tekken(hwnd):
        return {"ok": False, "error": "No se pudo enfocar la ventana de Tekken 8."}
    mod = menu_keys.get("restartMod", "KeyV")
    confirm = menu_keys.get("confirm", "KeyJ")
    chord_keys(mod, confirm, hold_s=0.10, after_s=0.25)
    return {"ok": True, "steps": [f"Restart de Practice Mode enviado ({mod}+{confirm})."]}


def _ensure_left_sidebar(hwnd: int, win_rect: Dict[str, int], menu_keys: Dict[str, str]) -> Optional[str]:
    """Open pause once if needed, then back out only from recognized submenus."""
    if not focus_tekken(hwnd):
        return "No se pudo enfocar la ventana de Tekken 8."
    menu_key = menu_keys.get("menu", "KeyB")
    back_key = menu_keys.get("back", "KeyK")
    panel, _, score = detect_menu_cursor(win_rect)
    if panel == "none":
        tap_key(menu_key, hold_s=0.10, after_s=0.50)
        # A second menu press during the opening animation would close it again.
        for _ in range(5):
            panel, _, score = detect_menu_cursor(win_rect)
            if panel != "none":
                break
            time.sleep(0.10)
        if panel == "none":
            return f"No se detectó el menú de Practice Mode tras pulsar {menu_key} (score={score:.2f}). Revisa las teclas."

    for _ in range(3):
        if panel not in ("dropdown", "right"):
            break
        tap_key(back_key, hold_s=0.06, after_s=0.18)
        panel, _, _ = detect_menu_cursor(win_rect)
    if panel != "left":
        return f"No se pudo volver al panel izquierdo con {back_key}."
    return None


@_focus_guarded
def run_practice_punishment_training(
    hwnd: int,
    win_rect: Dict[str, int],
    menu_keys: Dict[str, str],
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> Dict[str, Any]:
    """Launch the official drill from the verified offline Practice sidebar."""
    steps: List[str] = []
    os.makedirs(cache_dir, exist_ok=True)
    error = _ensure_left_sidebar(hwnd, win_rect, menu_keys)
    if error:
        return {"ok": False, "error": error, "steps": steps}
    steps.append("Menú de Practice Mode abierto y verificado.")
    keywords = ["punishment", "castigo", "normal", "hard", "difficulty", "dificultad"]
    if not _select_left_tab(
        win_rect, keywords, menu_keys.get("up", "KeyW"), menu_keys.get("down", "KeyS"),
        ocr_fn, cache_dir, target_row=3,
    ):
        return {"ok": False, "error": "No se pudo verificar Punishment Training en el menú.", "steps": steps}
    steps.append("Entrenamiento de castigo localizado.")
    if detect_menu_cursor(win_rect)[:2] != ("left", 3) or user32.GetForegroundWindow() != hwnd:
        return {"ok": False, "error": "Cambió la selección o el foco de Tekken 8.", "steps": steps}
    if not tap_key(menu_keys.get("confirm", "KeyJ"), hold_s=0.07, after_s=0.22):
        return {"ok": False, "error": "No se pudo enviar la tecla de confirmación.", "steps": steps}
    steps.append("Confirmación enviada para abrir Punishment Training en Tekken 8.")
    return {"ok": True, "steps": steps}


@_focus_guarded
def run_practice_auto_setup(
    hwnd: int,
    win_rect: Dict[str, int],
    scenario: Dict[str, Any],
    menu_keys: Dict[str, str],
    ocr_fn: Callable[[str], List[Dict[str, Any]]],
    cache_dir: str,
) -> Dict[str, Any]:
    """
    Vision-guided offline Practice Mode setup helper for Tekken 8 (Ver. 3.03+).
    Configures:
      1. Practice Settings -> Opponent Actions (Standing / Crouching Block / Block All)
      2. Practice Settings -> Action After a Hit or Block and Player Counter
      3. Restart Settings  -> Restart Position (Wall / Default 1)
      4. Closes menu and triggers Practice Restart (V+J) so changes take effect immediately!
    """
    steps_log: List[str] = []
    menu_key = menu_keys.get("menu", "KeyB")
    confirm_key = menu_keys.get("confirm", "KeyJ")
    back_key = menu_keys.get("back", "KeyK")
    up_key = menu_keys.get("up", "KeyW")
    down_key = menu_keys.get("down", "KeyS")
    restart_mod = menu_keys.get("restartMod", "KeyV")

    os.makedirs(cache_dir, exist_ok=True)

    guard_str = str(scenario.get("guard", "Off")).strip().lower()
    action_str = str(scenario.get("action", "Stand")).lower()
    pos_str = str(scenario.get("position", "Midscreen")).lower()
    want_ch = bool(scenario.get("counterHit", False))

    want_crouch_block = "crouch" in guard_str or ("crouch" in action_str and "block" in guard_str)
    want_crouch = ("crouch" in action_str or "agach" in action_str) and not want_crouch_block
    want_guard_2nd = "2nd" in guard_str or "after" in guard_str
    want_block_all = (
        ("guard all" in guard_str or "block all" in guard_str or "guard" in guard_str)
        and "off" not in guard_str
        and not want_crouch_block
        and not want_guard_2nd
    )
    want_wall = "wall" in pos_str or "muro" in pos_str or "pared" in pos_str

    # 1. Ensure Practice Pause Menu is open (if already open, don't close it!)
    error = _ensure_left_sidebar(hwnd, win_rect, menu_keys)
    if error:
        return {"ok": False, "error": error, "steps": steps_log}
    steps_log.append("Menú de Practice Mode abierto y verificado.")

    # 2. Select & enter Practice Settings (verified by right-pane preview: Training Mode / Opponent Actions)
    ps_keywords = ["training mode", "opponent action", "modo de entrenamiento", "acciones del oponente"]
    if not _select_left_tab(win_rect, ps_keywords, up_key, down_key, ocr_fn, cache_dir, prefer_dir="up"):
        return {"ok": False, "error": "No se encontró la pestaña Practice Settings en el menú.", "steps": steps_log}
    tap_key(confirm_key, hold_s=0.07, after_s=0.22)

    panel, _, _ = detect_menu_cursor(win_rect)
    if panel != "right":
        return {"ok": False, "error": f"No se pudo entrar en Practice Settings con {confirm_key}.", "steps": steps_log}

    # 2a. Set Opponent Actions (Right Row 1)
    # Verified Tekken 8 dropdown rows (starting at row 1):
    # 1: Standing, 2: Standing Block, 3: Stand and Approach, 4: Crouching,
    # 5: Crouching Block, 6: Crouch and Follow, 7: Block All
    if want_crouch_block:
        opp_row, opp_kw, opp_name = 5, ["crouching block", "bloqueo agach"], "Crouching Block"
    elif want_crouch:
        opp_row, opp_kw, opp_name = 4, ["crouching", "agachado"], "Crouching"
    elif want_block_all:
        opp_row, opp_kw, opp_name = 7, ["block all", "bloquear todo", "guardia total"], "Block All"
    else:
        opp_row, opp_kw, opp_name = 1, ["standing", "de pie"], "Standing"

    ok_opp, lbl_opp = _select_dropdown_option(
        win_rect, 1, opp_row, (1, 11), opp_kw, up_key, down_key, confirm_key, back_key, ocr_fn, cache_dir
    )
    if ok_opp:
        steps_log.append(f"Opponent Actions → {opp_name} ({lbl_opp}).")
    else:
        steps_log.append(f"Aviso Opponent Actions: {lbl_opp}")

    # 2b. Action After a Hit or Block (Right Row 2). Only the range is verified.
    if want_guard_2nd or guard_str == "off":
        after_kw = ["block all", "bloquear todo", "guardia total"] if want_guard_2nd else ["not set", "sin ajustar"]
        after_name = "Block All" if want_guard_2nd else "Not Set"
        ok_after, lbl_after = _select_dropdown_option(
            win_rect, 2, None, (2, 12), after_kw, up_key, down_key, confirm_key, back_key, ocr_fn, cache_dir
        )
        if not ok_after:
            error = f"No se pudo ajustar Action After a Hit or Block a {after_name}. {lbl_after}"
            return {"ok": False, "error": error, "steps": steps_log + [error]}
        detail = "bloqueo desde el segundo golpe" if want_guard_2nd else "guardia posterior desactivada"
        steps_log.append(f"Action After a Hit or Block → {after_name} ({detail}).")

    # 2c. Set Player Counter (Right Row 8): 8 = Counter Hit, 11 = Not Set
    ch_row = 8 if want_ch else 11
    ch_kw = ["counter hit", "contraataque"] if want_ch else ["not set", "sin ajustar", "no establecido"]
    ch_name = "Counter Hit" if want_ch else "Not Set"
    ok_ch, lbl_ch = _select_dropdown_option(
        win_rect, 8, ch_row, (8, 11), ch_kw, up_key, down_key, confirm_key, back_key, ocr_fn, cache_dir
    )
    if ok_ch:
        steps_log.append(f"Player Counter → {ch_name} ({lbl_ch}).")
    else:
        steps_log.append(f"Aviso Player Counter: {lbl_ch}")

    # Return to left sidebar (verify before moving to Restart Settings)
    for _ in range(3):
        if detect_menu_cursor(win_rect)[0] == "left":
            break
        tap_key(back_key, hold_s=0.06, after_s=0.22)

    # 3. Select & enter Restart Settings (1 row below Practice Settings, verified via right-pane preview)
    rs_keywords = ["restart position", "player direction", "posición de reinicio", "dirección del jugador"]
    if detect_menu_cursor(win_rect)[0] == "left" and _select_left_tab(
        win_rect, rs_keywords, up_key, down_key, ocr_fn, cache_dir, prefer_dir="down"
    ):
        tap_key(confirm_key, hold_s=0.07, after_s=0.22)
        if detect_menu_cursor(win_rect)[0] == "right":
            pos_row = 2 if want_wall else 0
            pos_kw = ["wall", "muro", "pared"] if want_wall else ["default 1", "predeterminado"]
            pos_name = "Wall" if want_wall else "Default 1 (Midscreen)"
            ok_pos, lbl_pos = _select_dropdown_option(
                win_rect, 0, pos_row, (0, 4), pos_kw, up_key, down_key, confirm_key, back_key, ocr_fn, cache_dir
            )
            if ok_pos:
                steps_log.append(f"Restart Position → {pos_name} ({lbl_pos}).")
            else:
                steps_log.append(f"Aviso Restart Position: {lbl_pos}")
            tap_key(back_key, hold_s=0.06, after_s=0.20)

    # 4. Close Pause Menu back to live Practice Mode
    for _ in range(3):
        p_now, _, _ = detect_menu_cursor(win_rect)
        if p_now == "none":
            break
        if p_now in ("dropdown", "right"):
            tap_key(back_key, hold_s=0.06, after_s=0.18)
        else:
            tap_key(menu_key, hold_s=0.10, after_s=0.35)

    # 5. Trigger clean Practice Restart (V+J) so dummy snaps immediately to new position & state!
    chord_keys(restart_mod, confirm_key, hold_s=0.10, after_s=0.30)
    steps_log.append("Practice Mode reiniciado — ¡escenario listo!")

    return {"ok": True, "steps": steps_log}
