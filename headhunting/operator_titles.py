"""Bake Chinese names and their codenames into the operator atlas."""

import json
import math
from functools import lru_cache

from PIL import Image, ImageChops, ImageDraw, ImageFont

SCALE = 5
ADVANCE = 39.8
GLYPH_WIDTH = 39.5
GLYPH_HEIGHT = 38
BASELINE = 35.5
ATLAS_WIDTH = 1024
LABEL_HEIGHT = 57
ROMAN_START = 40
LEFT_GUARD = 2
CN_HEIGHT = 44
INK_DROP = 2.5


def title_renderer(font_path):
    face = ImageFont.truetype(str(font_path), 200)
    face.set_variation_by_axes([750])

    @lru_cache(maxsize=1024)
    def glyph(char):
        # Use the font's shared baseline even for punctuation and low-rising characters.
        width = face.getlength(char)
        source = Image.new("L", (math.ceil(width) + 50, 260))
        ImageDraw.Draw(source).text((25, 207), char, font=face, anchor="ls", fill=255)
        ratio = width / 200
        cell_width = math.ceil((40 * ratio + 4) * SCALE)
        # The nameplates have slightly shorter glyphs than the nominal square advance.
        # A quarter-pixel optical adjustment holds the middle horizontal strokes in place.
        ys = [-2, 10, 20, 30, 42]
        def source_y(y):
            optical = y - .25 if y == 20 else y
            return (optical - BASELINE) * 200 / GLYPH_HEIGHT + 207
        def source_x(x):
            return (x - 20 * ratio) * 200 / GLYPH_WIDTH + 25 + 100 * ratio
        left, right = source_x(-2), source_x(cell_width / SCALE - 2)
        mesh = []
        for top, bottom in zip(ys, ys[1:]):
            bounds = (0, (top + 2) * SCALE, cell_width, (bottom + 2) * SCALE)
            a, b = source_y(top), source_y(bottom)
            mesh.append((bounds, (left, a, left, b, right, b, right, a)))
        mask = source.transform((cell_width, 44 * SCALE), Image.Transform.MESH, mesh,
                                resample=Image.Resampling.BILINEAR)
        return mask, ADVANCE * ratio

    def render(text):
        # Keep proportional advances for Latin names and mixed forms such as 火龙S黑角.
        letters = [glyph(char) for char in text]
        width = math.ceil(sum(advance for _, advance in letters)) + 6
        mask = Image.new("L", (width * SCALE, 44 * SCALE))
        pen = 0.0
        for letter, advance in letters:
            x = round(pen * SCALE)
            region = (x, 0, x + letter.width, letter.height)
            mask.paste(ImageChops.lighter(mask.crop(region), letter), (x, 0))
            pen += advance
        # Widen downstrokes without giving the fine horizontal strokes the same gain.
        mask = ImageChops.lighter(mask, ImageChops.offset(mask, 1, 0))
        mask = ImageChops.lighter(mask, ImageChops.offset(mask, -1, 0))
        outline = Image.new("L", mask.size)
        radius = 3
        for y in range(-radius, radius + 1):
            span = round(math.sqrt(radius * radius - y * y))
            for x in range(-span, span + 1):
                outline = ImageChops.lighter(outline, ImageChops.offset(mask, x, y))
        outline = ImageChops.lighter(outline, ImageChops.offset(outline, 0, 2))
        plate = Image.new("RGBA", mask.size, (65, 65, 65, 0))
        plate.putalpha(outline)
        face_layer = Image.new("RGBA", mask.size, "white")
        face_layer.putalpha(mask)
        plate = Image.alpha_composite(plate, face_layer)
        # The first visible half-coverage edge defines the line origin, including names
        # where the outer strokes start well inside the full-width cell, such as 白雪.
        ink_left = mask.point(lambda alpha: 255 if alpha >= 128 else 0).getbbox()[0]
        left = ink_left - LEFT_GUARD * SCALE
        top = round((2 - INK_DROP) * SCALE)
        right = plate.getbbox()[2] + SCALE
        natural_width = math.ceil((right - left) / SCALE)
        plate = plate.crop((left, top, left + natural_width * SCALE, top + CN_HEIGHT * SCALE))
        return plate.resize((min(250 + LEFT_GUARD, natural_width), CN_HEIGHT), Image.Resampling.LANCZOS)

    return render


def codename_renderer(roman_font, fallback_font):
    face = ImageFont.truetype(str(roman_font), 65)
    fallback = ImageFont.truetype(str(fallback_font), 65)
    missing = bytes(face.getmask(chr(0x10FFFF)))

    def render(text):
        letters = [(char, fallback if bytes(face.getmask(char)) == missing else face)
                   for char in text.upper()]
        bounds = [font.getbbox(char, anchor="ls") for char, font in letters]
        top = min(b[1] for b in bounds)
        bottom = max(b[3] for b in bounds)
        width = sum(font.getlength(char) for char, font in letters)
        source = Image.new("RGBA", (round(width) + 20, bottom - top + 20))
        draw = ImageDraw.Draw(source)
        x = 10.0
        for char, font in letters:
            draw.text((round(x), 10 - top), char, font=font, anchor="ls",
                      fill=(244, 244, 244), stroke_width=3, stroke_fill=(48, 48, 48))
            x += font.getlength(char)
        source = source.crop(source.getbbox())
        small = source.resize((min(250, max(1, round(source.width / 4))),
                               max(1, round(source.height / 4))), Image.Resampling.LANCZOS)
        lower = Image.new("RGBA", (small.width, LABEL_HEIGHT - ROMAN_START))
        lower.alpha_composite(small, (0, 55 - ROMAN_START - small.height))
        bounds = lower.getbbox()
        return lower.crop((0, 0, bounds[2] if bounds else 1, lower.height))

    return render


def label_image(name, roman):
    label = Image.new("RGBA", (max(name.width, roman.width + LEFT_GUARD), LABEL_HEIGHT))
    label.alpha_composite(name)
    label.alpha_composite(roman, (LEFT_GUARD, ROMAN_START))
    return label


def build(renderer, titles, font_path, roman_font, output):
    saved = {}
    if any(value is None for value in titles.values()):
        bounds = json.loads((output / 'operator_names.json').read_bytes())
        with Image.open(output / 'operator_names.webp') as atlas:
            saved = {key: atlas.crop(bounds[key]) for key, value in titles.items() if value is None}
    codename = codename_renderer(roman_font, renderer / "assets/NotoSansSC.ttf")
    render = title_renderer(font_path)
    labels = []
    positions = {}
    x = y = 0
    for op, title in titles.items():
        if title is None:
            label = saved[op]
        else:
            roman = codename(title[1])
            name = render(title[0])
            label = label_image(name, roman)
        if x + label.width > ATLAS_WIDTH:
            x = 0
            y += LABEL_HEIGHT
        positions[op] = [x, y, x + label.width, y + LABEL_HEIGHT]
        labels.append(((x, y), label))
        x += label.width
    atlas = Image.new("RGBA", (ATLAS_WIDTH, y + LABEL_HEIGHT))
    for position, label in labels:
        atlas.alpha_composite(label, position)
    output.mkdir(parents=True, exist_ok=True)
    atlas.save(output / "operator_names.webp", lossless=True, method=6)
    (output / "operator_names.json").write_text(json.dumps(positions, separators=(",", ":")), encoding="utf-8")
