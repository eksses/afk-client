"""
Readme artwork for AFK Studio.

One toolkit, drawn from the same palette the app uses, then written out as GIFs
(the moving hero, the status flow) and PNGs (the panels). Everything is rendered
at 2x and downsampled, so lines stay crisp on a retina GitHub page.

    pip install pillow
    python docs/assets/build.py

Fonts are Inter and JetBrains Mono. Both are optional: without them the script
falls back to any system sans and mono, and the layout is unchanged.
"""

import os
import math
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIRS = [
    os.path.join(HERE, "fonts"),
    "/tmp/fonts/inter/inter-4.0/docs/font-files",
    "/tmp/fonts/jb/JetBrainsMono-master/fonts/ttf",
    "/usr/share/fonts/truetype/dejavu",
]


def _find(name, fallbacks):
    """First existing font path, so the artwork can be redrawn anywhere."""
    for folder in FONT_DIRS:
        candidate = os.path.join(folder, name)
        if os.path.exists(candidate):
            return candidate
    for folder in FONT_DIRS:
        if not os.path.isdir(folder):
            continue
        for entry in sorted(os.listdir(folder)):
            if entry.lower().endswith((".ttf", ".otf")) and any(f in entry.lower() for f in fallbacks):
                return os.path.join(folder, entry)
    return None


INTER = _find("InterVariable.ttf", ["inter", "sans"])
MONO = _find("JetBrainsMono-Regular.ttf", ["mono"])
MONO_MED = _find("JetBrainsMono-Medium.ttf", ["mono"]) or MONO

# The app's own palette, light mode.
CANVAS = (250, 250, 250)
SURFACE = (255, 255, 255)
SURFACE2 = (246, 247, 249)
LINE = (229, 231, 235)
LINE_STRONG = (209, 213, 219)
INK = (17, 24, 39)
INK_SOFT = (55, 65, 81)
MUTED = (107, 114, 128)
BRAND = (37, 99, 235)
LIVE = (5, 150, 105)
LIVE_SOFT = (236, 253, 245)
WAIT = (180, 83, 9)
WAIT_SOFT = (255, 251, 235)
STOP = (190, 18, 60)
STOP_SOFT = (255, 241, 242)

S = 2  # supersampling


def font(size, weight="Regular", mono=False):
    path = MONO if mono and weight == "Regular" else MONO_MED if mono else INTER
    if not path:
        return ImageFont.load_default(size * S)
    try:
        face = ImageFont.truetype(path, size * S)
    except OSError:
        return ImageFont.load_default(size * S)
    if not mono:
        try:
            face.set_variation_by_name(weight)
        except Exception:
            pass
    return face


def canvas(w, h, bg=CANVAS):
    image = Image.new("RGB", (w * S, h * S), bg)
    return image, ImageDraw.Draw(image)


def finish(image, w, h):
    return image.resize((w, h), Image.LANCZOS)


def rrect(draw, box, radius, fill=None, outline=None, width=1):
    x0, y0, x1, y1 = [v * S for v in box]
    draw.rounded_rectangle(
        [x0, y0, x1, y1],
        radius=radius * S,
        fill=fill,
        outline=outline,
        width=max(1, int(round(width * S))),
    )


def text(draw, xy, value, face, fill=INK, anchor="la"):
    draw.text((xy[0] * S, xy[1] * S), value, font=face, fill=fill, anchor=anchor)


def text_width(value, face):
    return face.getlength(value) / S


def dot(draw, xy, radius, fill):
    x, y = xy[0] * S, xy[1] * S
    r = radius * S
    draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def ring(draw, xy, radius, outline, width=1):
    x, y = xy[0] * S, xy[1] * S
    r = radius * S
    draw.ellipse([x - r, y - r, x + r, y + r], outline=outline, width=max(1, int(width * S)))


def line(draw, points, fill=LINE, width=1):
    draw.line([(p[0] * S, p[1] * S) for p in points], fill=fill, width=max(1, int(width * S)), joint="curve")


def arc(draw, box, start, end, fill=BRAND, width=2):
    draw.arc(
        [v * S for v in box],
        start=start,
        end=end,
        fill=fill,
        width=max(1, int(width * S)),
    )


def pill(draw, x, y, label, face, fg, bg, border=None, padx=9, height=22, slot=0):
    """A status pill: rounded, quiet fill, one line of text, optional dot slot."""
    w = text_width(label, face) + padx * 2 + slot
    rrect(draw, (x, y, x + w, y + height), height / 2, fill=bg, outline=border)
    text(draw, (x + padx + slot, y + height / 2), label, face, fg, anchor="lm")
    return w


def pulse(draw, xy, colour, radius, width=1):
    ring(draw, xy, radius, colour, width=max(1, int(round(width * S))))


def chip(draw, x, y, label, face, fg=MUTED, bg=SURFACE2, border=LINE, height=20, padx=7):
    w = text_width(label, face) + padx * 2
    rrect(draw, (x, y, x + w, y + height), 5, fill=bg, outline=border)
    text(draw, (x + padx, y + height / 2 + 0.5), label, face, fg, anchor="lm")
    return w


def logo(draw, x, y, size=20, plate=SURFACE):
    """The app mark: a rounded plate, a console window, two eyes and an antenna."""
    rrect(draw, (x, y, x + size, y + size), size * 0.26, fill=plate, outline=LINE, width=1)
    cx, cy = x + size / 2, y + size / 2 + size * 0.03
    w, h = size * 0.52, size * 0.36
    rrect(draw, (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), size * 0.09, outline=INK, width=1.4)
    dot(draw, (cx - w * 0.22, cy), size * 0.045, LIVE)
    dot(draw, (cx + w * 0.22, cy), size * 0.045, LIVE)
    line(draw, [(cx - w * 0.14, cy + h * 0.28), (cx + w * 0.14, cy + h * 0.28)], INK, width=1.3)
    line(draw, [(cx, cy - h / 2), (cx, cy - h / 2 - size * 0.1)], INK, width=1.3)
    dot(draw, (cx, cy - h / 2 - size * 0.13), size * 0.05, BRAND)


def _mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


PALETTE_CACHE = None


def build_palette():
    """A fixed palette made of this project's colours.

    Adaptive palettes decide by pixel count, so a 3px amber dot next to 300k
    background pixels gets thrown away. Here the greys are generous (text stays
    crisp) and every accent keeps its own tints, so small marks keep their hue.
    """
    global PALETTE_CACHE
    if PALETTE_CACHE is not None:
        return PALETTE_CACHE

    accents = [
        BRAND, (239, 246, 255), LIVE, LIVE_SOFT, WAIT, WAIT_SOFT,
        STOP, STOP_SOFT, INK, INK_SOFT, MUTED, LINE, LINE_STRONG, SURFACE2, CANVAS,
    ]
    values = []
    # Greys, coarse enough to keep text clean without banding.
    for i in range(26):
        level = int(round(255 * (i / 25) ** 1.05))
        values.append((level, level, level))
    for colour in accents:
        values.append(colour)
        values.extend(_mix(colour, (255, 255, 255), t) for t in (0.25, 0.5, 0.75))
        values.extend(_mix(colour, INK, t) for t in (0.2, 0.45))

    flat = []
    for colour in values:
        flat.extend(colour)
    flat.extend([0] * (3 * (256 - len(values))))
    palette = Image.new("P", (1, 1))
    palette.putpalette(flat)
    PALETTE_CACHE = palette
    return palette


def save_gif(frames, path, duration=70, loop=0, colors=64, keep_last=1):
    """Downsample, then dither into the fixed palette so colours do not crawl."""
    palette = build_palette()
    small = [frame.resize((frame.width // S, frame.height // S), Image.LANCZOS) for frame in frames]
    prepared = [frame.convert("RGB").quantize(palette=palette, dither=Image.Dither.NONE) for frame in small]
    durations = [duration] * (len(prepared) - 1) + [duration * keep_last]
    prepared[0].save(
        path,
        save_all=True,
        append_images=prepared[1:],
        duration=durations,
        loop=loop,
        optimize=True,
        disposal=2,
    )


def save_png(image, path):
    image.save(path, optimize=True)
