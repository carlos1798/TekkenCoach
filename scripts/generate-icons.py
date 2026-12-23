"""Draws the desktop icons (red mark, obsidian plate, gold edge) into src-tauri/icons. Needs Pillow."""
import os

from PIL import Image, ImageChops, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src-tauri", "icons")
SS = 4  # Supersampling
# src/mark.svg, in its own 50x40 units
MARK = [
    [(7, 2), (49, 2), (39, 11), (26, 11), (11, 38), (1, 38), (16, 11), (0, 11)],
    [(28, 14), (44, 14), (36, 21), (31, 21), (26, 30), (34, 30), (25, 38), (15, 38)],
]


def vertical_gradient(size, top, bottom):
    ramp = Image.linear_gradient("L").resize((size, size))
    return Image.composite(Image.new("RGB", (size, size), bottom), Image.new("RGB", (size, size), top), ramp)


def plate(n, inset, cut):
    """Rectangle with two cut corners, like the panels of the web UI."""
    a, b = inset, n - inset
    return [(a, a), (b - cut, a), (b, a + cut), (b, b), (a + cut, b), (a, b - cut)]


def mask(n, *polygons):
    img = Image.new("L", (n, n), 0)
    draw = ImageDraw.Draw(img)
    for polygon in polygons:
        draw.polygon(polygon, fill=255)
    return img


def render(size):
    n = size * SS
    small = size <= 32
    edge = max(SS, n * (0.05 if small else 0.028))
    cut = n * 0.2
    icon = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    icon.paste(vertical_gradient(n, (255, 214, 107), (173, 112, 20)), mask=mask(n, plate(n, 0, cut)))
    inner = mask(n, plate(n, edge, cut - edge * 0.4))
    icon.paste(vertical_gradient(n, (30, 34, 46), (9, 11, 16)), mask=inner)

    scale = n * (0.76 if small else 0.68) / 50
    ox, oy = (n - 49 * scale) / 2, (n - 40 * scale) / 2
    mark = mask(n, *[[(ox + x * scale, oy + y * scale) for x, y in poly] for poly in MARK])
    if not small:
        shadow = ImageChops.offset(mark, round(n * 0.012), round(n * 0.02)).point(lambda v: v * 0.6)
        icon.paste((0, 0, 0), mask=ImageChops.multiply(shadow, inner))
    icon.paste(vertical_gradient(n, (255, 64, 96), (214, 0, 44)), mask=mark)
    return icon.resize((size, size), Image.Resampling.LANCZOS)


os.makedirs(OUT, exist_ok=True)
for name, size in {"32x32": 32, "128x128": 128, "128x128@2x": 256, "icon": 512}.items():
    render(size).save(os.path.join(OUT, f"{name}.png"), optimize=True)
sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
frames = [render(s) for s in sizes]
frames[-1].save(os.path.join(OUT, "icon.ico"), sizes=[(s, s) for s in sizes], append_images=frames[:-1])
