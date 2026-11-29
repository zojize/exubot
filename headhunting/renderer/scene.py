"""Camera, light fields and particles for the operator reveal, in a 640 × 360 viewport."""

import math
from functools import lru_cache
from sources import DATA
from PIL import Image, ImageDraw, ImageChops, ImageFilter, ImageEnhance

ASSETS = DATA / "renderer" / "assets"


def smooth(value):
    value = min(1.0, max(0.0, value))
    return value * value * (3 - 2 * value)


@lru_cache(maxsize=160)
def asset(name, width=None, height=None, crop=True):
    with Image.open(ASSETS / name) as handle:
        im = handle.convert("RGBA")
    if crop:
        im = im.crop(im.getchannel("A").getbbox())
    if height or width:
        width = width or round(im.width * height / im.height)
        height = height or round(im.height * width / im.width)
        im = im.resize((width, height), Image.Resampling.LANCZOS)
    return im


def put(dst, src, x, y):
    dst.paste(src, (round(x), round(y)), src)


@lru_cache(maxsize=2)
def base(width):
    # Background camera is closer than the full environment texture in both captures.
    sprite = asset(
        "reveal-background.webp", height=round(max(360, width / 1.77) * 1.29)
    )
    im = Image.new("RGB", sprite.size, (79, 82, 85))
    im.paste(sprite, (0, 0), sprite)
    left = round((im.width - width) * 0.50)
    top = round((im.height - 360) * 0.54)
    im = im.crop((left, top, left + width, top + 360))
    im = ImageEnhance.Color(im).enhance(0.35)
    # The top of the room is underexposed and the two floor lights stay almost white.
    im = im.point([min(255, round(255 * (i / 255) ** 1.32)) for i in range(256)] * 3)
    vignette = Image.new("L", im.size)
    vignette.putdata(
        [
            round(
                255
                * (
                    1
                    - 0.68
                    * min(
                        1.0,
                        ((x - width / 2) / (width * 0.60)) ** 2
                        + ((y - 210) / 402) ** 2,
                    )
                )
            )
            for y in range(360)
            for x in range(width)
        ]
    )
    top = Image.new("L", (1, 360))
    top.putdata([round(255 * (0.58 + 0.42 * smooth(y / 130))) for y in range(360)])
    return ImageChops.multiply(
        ImageChops.multiply(im, vignette.convert("RGB")),
        top.resize(im.size).convert("RGB"),
    )


def particles(im, t, motes):
    width = im.width
    layer = Image.new("RGB", im.size)
    light = Image.new("RGB", im.size)
    draw = ImageDraw.Draw(layer)
    beams = ImageDraw.Draw(light)
    for x, phase, speed, size, up in motes:
        progress = (phase + t * speed) % 1
        y = (1 - progress if up else progress) * 315 + 32
        alpha = math.sin(math.pi * progress) ** 1.5
        fade = (1 - smooth((y - 275) / 85)) * smooth((y - 46) / 86)
        brightness = alpha * fade
        if up:
            color = (255, 254, 220)
            shape = [
                (x * width, y - size),
                (x * width - size * 0.88, y + size * 0.55),
                (x * width + size * 0.88, y + size * 0.55),
            ]
        else:
            color = (205, 139, 111)
            shape = [
                (x * width, y + size),
                (x * width - size * 0.9, y - size * 0.65),
                (x * width + size * 0.9, y - size * 0.65),
            ]
        draw.polygon(shape, tuple(round(c * brightness) for c in color))
        beams.line(
            (x * width, y, x * width, y + (32 if up else -45)),
            tuple(round(c * brightness * 0.5) for c in color),
            width=max(2, round(size * 0.8)),
        )
    return ImageChops.add(
        im,
        ImageChops.add(
            Image.blend(layer, layer.filter(ImageFilter.GaussianBlur(1.6)), 0.6),
            light.filter(ImageFilter.GaussianBlur(5)),
        ),
    )


def stars(im, rarity, drift):
    sprite = asset("star.webp", height=54)
    left = 246 if rarity == 6 else 269
    for i in range(rarity):
        put(im, sprite, left + drift + i * 44 - sprite.width / 2, 223 - sprite.height / 2)


@lru_cache(maxsize=2)
def lens_masks(size):
    width, height = size
    # Camera-space glow extends behind the result lettering; the brighter hot spots sit over the illustration.
    # Build the smooth fields at half size and upscale; narrow streaks are drawn separately.
    small = (width // 2, height // 2)

    def mask(lobes):
        im = Image.new("L", small)
        profiles = []
        for cx, cy, sx, sy, gain in lobes:
            cx += (width - 640) / 2
            px = [
                math.exp(-(((x * 2 - cx) / sx) ** 2) / 2) * gain
                for x in range(small[0])
            ]
            py = [math.exp(-(((y * 2 - cy) / sy) ** 2) / 2) for y in range(small[1])]
            profiles.append((px, py))
        im.putdata(
            [
                min(255, round(sum(px[x] * py[y] for px, py in profiles)))
                for y in range(small[1])
                for x in range(small[0])
            ]
        )
        return im.resize(size, Image.Resampling.BICUBIC)

    ambient = mask(
        [
            (218, 275, 74, 24, 71),
            (386, 259, 94, 37, 44),
            (513, 285, 45, 27, 32),
            (327, 185, 85, 88, 12),
        ]
    )
    bloom = mask(
        [
            (264, 225, 59, 77, 158),
            (325, 232, 117, 34, 85),
            (487, 258, 37, 46, 104),
            (145, 302, 36, 43, 118),
            (175, 285, 75, 34, 81),
            (321, 176, 45, 114, 62),
        ]
    )
    hot = mask(
        [
            (266, 224, 21, 27, 254),
            (287, 237, 38, 21, 181),
            (486, 252, 13, 22, 221),
            (140, 305, 22, 23, 203),
            (279, 140, 5, 53, 153),
        ]
    )
    streak = mask(
        [
            (283, 211, 257, 1.0, 146),
            (282, 246, 248, 0.9, 91),
            (288, 290, 204, 0.9, 77),
            (310, 232, 210, 8, 22),
            (266, 207, 4, 90, 116),
        ]
    )
    return ambient, bloom, hot, streak


def lens_light(im, t, strength):
    ambient, bloom, hot, streak = lens_masks(im.size)
    decay = max(0.0, t - 2.75)
    # Three lens reflections fade at different rates; the narrow lines linger after the large flash.
    factors = (
        0.96,
        1.15 * math.exp(-decay / 0.67),
        1.85 * math.exp(-decay / 0.39),
        1.35 * math.exp(-decay / 1.05),
    )
    composite = Image.new("L", im.size)
    for mask, factor in zip((ambient, bloom, hot, streak), factors):
        composite = ImageChops.add(
            composite,
            mask.point([min(255, round(i * factor * strength)) for i in range(256)]),
        )
    return ImageChops.add(
        im,
        Image.merge(
            "RGB",
            (
                composite,
                composite.point(lambda i: round(i * 0.98)),
                composite.point(lambda i: round(i * 0.91)),
            ),
        ),
    )


def glints(im, t, strength):
    elapsed = t - 2.45
    factor = strength * (1 - smooth((elapsed - 0.2) / 1.55))
    if factor <= 0:
        return im
    w = im.width
    layer = Image.new("RGB", im.size)
    d = ImageDraw.Draw(layer)
    # Low-contrast polygon reflections sit on the opposite side of the camera from each bright emitter.
    for x, y, rad, tint in [
        (8, 98, 31, (119, 90, 89)),
        (18, 193, 22, (170, 109, 95)),
        (116, 179, 16, (174, 155, 147)),
        (180, 181, 25, (168, 109, 96)),
        (194, 220, 27, (145, 113, 102)),
        (390, 39, 28, (124, 112, 114)),
    ]:
        px = x + (w - 640) / 2 + elapsed * 8
        py = y - elapsed * 5
        r = rad * (1 + elapsed * 0.06)
        points = [
            (
                px + r * math.cos(0.18 + j * math.tau / 6),
                py + r * math.sin(0.18 + j * math.tau / 6),
            )
            for j in range(6)
        ]
        d.polygon(points, tuple(round(v * factor * 0.63) for v in tint))
    return ImageChops.add(im, layer.filter(ImageFilter.GaussianBlur(0.9)))
