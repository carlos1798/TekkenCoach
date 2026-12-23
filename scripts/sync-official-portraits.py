#!/usr/bin/env python3
"""
Downloads official Tekken 8 character select portraits (btn.png -> public/fighters/<id>.webp),
transparent full-body renders (img_01.png -> public/renders/<id>.webp) and waist-up busts cut from
the full-size render (img_01.png -> public/busts/<id>.webp) for all 43 fighters from
tk8.tekken-official.jp, optimizing them as crisp WebP assets.
"""

from __future__ import annotations

import concurrent.futures
import io
import json
import urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "data" / "generated" / "manifest.json"
FIGHTERS_DIR = ROOT / "public" / "fighters"
RENDERS_DIR = ROOT / "public" / "renders"
BUSTS_DIR = ROOT / "public" / "busts"

SLUG_OVERRIDES = {
    "armor-king": "armor_king",
    "devil-jin": "devil_jin",
    "jack-8": "jack8",
    "miary-zo": "miary_zo",
    "roger-jr": "roger_jr",
}

# Every bust puts the head at the same place and size, so one CSS rule frames all 43 fighters.
BUST_SIZE = (640, 480)
BUST_HEAD_Y = 110
BUST_HEAD_HEIGHT = 125

# Head centre x, head centre y and head height, as fractions of the trimmed render.
HEADS = {
    "alisa": (0.66, 0.197, 0.131),
    "anna": (0.605, 0.069, 0.123),
    "armor-king": (0.446, 0.114, 0.154),
    "asuka": (0.419, 0.077, 0.123),
    "azucena": (0.469, 0.077, 0.116),
    "bob": (0.481, 0.085, 0.139),
    "bryan": (0.423, 0.065, 0.116),
    "claudio": (0.539, 0.065, 0.123),
    "clive": (0.644, 0.116, 0.148),
    "devil-jin": (0.49, 0.097, 0.13),
    "dragunov": (0.446, 0.065, 0.123),
    "eddy": (0.488, 0.077, 0.116),
    "fahkumram": (0.66, 0.073, 0.116),
    "feng": (0.374, 0.129, 0.188),
    "heihachi": (0.572, 0.116, 0.147),
    "hwoarang": (0.777, 0.193, 0.131),
    "jack-8": (0.561, 0.103, 0.139),
    "jin": (0.427, 0.077, 0.116),
    "jun": (0.343, 0.085, 0.116),
    "kazuya": (0.486, 0.069, 0.123),
    "king": (0.572, 0.096, 0.163),
    "kuma": (0.496, 0.092, 0.169),
    "kunimitsu": (0.581, 0.092, 0.123),
    "lars": (0.473, 0.114, 0.123),
    "law": (0.418, 0.085, 0.123),
    "lee": (0.605, 0.08, 0.13),
    "leo": (0.578, 0.085, 0.123),
    "leroy": (0.46, 0.081, 0.131),
    "lidia": (0.638, 0.078, 0.131),
    "lili": (0.475, 0.077, 0.116),
    "miary-zo": (0.504, 0.096, 0.123),
    "nina": (0.477, 0.073, 0.116),
    "panda": (0.55, 0.159, 0.243),
    "paul": (0.576, 0.085, 0.139),
    "raven": (0.633, 0.096, 0.135),
    "reina": (0.494, 0.077, 0.123),
    "roger-jr": (0.492, 0.193, 0.169),
    "shaheen": (0.638, 0.093, 0.126),
    "steve": (0.391, 0.085, 0.137),
    "victor": (0.468, 0.077, 0.123),
    "xiaoyu": (0.366, 0.123, 0.116),
    "yoshimitsu": (0.402, 0.124, 0.17),
    "zafina": (0.284, 0.123, 0.131),
}

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TekkenCoach/0.1"}


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def trim_transparent(im: Image.Image) -> Image.Image:
    rgba = im.convert("RGBA")
    bbox = rgba.getbbox()
    return rgba.crop(bbox) if bbox else rgba


def cut_bust(render: Image.Image, char_id: str) -> Image.Image:
    head_x, head_y, head_height = HEADS[char_id]
    width, height = render.size
    scale = head_height * height / BUST_HEAD_HEIGHT
    left = head_x * width - BUST_SIZE[0] / 2 * scale
    top = head_y * height - BUST_HEAD_Y * scale
    box = (left, top, left + BUST_SIZE[0] * scale, top + BUST_SIZE[1] * scale)
    # crop() pads with transparency wherever the frame reaches past the artwork.
    return render.crop(tuple(round(v) for v in box)).resize(BUST_SIZE, Image.Resampling.LANCZOS)


def process_fighter(char_id: str) -> tuple[str, tuple[int, int], tuple[int, int]]:
    slug = SLUG_OVERRIDES.get(char_id, char_id)

    # 1. Official 621x600 character select portrait
    btn_url = f"https://tk8.tekken-official.jp/images/character/{slug}/btn.png"
    btn_im = Image.open(io.BytesIO(fetch_bytes(btn_url))).convert("RGBA")
    btn_im.thumbnail((420, 420), Image.Resampling.LANCZOS)
    btn_out = FIGHTERS_DIR / f"{char_id}.webp"
    btn_im.save(btn_out, "WEBP", quality=88, method=6)

    # 2. Official transparent character render (trimmed), plus a bust cut before downscaling
    render_url = f"https://tk8.tekken-official.jp/images/character/{slug}/img_01.png"
    render_im = trim_transparent(Image.open(io.BytesIO(fetch_bytes(render_url))))
    cut_bust(render_im, char_id).save(BUSTS_DIR / f"{char_id}.webp", "WEBP", quality=82, method=6)
    render_im.thumbnail((720, 680), Image.Resampling.LANCZOS)
    render_out = RENDERS_DIR / f"{char_id}.webp"
    render_im.save(render_out, "WEBP", quality=86, method=6)

    return char_id, btn_im.size, render_im.size


def main() -> None:
    FIGHTERS_DIR.mkdir(parents=True, exist_ok=True)
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    BUSTS_DIR.mkdir(parents=True, exist_ok=True)

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    char_ids = [c["id"] for c in manifest["characters"]]
    print(f"[portraits] Downloading official Tekken 8 portraits, renders and busts for {len(char_ids)} fighters...", flush=True)

    ok = 0
    errors: list[tuple[str, str]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(process_fighter, cid): cid for cid in char_ids}
        for fut in concurrent.futures.as_completed(futs):
            cid = futs[fut]
            try:
                _, b_sz, r_sz = fut.result()
                ok += 1
                if ok % 10 == 0 or ok == len(char_ids):
                    print(f"[portraits] {ok}/{len(char_ids)} done (latest: {cid} btn={b_sz} render={r_sz})", flush=True)
            except Exception as e:
                errors.append((cid, str(e)))
                print(f"[portraits] ERROR {cid}: {e}", flush=True)

    if errors:
        raise SystemExit(f"Failed for {len(errors)} fighters: {errors}")

    btn_kb = sum(p.stat().st_size for p in FIGHTERS_DIR.glob("*.webp")) // 1024
    rnd_kb = sum(p.stat().st_size for p in RENDERS_DIR.glob("*.webp")) // 1024
    bst_kb = sum(p.stat().st_size for p in BUSTS_DIR.glob("*.webp")) // 1024
    print(f"[portraits] All {ok} fighters synced! fighters={btn_kb} KB, renders={rnd_kb} KB, busts={bst_kb} KB")


if __name__ == "__main__":
    main()
