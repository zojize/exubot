"""Render one operator's recruitment animation, on demand, at 640 × 360."""

import json
import math
import os
import random
import re
import subprocess
import uuid
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFont

from . import english, scene, recruitment_awards
import practice_art
from sources import DATA, PRACTICE_OPERATORS, render_operators

ROOT = DATA / "renderer"
ASSETS = ROOT / "assets"
OPERATORS = render_operators()
POSITIONS = json.loads((ROOT / "positions.json").read_text("utf-8"))
NAME_BOUNDS = json.loads((ASSETS / "operator_names.json").read_text("utf-8"))
DIALOGUE_START = 0.44
LETTERS_PER_SECOND = 25
ENGLISH_LETTERS_PER_SECOND = 34
ENGLISH_WIDTH = 592
SIZE = (640, 360)
FPS = 60
LINEUP_LEAD_FRAMES = 20

# Silhouette fade-in, first star, flash ignition, peak white, and switch to the
# color plate, measured on the respective uncut 60 Hz rarity introductions.
TIMELINE = {
    3: (0.20, 0.64, 1.49, 2.03, 156 / 60),
    4: (0.10, 0.48, 1.39, 1.98, 151 / 60),
    5: (0.22, 0.58, 1.50, 2.05, 153 / 60),
    6: (0.22, 0.55, 1.43, 2.04, 155 / 60),
}
RADIANCE = {3: 0.37, 4: 0.53, 5: 0.75, 6: 1.0}
# Visible illustration bounds matched to first-acquisition and repeat-recruitment captures.
MEASURED = {
    "char_1029_yato2": (204, 32, 496),
    "char_225_haak": (255, 31, 451),
    "char_103_angel": (234, 34, 505),
    "char_136_hsguma": (206, 36, 460),
    "char_416_zumama": (174, 19, 505),
    "char_237_gravel": (197, 48, 420),
    "char_123_fang": (164, 43, 441),
    "char_282_catap": (221, 48, 435),
    "char_240_wyvern": (93, 47, 467),
    "char_214_kafka": (224, 50, 406),
    "char_181_flower": (173, 27, 422),
    "char_210_stward": (274, 36, 480),
    "char_120_hibisc": (286, 36, 447),
    "char_209_ardign": (245, 33, 464),
    "char_337_utage": (258, 55, 360),
    "char_277_sqrrel": (240, 56, 316),
    "char_166_skfire": (124, 48, 470),
    "char_484_robrta": (245, 62, 424),
}
# Ineligible for a line break at the start or end of a CJK text row.
CLOSE = frozenset("。，、；：！？）》」』】”’％…")
OPEN = frozenset("（《「『【“‘")


@lru_cache(maxsize=24)
def font(px, weight):
    face = ImageFont.truetype(str(ASSETS / "NotoSansSC.ttf"), px)
    face.set_variation_by_axes([weight])
    return face


@lru_cache(maxsize=24)
def figure(operator_id):
    if operator_id in PRACTICE_OPERATORS:
        return practice_art.figure(operator_id)
    if operator_id in MEASURED:
        x, y, h = MEASURED[operator_id]
    else:
        anchor = POSITIONS.get(operator_id)
        original = scene.asset(operator_id + ".png")
        if anchor:
            center_x, center_y, crop_scale = anchor
            scale = min(1.22, max(0.56, 0.48 / crop_scale))
            x, y = 347 - center_x * scale, 119 - center_y * scale
            h = round(original.height * scale)
        else:
            h = 465
            x = 347 - original.width / original.height * h * 0.5
            y = 29
    return scene.asset(operator_id + ".png", height=h), x, y


@lru_cache(maxsize=48)
def motes(seed):
    rng = random.Random(seed)
    return [
        (
            rng.random(),
            rng.random(),
            rng.uniform(0.075, 0.15),
            rng.uniform(2, 8),
            i % 3 == 0,
        )
        for i in range(44)
    ]


@lru_cache(maxsize=48)
def backdrop(operator_id):
    op = OPERATORS[operator_id]
    rank = op["rarity"]
    im = scene.asset(f"entrances/room-{rank}.webp", crop=False).convert("RGB")
    if operator_id in PRACTICE_OPERATORS:
        return im
    badge = (
        "camp_action4.png"
        if operator_id == "char_1029_yato2"
        else f"camp_{op['faction']}.webp"
    )
    if operator_id in {"char_240_wyvern", "char_123_fang", "char_282_catap"}:
        scene.put(im, scene.asset("camp_rhodes_recruitment.webp", height=191), 135, 43)
    elif operator_id in {"char_210_stward", "char_120_hibisc"}:
        scene.put(im, scene.asset(badge, height=185), 151, 60)
    elif op["faction"] == "kazimierz":
        scene.put(im, scene.asset(badge, height=221), 163, 35)
    else:
        scene.put(im, scene.asset(badge, height=166), 154, 64)
    return im


@lru_cache(maxsize=1)
def name_atlas():
    with Image.open(ASSETS / "operator_names.webp") as source:
        return source.convert("RGBA")


@lru_cache(maxsize=32)
def op_title(operator_id):
    if operator_id in PRACTICE_OPERATORS:
        return practice_art.image(operator_id, "title")
    return name_atlas().crop(NAME_BOUNDS[operator_id])


@lru_cache(maxsize=8)
def class_icon(profession):
    name = "profession_" + profession.lower() + ".webp"
    badge = scene.asset(name, crop=False)
    return badge.resize(
        (round(badge.width * 0.505), round(badge.height * 0.505)), Image.Resampling.LANCZOS
    )


@lru_cache(maxsize=64)
def dialogue(operator_id, translated=None):
    if translated:
        # A wider measure leaves room for complete English words.
        for px in (14, 13, 12):
            face = font(px * 4, 500)
            rows = english.wrap(translated.line, ENGLISH_WIDTH * 4, face.getlength)
            if len(rows) <= 3:
                break
        return rows, px
    source = (
        OPERATORS[operator_id]["line"]
        .replace("Dr.{@nickname}", "博士")
        .replace("{@nickname}", "博士")
    )
    text = re.sub(r"\s+", " ", source).strip()
    # Keep the full authored sentence at the final frame, including long operators'
    # introductions. Reserve three rows before reducing the text size.
    for px in (12, 11, 10, 9):
        f = font(px * 4, 500)
        rows = [""]
        advances = {c: f.getlength(c) / 4 for c in set(text)}
        width = 0
        for char in text:
            w = advances[char]
            if rows[-1] and width + w > 420 and char not in CLOSE:
                if rows[-1][-1] in OPEN:
                    last = rows[-1][-1]
                    rows[-1] = rows[-1][:-1]
                    rows.append(last)
                    width = advances[last]
                else:
                    rows.append("")
                    width = 0
            rows[-1] += char
            width += w
        if len(rows) <= 3:
            break
    # For exceptionally long lines, show pages with enough time to read them.
    return rows, px


def duration(operator_id, *, lineup=False, translated=None):
    text = translated.line if translated else OPERATORS[operator_id]["line"]
    rows, _ = dialogue(operator_id, translated)
    speed = ENGLISH_LETTERS_PER_SECOND if translated else LETTERS_PER_SECOND
    # The video can finish and hold on the last line during a stepped ten-pull.
    return (
        TIMELINE[OPERATORS[operator_id]["rarity"]][-1]
        + (LINEUP_LEAD_FRAMES / FPS if lineup else 0)
        + DIALOGUE_START
        + max(1.65, len(text) / speed)
        + 0.6
        + max(0, (len(rows) - 1) // 3) * 0.8
    )


@lru_cache(maxsize=1)
def gradient():
    return scene.asset("sprite_avg_cutscene.webp", width=640, height=90, crop=False).getchannel("A")


@lru_cache(maxsize=192)
def title_sprites(operator_id, first_hire, phase, translated=None):
    profession = OPERATORS[operator_id]["class"]
    badge = class_icon(profession)
    if translated:
        badge = english.class_label(profession, badge, font)
        label = english.title(translated.name, font)
    else:
        label = op_title(operator_id)
    # Leave a transparent border for the fractional translation at the right edge.
    left = Image.new("RGBA", (badge.width + 2, 64))
    left.alpha_composite(badge, (0, 0))
    if first_hire:
        new = scene.asset("sprite_new.webp", width=57, height=24, crop=False)
        left.alpha_composite(new, (badge.width - 58, 36))
    right = Image.new("RGBA", (label.width + 2, label.height))
    right.alpha_composite(label)
    if phase:
        transform = (1, 0, -phase / 16, 0, 1, 0)
        left = left.transform(left.size, Image.Transform.AFFINE, transform, Image.Resampling.BICUBIC)
        right = right.transform(right.size, Image.Transform.AFFINE, transform, Image.Resampling.BICUBIC)
    return left, right, badge.width


@lru_cache(maxsize=1)
def name_glow():
    # The horizontal light under the names is narrow vertically and feathered on the sides.
    mask = Image.new("L", (81, 19))
    mask.putdata([
        round(255 * max(0, (math.exp(-((x - 40) / 25) ** 2) - 0.08) / 0.92)
              * max(0, (math.exp(-((y - 9) / 4.2) ** 2) - 0.01) / 0.99))
        for y in range(19) for x in range(81)
    ])
    return mask.resize((242, 56), Image.Resampling.BICUBIC)


def titleplate(im, operator_id, t, copies, translated=None):
    rank = OPERATORS[operator_id]["rarity"]
    # The class block emerges from the flash before the white lettering gains an edge.
    start = {3: 4, 4: 10, 5: 11, 6: 11}[rank]
    age = round(t * FPS) - start
    if age < 0:
        return
    position, phase = divmod(round((316.7 + min(t, 30) * 2.67) * 16), 16)
    badge, label, badge_width = title_sprites(operator_id, copies == 0, phase, translated)
    glow = 0.66 * scene.smooth((age - 5) / 14) * (1 - scene.smooth((age - 34) / 45))
    if glow > 0:
        mask = name_glow().point(lambda value: round(value * glow))
        y = 243 + round(6 * scene.smooth((age - 12) / 49))
        im.paste((255, 254, 253), (229, y, 229 + mask.width, y + mask.height), mask)
    # The broad flare on the class passes twice. The second reflection is brief.
    hot = max(0.0, 0.67 - age / 27)
    reflection = 0.29 * max(0.0, 1 - abs(age - 44) / 7)
    # Thin gray outlines and the Roman codename need longer to emerge against the light.
    first_contrast = {3: 0.59, 4: 0.71, 5: 0.85, 6: 0.75}[rank]
    edge = (1 - first_contrast * scene.smooth((age - 4) / 13)
            - (1 - first_contrast) * scene.smooth((age - 28) / 51))
    # The title atlas has a two-pixel left gutter for the outline at the ink edge.
    for sprite, x, glare in ((badge, position - badge_width + 1, hot + reflection),
                             (label, position - 2, edge)):
        if glare > 0:
            warm = min(1.0, glare * 1.07)
            color = (round(255 * warm), round(255 * glare), round(255 * glare))
            bright = ImageChops.screen(sprite.convert("RGB"), Image.new("RGB", sprite.size, color))
            im.paste(bright, (x, 245), sprite.getchannel("A"))
        else:
            scene.put(im, sprite, x, 245)


@lru_cache(maxsize=192)
def subtitle_row(line, px):
    face = english.latin_face(line, font(px * 4, 500))
    advances = [0.0]
    for char in line:
        advances.append(advances[-1] + face.getlength(char) / 4)
    width = max(1, round(advances[-1] + 2))
    mask = Image.new("L", (width * 4, (px + 3) * 4))
    # The baseline stays put when the first revealed character is punctuation.
    ImageDraw.Draw(mask).text((0, px * 4 - 6), line, font=face, fill=255, anchor="ls")
    return mask.resize((width, px + 3), Image.Resampling.LANCZOS), advances


def subtitle(im, operator_id, t, translated=None):
    if t < DIALOGUE_START:
        return
    g = gradient()
    fade = min(1, (t - DIALOGUE_START) / 0.16)
    if fade < 1:
        g = g.point(lambda v: round(v * fade))
    im.paste((0, 0, 0), (0, 270, 640, 360), g)
    rows, px = dialogue(operator_id, translated)
    count = int((t - DIALOGUE_START) * (ENGLISH_LETTERS_PER_SECOND if translated else LETTERS_PER_SECOND))
    max_row = min(len(rows), 3)
    top = (324 if translated else 327) - max(0, max_row - 2) * (px + 4)
    page_start = 0
    while page_start + 3 < len(rows):
        length = sum(map(len, rows[page_start:page_start + 3]))
        if count <= length:
            break
        count -= length
        page_start += 3
    visible = rows[page_start:page_start + 3]
    prepared = [subtitle_row(line, px) for line in visible]
    # The game centers the completed block once. Shortening the drawn string
    # while typing must not move its origin or re-center a short final row.
    center, width = (320, ENGLISH_WIDTH) if translated else (330, 420)
    left = round(center - min(width, max(advances[-1] for _, advances in prepared)) / 2)
    for i, (mask, advances) in enumerate(prepared):
        if count <= 0:
            break
        chars = len(advances) - 1
        if count < chars:
            mask = mask.crop((0, 0, round(advances[count]), mask.height))
        y = top + (px + 4) * i
        im.paste((246, 246, 246), (left, y, left + mask.width, y + mask.height), mask)
        count -= chars


@lru_cache(maxsize=4)
def exposure_sheet(rarity):
    with Image.open(ASSETS / "entrances" / f"light-{rarity}.png") as source:
        return source.convert("RGB")


def color_exposure(frame, rarity, index):
    # Apply the recovering camera exposure to the scene, below the game's overlay.
    sheet = exposure_sheet(rarity)
    if not 0 <= index < sheet.height // 27:
        return frame
    mask = sheet.crop((0, index * 27, 48, (index + 1) * 27))
    return ImageChops.screen(frame, mask.resize(frame.size, Image.Resampling.BICUBIC))


def render_frame(
    operator_id, elapsed_seconds, *, first_hire=True, seed=0, copies_before=None, lineup=False, classic=False,
    translated=None
):
    if operator_id not in OPERATORS:
        raise ValueError(f"Unknown operator: {operator_id}")
    t = max(0, float(elapsed_seconds))
    if lineup:
        t -= LINEUP_LEAD_FRAMES / FPS
        if t < 0:
            return Image.new("RGB", SIZE, "black")
    rank = OPERATORS[operator_id]["rarity"]
    cut = TIMELINE[rank][-1]
    if t < cut:
        return entrance_frame(rank, min(round(cut * FPS) - 1, int(t * FPS + 1e-6))).copy()
    since = t - cut
    copies = (
        int(not first_hire) if copies_before is None else max(0, int(copies_before))
    )
    im = scene.particles(backdrop(operator_id), t, motes(seed))
    art, x, y = figure(operator_id)
    drift = min(since, 30) * 1.33
    scene.put(im, art, x + drift, y)
    scene.stars(im, rank, drift)
    phase = 2.45 + since
    # The recovering exposure already contains the broad white flare. Only its
    # narrow lens streaks remain independent as the room darkens.
    early, settled = {3: (.25, 1.0), 4: (.25, 1.0), 5: (.15, .95), 6: (.22, .50)}[rank]
    gain = early + (settled - early) * scene.smooth((since - .65) / 1.0)
    im = scene.lens_light(im, phase, RADIANCE[rank] * gain)
    im = scene.glints(im, phase, RADIANCE[rank])
    im = color_exposure(im, rank, round(since * FPS))
    titleplate(im, operator_id, since, copies, translated)
    subtitle(im, operator_id, since, translated)
    recruitment_awards.draw_awards(im, operator_id, OPERATORS[operator_id], copies, since,
                                   classic=classic, translated=translated)
    return im


@lru_cache(maxsize=20)
def entrance_frame(rank, frame):
    # Individual seeks are for frame inspection. Video encoding reads the shared movie once.
    raw = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-ss', f'{frame / FPS:.8f}', '-i',
        str(ASSETS / 'entrances' / f'{rank}.mp4'), '-frames:v', '1',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ])
    return Image.frombytes('RGB', SIZE, raw)


def render_video(
    operator_id, destination, *, first_hire=True, seed=0, copies_before=None, lineup=False, classic=False, fps=FPS,
    translated=None
):
    """Encode a new draw to destination. Concurrent encodes never expose partial videos."""
    if fps <= 0 or FPS % fps:
        raise ValueError("Reveal frame rate must divide the source frame rate")
    dest = Path(destination)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.{uuid.uuid4().hex}.mp4")
    frames = math.ceil(duration(operator_id, translated=translated) * FPS)
    rarity = OPERATORS[operator_id]["rarity"]
    first_color = round(TIMELINE[rarity][-1] * FPS)
    # The game holds black longer between two portraits in a ten-pull.
    lead = f"tpad=start={LINEUP_LEAD_FRAMES}:color=black," if lineup else ""
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", str(ASSETS / "entrances" / f"{rarity}.mp4"),
        "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", "640x360",
        "-framerate", str(fps), "-i", "pipe:0",
        "-filter_complex",
        f"[0:v]{lead}fps={fps},setsar=1[entry];[1:v]scale=out_color_matrix=bt709:out_range=tv,"
        "format=yuv420p,setsar=1[color];[entry][color]concat=n=2:v=1:a=0",
        "-an", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "17",
        "-g", str(FPS // 2), "-pix_fmt", "yuv420p", "-colorspace", "bt709",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", str(tmp),
    ]
    try:
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
            try:
                for n in range(first_color, frames, FPS // fps):
                    im = render_frame(
                        operator_id,
                        n / FPS,
                        first_hire=first_hire,
                        seed=seed,
                        copies_before=copies_before,
                        classic=classic,
                        translated=translated,
                    )
                    proc.stdin.write(im.tobytes())
            finally:
                proc.stdin.close()
            if proc.wait():
                raise RuntimeError("FFmpeg failed to encode the operator reveal")
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)
    return dest
