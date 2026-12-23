"""
Offline tests for the telemetry scripts: python telemetry/test_telemetry.py [TestClass ...]
Windows only (the bridge loads user32). No key is ever sent and no screen is read. Not part of the installer.
"""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True

import bridge
import overlay
import practice_setup

# One y per Attack Info row, inside the bands that parse_practice_hud_lines reads
ROWS = (0.05, 0.15, 0.24, 0.33, 0.43, 0.63, 0.73, 0.82, 0.92)
VALUES = ("48", "72", "High", "14 (70%)", "3", "i15", "+5", "Standing", "1.52")
LABELS = {
    "en": ("Total Damage", "Max Combo Damage", "Hit Properties", "Damage", "Recoverable Damage", "Startup",
           "Frame Advantage", "Status", "Distance"),
    "es": ("Daño total", "Daño máx. de combo", "Propiedades", "Daño", "Daño recuperable", "Inicio",
           "Ventaja de cuadros", "Estado", "Distancia"),
    "pt": ("Dano total", "Dano máx. do combo", "Propriedades", "Dano", "Dano recuperável", "Início",
           "Vantagem de quadros", "Status", "Distância"),
    "ja": ("合 計 ダ メ ー ジ", "最 大 コ ン ボ ダ メ ー ジ", "判 定", "ダ メ ー ジ", "回 復 可 能 ダ メ ー ジ", "発 生",
           "硬 直 差", "状 態", "距 離"),
    "ko": ("총 대미지", "최대 콤보 대미지", "판정", "대미지", "회복 가능 대미지", "발생", "프레임 차이", "상태", "거리"),
    "ru": ("Общий урон", "Макс. урон комбо", "Свойства", "Урон", "Восстановимый урон", "Начало",
           "Преимущество", "Статус", "Дистанция"),
}


def panel(labels=(), values=VALUES):
    return ([{"text": text, "x": 0.03, "y": y} for text, y in zip(labels, ROWS)]
            + [{"text": text, "x": 0.7, "y": y} for text, y in zip(values, ROWS) if text])


class HudOcrTests(unittest.TestCase):
    def test_every_language_reads_the_same_values(self):
        for language, labels in LABELS.items():
            with self.subTest(language):
                self.assertEqual(bridge.parse_practice_hud_lines(panel(labels)), {
                    "synced": True, "totalDamage": 48, "maxComboDamage": 72, "hitProperty": "High",
                    "lastHitDamage": 14, "lastHitScaling": "70%", "startupFrames": "i15", "frameAdvantage": "+5",
                    "status": "Standing", "distance": 1.52,
                })

    def test_one_label_of_any_language_is_enough(self):
        # Values too odd for the numeric fallback, so only the label can confirm the panel
        values = ("48", "72", "", "??", "", "??", "??", "x", "")
        self.assertIsNone(bridge.parse_practice_hud_lines(panel((), values)))
        for language, labels in LABELS.items():
            with self.subTest(language):
                self.assertIsNotNone(bridge.parse_practice_hud_lines(panel(labels[:1], values)))

    def test_numeric_fallback_without_readable_labels(self):
        for labels in ((), ("害傷", "■■", "ǝƃɐɯɐp")):
            hud = bridge.parse_practice_hud_lines(panel(labels))
            self.assertEqual((hud["totalDamage"], hud["maxComboDamage"], hud["frameAdvantage"]), (48, 72, "+5"))
        idle = bridge.parse_practice_hud_lines(panel((), ("0", "0", "", "0", "0", "", "", "", "1.50")))
        self.assertEqual(idle["totalDamage"], 0)

    def test_full_width_digits_and_typographic_minus(self):
        hud = bridge.parse_practice_hud_lines(
            panel((), ("４８", "７２", "上段", "１４（７０％）", "３", "１５", "−１２", "しゃがみ", "１．５２")))
        self.assertEqual((hud["totalDamage"], hud["lastHitScaling"], hud["frameAdvantage"], hud["distance"]),
                         (48, "70%", "-12", 1.52))

    def test_other_screens_are_not_the_panel(self):
        for values in (
            ("ROUND 1", "60", "", "12", "", "15", "", "", ""),
            ("Paul", "Jin", "Kazuya", "Law", "King", "Nina", "Lars", "Xiaoyu", "Jack-8"),
            ("60", "2", "", "", "", "", "", "Ready", ""),
        ):
            with self.subTest(values):
                self.assertIsNone(bridge.parse_practice_hud_lines(panel((), values)))

    def test_combo_counter(self):
        for text in ("10 HITS 45 DAMAGE", "10 GOLPES 45 DAÑO", "10 ヒ ッ ト 45 ダ メ ー ジ", "10 히트 45 대미지",
                     "10 УДАРОВ 45 УРОНА"):
            with self.subTest(text):
                self.assertEqual(bridge.parse_combo_counter_lines([{"text": text}]),
                                 {"comboHits": 10, "comboDamage": 45})


class PipeTests(unittest.TestCase):
    def test_accented_path_survives_a_legacy_code_page(self):
        script = ("import bridge, os, queue, threading\n"
                  "commands = queue.Queue()\n"
                  "threading.Thread(target=bridge.stdin_reader, args=(commands,), daemon=True).start()\n"
                  "path = commands.get(timeout=20)['outPath']\n"
                  "bridge.emit({'path': path, 'exists': os.path.isfile(path)})\n"
                  "os._exit(0)\n")
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "José Ñandú 鉄拳", "capture.png")
            os.mkdir(os.path.dirname(path))
            open(path, "wb").close()
            child = subprocess.Popen([sys.executable, "-c", script], cwd=HERE, stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, env={**os.environ, "PYTHONIOENCODING": "cp1252"})
            try:
                child.stdin.write(b'{"cmd":"\xe9"}\nnot json\n[]\n')  # Skipped without ending the reader
                # As JSON.stringify does: raw UTF-8, not \u escapes
                child.stdin.write(json.dumps({"cmd": "capture", "outPath": path}, ensure_ascii=False).encode() + b"\n")
                child.stdin.flush()
                self.assertEqual(json.loads(child.stdout.readline()), {"path": path, "exists": True})
            finally:
                child.stdin.close()
                child.wait(20)
                child.stdout.close()


class HotkeyTests(unittest.TestCase):
    def press(self, name, focused, detected):
        with mock.patch.object(bridge, "is_hotkey_context", return_value=focused), \
                mock.patch.object(bridge, "find_tekken_window", return_value={"detected": detected}):
            return bridge.hotkey_message(name)

    def test_nothing_happens_in_other_apps(self):
        for name in ("F7", "F8", "F9", "F10"):
            self.assertIsNone(self.press(name, focused=False, detected=True))
            self.assertEqual(self.press(name, focused=True, detected=True), {"type": "hotkey", "key": name})

    def test_f9_is_refused_without_tekken(self):
        message = self.press("F9", focused=True, detected=False)
        self.assertEqual((message["type"], message["errorCode"]), ("hotkey_rejected", "tekken_not_detected"))

    def test_capture_never_falls_back_to_the_desktop(self):
        with mock.patch.object(bridge, "ImageGrab") as grab:
            result = bridge.capture_screen(os.path.join(tempfile.gettempdir(), "never.png"), {"detected": False})
        grab.grab.assert_not_called()
        self.assertFalse(result["ok"])

    def test_only_the_real_app_counts_as_tekkencoach(self):
        page = "TekkenCoach — Live Fair-Play AI Coach for Tekken 8 - Google Chrome"
        self.assertTrue(bridge.is_coach_window("tekkencoach.exe", "TekkenCoach"))
        self.assertTrue(bridge.is_coach_window("chrome.exe", page))
        self.assertFalse(bridge.is_coach_window("chrome.exe", "GitHub - carlos1798/TekkenCoach - Google Chrome"))
        self.assertFalse(bridge.is_coach_window("explorer.exe", "TekkenCoach - File Explorer"))
        self.assertFalse(bridge.is_coach_window("code.exe", page))


class InputArbiterTests(unittest.TestCase):
    def test_follows_the_last_device_with_a_new_press(self):
        idle, jab, back = ("n", ()), ("n", ("1",)), ("b", ())
        arbiter = bridge.InputArbiter()
        self.assertIsNone(arbiter.update({}))
        self.assertEqual(arbiter.update({"pad": idle}), "pad")
        self.assertEqual(arbiter.update({"pad": idle, "keyboard": idle}), "pad")
        self.assertEqual(arbiter.update({"pad": idle, "keyboard": jab}), "keyboard")
        self.assertEqual(arbiter.update({"pad": idle, "keyboard": idle}), "keyboard")
        self.assertEqual(arbiter.update({"pad": back, "keyboard": idle}), "pad")
        self.assertEqual(arbiter.update({"pad": back, "keyboard": jab}), "keyboard")  # Even with the pad stuck
        self.assertEqual(arbiter.update({"pad": idle, "keyboard": jab}), "keyboard")  # A release does not steal
        self.assertEqual(arbiter.update({"pad": idle}), "pad")  # Tekken 8 lost focus
        self.assertEqual(arbiter.update({"keyboard": idle}), "keyboard")


FAKE_OCR = r"""
import sys, time
print('{"ready":true}', flush=True)
for line in sys.stdin:
    name = line.strip()
    if name == 'die': sys.exit(1)
    if name == 'hang': time.sleep(60)
    print('{"ok":true,"lines":[{"text":"' + name + '"}]}', flush=True)
"""


class OcrWorkerTests(unittest.TestCase):
    def setUp(self):
        self.worker = bridge.OcrWorker([sys.executable, "-c", FAKE_OCR])
        self.worker.READ_TIMEOUT = 1.0
        self.addCleanup(self.worker._fail)

    def test_recovers_from_a_crash_and_from_a_hang(self):
        self.worker.READ_TIMEOUT = 5.0
        self.assertEqual(self.worker.read("a"), [{"text": "a"}])
        for trouble in ("die", "hang"):
            with self.subTest(trouble):
                first = self.worker.proc
                self.worker.READ_TIMEOUT = 1.0
                started = time.monotonic()
                self.assertEqual(self.worker.read(trouble), [])
                self.assertLess(time.monotonic() - started, 5)
                self.assertIsNotNone(first.poll())
                self.assertEqual(self.worker.read("b"), [])  # Still backing off
                self.worker.retry_at = 0
                self.worker.READ_TIMEOUT = 5.0
                self.assertEqual(self.worker.read("b"), [{"text": "b"}])
                self.assertEqual(self.worker.failures, 0)

    def test_backoff_grows_up_to_a_limit(self):
        worker = bridge.OcrWorker(["no-such-program-tekkencoach"])
        waits = []
        for _ in range(7):
            worker.retry_at = 0
            self.assertEqual(worker.read("a"), [])
            waits.append(round(worker.retry_at - time.monotonic()))
        self.assertEqual(waits, [1, 2, 4, 8, 16, 30, 30])


class FakeUser32:
    """Tekken 8 (hwnd 7) stays in the foreground until `keys_before_alt_tab` keys have gone down."""

    def __init__(self, keys_before_alt_tab):
        self.left = keys_before_alt_tab
        self.sent = []

    def GetForegroundWindow(self):
        return 7 if self.left > 0 else 99

    def SendInput(self, _count, ref, _size):
        key = ref._obj.u.ki
        up = bool(key.dwFlags & practice_setup.KEYEVENTF_KEYUP)
        self.sent.append((chr(key.wVk), "up" if up else "down"))
        self.left -= not up
        return 1


class PracticeFocusTests(unittest.TestCase):
    def run_with(self, keys, operation, *args):
        fake = FakeUser32(keys)
        with mock.patch.object(practice_setup, "user32", fake), mock.patch.object(practice_setup.time, "sleep"):
            return operation(7, *args), fake.sent

    def assert_aborted(self, result):
        self.assertFalse(result["ok"])
        self.assertEqual(result["errorCode"], "focus_lost")
        self.assertIn("primer plano", result["error"])

    def test_restart_is_sent_while_tekken_keeps_the_focus(self):
        result, sent = self.run_with(99, practice_setup.run_practice_quick_restart, {})
        self.assertTrue(result["ok"])
        self.assertEqual(sent, [("V", "down"), ("J", "down"), ("J", "up"), ("V", "up")])

    def test_alt_tab_between_the_keys_of_a_chord(self):
        result, sent = self.run_with(1, practice_setup.run_practice_quick_restart, {})
        self.assert_aborted(result)
        self.assertEqual(sent, [("V", "down"), ("V", "up")])  # J never typed, V not left held

    def test_alt_tab_in_the_middle_of_auto_setup(self):
        cursor = mock.patch.object(practice_setup, "detect_menu_cursor", return_value=("left", 9, 1.0))
        preview = mock.patch.object(practice_setup, "_ocr_right_preview_text", return_value="")
        with cursor, preview:
            result, sent = self.run_with(3, practice_setup.run_practice_auto_setup, {}, {}, {}, None,
                                         tempfile.gettempdir())
        self.assert_aborted(result)
        self.assertEqual(sent, [("W", "down"), ("W", "up")] * 3)

    def test_neither_reads_the_screen_nor_types_outside_an_operation(self):
        with mock.patch.object(practice_setup, "ImageGrab") as grab:
            for action in (lambda: practice_setup._grab_window({}), lambda: practice_setup.tap_key("KeyW")):
                self.assertRaises(practice_setup.FocusLostError, action)
        grab.grab.assert_not_called()


class OverlayKeybindTests(unittest.TestCase):
    NUMPAD = {"up": "ArrowUp", "b1": "Numpad4", "b2": "Digit5", "b3": "KeyZ", "b4": "NumpadAdd"}

    def keys(self, notation, keybinds=None, style="keyboard"):
        window = overlay.Overlay.__new__(overlay.Overlay)  # No Tk window
        window.state = {} if keybinds is None else {"keybinds": keybinds}
        window.font = lambda px: mock.Mock(measure=lambda text: len(text) * px / 2)
        parts = window.command_parts(overlay.tokenize(notation)[0], style, 40)
        return [value for kind, value, _ in parts if kind in ("key", "face")]

    def test_labels(self):
        labels = {"Numpad4": "N4", "Digit1": "1", "KeyU": "U", "NumpadAdd": "N+", "ArrowUp": "↑", "Space": "SPC",
                  "Backslash": "\\", "F13": "F13", "": "", None: "", 4: ""}
        self.assertEqual({code: overlay.key_label(code) for code in labels}, labels)

    def test_defaults_without_keybinds(self):
        for keybinds in (None, {}, [], {"b1": None}, bridge.DEFAULT_KEYBINDS):
            with self.subTest(keybinds):
                self.assertEqual(self.keys("df+1", keybinds), ["U"])
                self.assertEqual(self.keys("1+2", keybinds), ["O"])
                self.assertEqual(self.keys("1+2+3", keybinds), ["U", "I", "J"])

    def test_custom_keys(self):
        self.assertEqual([self.keys(b, self.NUMPAD)[0] for b in "1234"], ["N4", "5", "Z", "N+"])
        self.assertEqual(self.keys("1+2", self.NUMPAD), ["N4", "5"])
        self.assertEqual(self.keys("1+2", {**self.NUMPAD, "b12": "Numpad7"}), ["N7"])
        self.assertEqual(self.keys("3+4", {"b1": "Numpad4"}), ["L"])  # Those two keep their default keys

    def test_other_styles_ignore_keybinds(self):
        self.assertEqual(self.keys("1+2", self.NUMPAD, "xbox"), ["1", "2"])

    def test_rebinding_repaints_only_the_keyboard_style(self):
        rect = {"width": 1920, "height": 1080}
        state = {**dict.fromkeys(("fighter", "title", "segments", "progress", "status", "tone", "side"), ""),
                 "hud": {"synced": True, "inCombo": False}}
        for style, repaints in (("keyboard", True), ("xbox", False)):
            state["config"] = {"scale": "sm", "buttonStyle": style, "clickThrough": True}
            before = overlay.content_signature(state, rect)
            after = overlay.content_signature({**state, "keybinds": self.NUMPAD}, rect)
            self.assertEqual(before != after, repaints)


if __name__ == "__main__":
    unittest.main()
