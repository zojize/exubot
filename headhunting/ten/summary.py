"""Render a ten-pull result from the ordered operators selected when the bag dropped."""
from functools import lru_cache
import math
from random import Random

from PIL import Image, ImageChops, ImageDraw, ImageFilter

import practice_art
from sources import PRACTICE_OPERATORS
from .common import ASSETS, RENDERER, SCREEN, asset, catalog, validate, video

DURATION = 2.35
# Measured at 30 fps on the alternating column entrance, in a 640 × 360 viewport.
OFFSETS = (-27, 83, -26, 78, -63, 30, -28, 80, -44, 91)
SETTLE = (1, .90, .85, .81, .73, .65, .58, .515, .455, .406, .36, .312, .276,
          .24, .204, .168, .144, .12, .097, .084, .06, .048, .036, .036, .024, .012, 0)


def settle_offset(elapsed):
    pos = max(0, min(elapsed * 30, len(SETTLE) - 1))
    i = int(pos)
    return SETTLE[i] + (SETTLE[min(i + 1, len(SETTLE) - 1)] - SETTLE[i]) * (pos - i)


@lru_cache(maxsize=80)
def card(key, width, offset=30):
    tier = catalog()[key]['rarity']
    backdrop = {3: 'low_1_3', 4: 'four', 5: 'five', 6: 'five'}[tier]
    plate = asset('result_back_' + backdrop).crop((9, 0, 131, 369)).resize((width * 2, 370), Image.Resampling.LANCZOS)
    if key in PRACTICE_OPERATORS:
        portrait = practice_art.portrait(key)
    else:
        with Image.open(RENDERER / 'assets' / 'portraits' / (key + '.png')) as source:
            portrait = source.convert('RGBA').resize((184, 369), Image.Resampling.LANCZOS)
    plate.alpha_composite(portrait, (-offset, -2))
    return plate.resize((width, 185), Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(.25))


@lru_cache(maxsize=8)
def badge(profession):
    result = Image.new('RGBA', (45, 45), (253, 253, 253, 255))
    glyph = asset('class_' + profession.lower()).resize((40, 40), Image.Resampling.LANCZOS)
    result.paste((4, 4, 4, 255), (2, 2, 42, 42), glyph.getchannel('A'))
    return result


@lru_cache(maxsize=1)
def badge_shadow():
    shadow = Image.new('RGBA', (57, 60))
    ImageDraw.Draw(shadow).rectangle((5, 7, 50, 53), fill=(0, 0, 0, 202))
    return shadow.filter(ImageFilter.GaussianBlur(2.1))


@lru_cache(maxsize=4)
def stars(tier):
    strip = asset(f'result_star_{tier}')
    return strip.resize((round(strip.width * .47), round(strip.height * .47)), Image.Resampling.LANCZOS)


@lru_cache(maxsize=9)
def lighting_frames(kind, tier):
    frames = []
    interval = 165 if kind == 'pillar' else 33
    with Image.open(ASSETS / f'{kind}_{tier}.webp') as source:
        for index in range(source.n_frames):
            source.seek(index)
            image = source.convert('RGBA')
            steps = max(1, round(source.info['duration'] / interval))
            frames.extend([image] * steps)
    return frames


def gradient_beam(sample, width, tier, edges):
    # Only the central strip above the stars contains unobstructed light. The
    # captured lower half also contains a different card's badge and the room.
    strip = sample.crop((sample.width // 4, 0, sample.width * 3 // 4, 76)).convert('RGBa')
    stops = strip.resize((1, 19), Image.Resampling.BOX)
    profile = Image.new('RGBa', (1, 21))
    profile.paste(stops)
    last, previous = stops.getpixel((0, 18)), stops.getpixel((0, 17))
    for step in (1, 2):
        profile.putpixel((0, 18 + step), tuple(max(0, min(255, a + step * (a - b)))
                                               for a, b in zip(last, previous)))
    # The cream column reaches farther above and below the portraits than violet.
    upper_height = 108 if tier == 5 else 84
    upper = profile.resize((width, upper_height), Image.Resampling.BICUBIC).convert('RGBA')
    upper = upper.crop((0, upper_height - 84, width, upper_height))
    if tier == 5:
        # The source stays cream near the stars and becomes warmer in the tail.
        red, green, blue, alpha = upper.split()
        blue = ImageChops.multiply(blue, alpha.point(lambda v: 225 + round(30 * v / 255)))
        alpha = alpha.point(lambda v: round(v * (1 + .14 * (1 - v / 255))))
        upper = Image.merge('RGBA', (red, green, blue, alpha))
    reflection = upper.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    ramp = Image.linear_gradient('L').transpose(Image.Transpose.FLIP_TOP_BOTTOM).resize(reflection.size)
    if tier == 4:
        # Violet is reflected more darkly as it recedes across the floor.
        shade = ramp.point(lambda v: max(166, v)).convert('RGB')
        alpha = ImageChops.multiply(reflection.getchannel('A'), ramp)
        reflection = ImageChops.multiply(reflection.convert('RGB'), shade).convert('RGBA')
    else:
        # The stronger gold light holds past the class badge before fading.
        alpha = ImageChops.multiply(reflection.getchannel('A'), ramp.point(lambda v: min(255, round(v * 2.4))))
    reflection.putalpha(alpha)
    beam = Image.new('RGBA', (width, SCREEN[1]))
    beam.paste(upper)
    beam.paste(reflection.crop((0, 0, width, 1)).resize((width, 18)), (0, 267))
    beam.paste(reflection, (0, 285))
    # Most of the width stays lit. The violet hotspot is narrower than the cream
    # one, and adjacent panels retain a faint, one-pixel divider.
    edge = Image.new('L', (width, 1), 255)
    depth = .31 if tier == 4 else .09
    edge.putdata([round(255 * (1 - depth * (2 * (x + .5) / width - 1) ** 2)) for x in range(width)])
    edge.putpixel((0, 0), round(edge.getpixel((0, 0)) * (.75 if edges[0] else .88)))
    if edges[1]:
        edge.putpixel((width - 1, 0), round(edge.getpixel((width - 1, 0)) * .82))
    beam.putalpha(ImageChops.multiply(beam.getchannel('A'), edge.resize(beam.size)))
    return beam


@lru_cache(maxsize=256)
def lighting(kind, tier, frame, width, edges=(True, True)):
    image = lighting_frames(kind, tier)[frame]
    if tier in (4, 5) and kind in ('beam_flash', 'pillar'):
        return gradient_beam(image, width, tier, edges)
    return image if image.width == width else image.resize((width, image.height), Image.Resampling.BILINEAR)


@lru_cache(maxsize=32)
def mote_paths(tier, column, width):
    rng = Random((column + 1) * 32 + tier)
    length = (1.5, 2.7) if tier == 5 else (.9, 1.7)
    return [(rng.randrange(3, width - 3), rng.random(), rng.uniform(.24, .45), rng.uniform(*length))
            for _ in range(16 if tier == 5 else 7)]


def column_beam(tiers, i, flash_frame, elapsed, width):
    tier = tiers[i]
    edges = (i == 0 or tiers[i - 1] != tier, i + 1 == len(tiers) or tiers[i + 1] != tier)
    if flash_frame <= 32:
        light = lighting('beam_flash', tier, flash_frame, width, edges)
    elif tier == 6:
        phase = int((elapsed - 2.2) * 6 + i * 2) % 8
        light = lighting('pillar', tier, phase, width)
    else:
        # Flash frame 18 and pillar sample 0 are the same instant in the capture.
        # Continue that clock when switching to the six-Hz samples.
        phase = (elapsed * 30 - 34 - 18) / 5
        step = math.floor(phase)
        light = Image.blend(lighting('pillar', tier, step % 8, width, edges),
                            lighting('pillar', tier, (step + 1) % 8, width, edges), phase - step)
    if tier == 6:
        return light
    glints = Image.new('RGBA', light.size)
    color = (255, 247, 218) if tier == 5 else (229, 199, 255)
    gain = min(1, flash_frame / 15) * (245 if tier == 5 else 150)
    for k, (x, offset, rate, radius) in enumerate(mote_paths(tier, i, width)):
        age = (elapsed * rate + offset) % 1
        y = (82 if k % 2 == 0 else 348) - 81 * age
        opacity = gain * math.sin(math.pi * age)
        for row in range(math.ceil(y - radius), math.floor(y + radius) + 1):
            core = opacity * (1 - abs(row - y) / radius)
            glints.putpixel((x, row), (*color, round(core)))
            for side in (x - 1, x + 1):
                glints.putpixel((side, row), (*color, round(core * .22)))
    return Image.alpha_composite(light, glints)


def render_summary(operator_ids, elapsed=2.0, size=SCREEN):
    keys = validate(operator_ids)
    tiers = [catalog()[key]['rarity'] for key in keys]
    base = asset('room').copy()
    fall = settle_offset(elapsed)
    flash_frame = round(elapsed * 30) - 34
    for i, key in enumerate(keys):
        x = round(14 + i * 61.3)
        width = round(14 + (i + 1) * 61.3) - x
        offset = OFFSETS[i] * fall
        y = round(82.7 - offset)
        data = catalog()[key]
        tier = tiers[i]
        if tier > 3 and flash_frame >= 0:
            base.alpha_composite(column_beam(tiers, i, flash_frame, elapsed, width), (x, 0))
        portrait_offset = round(2 * (x - (0.2 + i * 61.07)))
        base.alpha_composite(card(key, width, portrait_offset), (x, y))
        strip = stars(tier)
        base.alpha_composite(strip, (x + (width - strip.width) // 2, y - strip.height // 2))
        bx, by = round(22.4 + i * 61.12), round(244 + offset)
        base.alpha_composite(badge_shadow(), (bx - 5, by - 4))
        base.alpha_composite(badge(data['class']), (bx, by))
        if tier > 3 and flash_frame >= 0:
            shimmer = lighting('flash', tier, min(32, flash_frame), width)
            base.alpha_composite(shimmer, (x, 82))
    image = base.convert('RGB')
    return image if size == SCREEN else image.resize(size, Image.Resampling.LANCZOS)


def render_summary_video(operator_ids, destination, fps=30, size=SCREEN):
    keys = validate(operator_ids)
    frames = (render_summary(keys, i / fps, size) for i in range(math.ceil(fps * DURATION)))
    return video(frames, destination, fps)
