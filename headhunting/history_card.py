"""Render Exubot's recruitment history as a Discord PNG from JSON on stdin."""
import argparse
from functools import lru_cache
import json
import os
from pathlib import Path
import re
import sys

from PIL import Image, ImageDraw, ImageFont

import practice_art
from sources import artwork_id

WIDTH = 760
MARGIN = 26
RIGHT = WIDTH - MARGIN
BG, PANEL, RAISED = "#161b20", "#22292f", "#2b343b"
TEXT, MUTED, TEAL = "#f5f6ef", "#b4c0c4", "#61ddc2"
GOLD, CORAL, BLUE = "#f4c16b", "#f58e77", "#91b4cf"
RARITIES = [(6, "六星", GOLD), (5, "五星", "#d8bb90"), (4, "四星", "#b4abdb"), (3, "三星", BLUE)]
MAX_BANNERS, MAX_ROWS = 4, 6
SYSTEM_FONTS = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/wenquanyi/wqy-zenhei/wqy-zenhei.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
)


@lru_cache(maxsize=4)
def font_path(assets):
    for path in (assets / "renderer/assets/NotoSansSC.ttf", *map(Path, SYSTEM_FONTS)):
        if not path.is_file():
            continue
        try:
            face = ImageFont.truetype(str(path), 24)
            # Earlier animation bundles subsetted the font to operator reveal subtitles.
            missing = bytes(face.getmask("\u0378"))
            if all(bytes(face.getmask(c)) != missing for c in "寻访均累歪录"):
                return path
        except (OSError, ValueError):
            continue
    raise RuntimeError("A Simplified Chinese font is required for the history card")


@lru_cache(maxsize=64)
def font(path, size, bold):
    index = 0
    if path.name == "Hiragino Sans GB.ttc":
        index = 2 if bold else 0
    elif path.name.startswith("NotoSansCJK-") and path.suffix == ".ttc":
        index = 2  # Simplified Chinese face in Noto's pan-CJK collection.
        heavier = path.with_name(path.name.replace("Regular", "Bold"))
        if bold and heavier.is_file():
            path = heavier
    face = ImageFont.truetype(str(path), size, index=index)
    try:
        face.set_variation_by_axes([700 if bold else 450])
    except (OSError, ValueError):  # Static system fonts have no variable axes.
        pass
    return face


@lru_cache(maxsize=2)
def latin_font(bold):
    paths = (
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    )
    return next((Path(p) for p in paths if Path(p).is_file()), None)


def short(text, face, width):
    text = " ".join(str(text).split())[:120]
    if face.getlength(text) <= width:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if face.getlength(text[:mid] + "…") <= width:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo] + "…"


def recent_banners(banners):
    remaining = MAX_ROWS
    visible = []
    banners = banners[:MAX_BANNERS]
    for i, banner in enumerate(banners):
        reserved = len(banners) - i - 1
        rows = banner["recent"][:remaining - reserved]
        visible.append((banner, rows))
        remaining -= max(1, len(rows))
    return visible


def interval_color(wait):
    return TEAL if wait <= 35 else GOLD if wait <= 55 else CORAL


def rate_up_line(category, en=False):
    known = category.get("knownSixes", 0)
    if not known:
        return ""
    featured = category.get("featured", known - category["offBanner"])
    missed = category["offBanner"]
    counts = (f"{featured:,} featured, {missed:,} off-banner" if en
              else f"UP {featured:,} 次，歪 {missed:,} 次")
    if known < category["sixes"]:
        counts += f" ({known:,} known)" if en else f"（已知 {known:,} 次）"
    return counts


@lru_cache(maxsize=24)
def portrait(assets, key):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key):
        return
    try:
        key = artwork_id(key)
        if key in practice_art.FRAMING:
            image = practice_art.portrait(key)
        else:
            path = assets / "renderer/assets/portraits" / (key + ".png")
            with Image.open(path) as source:
                image = source.convert("RGBA")
    except (ValueError, OSError):
        return
    w, h = image.size
    side = min(h, round(w * .86))
    left = (w - side) // 2
    top = max(0, min(h - side, round(h * .37 - side * .43)))
    return image.crop((left, top, left + side, top + side)).resize((48, 48), Image.Resampling.LANCZOS)


def render(data, assets):
    en = data.get("language") == "en"

    def pulls(n):
        if en:
            return "1 pull" if n == 1 else f"{n:,} pulls"
        return f"{n:,} 抽"

    path = font_path(assets)
    total = data["total"]
    counts = {int(k): n for k, n in data["counts"].items()}
    sixes = counts.get(6, 0)
    categories = sorted(data.get("categories", []), key=lambda x: -x["total"])
    show_categories = categories[:3] if len(categories) > 1 else []
    single_category = categories[0] if len(categories) == 1 else {}
    single_line = rate_up_line(single_category, en)
    groups = recent_banners(data.get("banners", []))
    filtered = bool(data.get("pool"))
    height = 396 + (112 if show_categories else 0) + (48 if single_line else 0)
    for _, rows in groups:
        height += 72 + 58 * max(1, len(rows))
    image = Image.new("RGB", (WIDTH, height), BG)
    draw = ImageDraw.Draw(image)

    def label(x, y, text, size=23, color=TEXT, bold=False, width=None, anchor="lm", wrap=False):
        face_path = path
        if en:
            # The CJK font lacks some letters in English codenames such as Młynar.
            if re.search(r"[À-ɏ]", text) and all(ord(c) <= 0x24f for c in text):
                face_path = latin_font(bold) or path
            text = text.replace("’", "'")[:120]
            if wrap and " " in text and font(face_path, 18, bold).getlength(text) > width:
                # Balance long English names across two lines without breaking words.
                face = font(face_path, 19, bold)
                split = min((i for i, c in enumerate(text) if c == " "),
                            key=lambda i: max(face.getlength(text[:i]), face.getlength(text[i + 1:])))
                label(x, y - 11, text[:split], 19, color, bold, width, anchor)
                label(x, y + 11, text[split + 1:], 19, color, bold, width, anchor)
                return
        face = font(face_path, size, bold)
        if width:
            while size > 16 and face.getlength(text[:120]) > width:
                size -= 1
                face = font(face_path, size, bold)
        value = short(text, face, width if width is not None else WIDTH)
        draw.text((x, y), value, fill=color, font=face, anchor=anchor)

    def box(x, y, w, h, fill, radius=12):
        draw.rounded_rectangle((x, y, x + w - 1, y + h - 1), radius=radius, fill=fill)

    # The header identifies whose local Discord history the card describes.
    owner = data.get("player") or ""
    heading = "Pull history" if en else "寻访记录"
    if owner:
        suffix = "'s pull history" if en else "的寻访记录"
        face = font(path, 29, True)
        heading = short(owner, face, 454 - face.getlength(suffix)) + suffix
    label(MARGIN, 37, heading, 29, bold=True, width=454)
    scope = data.get("pool") or ("All banners" if en else "全部卡池")
    # Keep the record number and date on one line for banners with the same name.
    edition = re.fullmatch(r"(.+?)\s*([（(][^()（）]+[）)])", scope)
    if edition and font(path, 18, False).getlength(scope) > 230:
        label(RIGHT, 25, edition[1], 20, MUTED, width=230, anchor="rm")
        label(RIGHT, 49, edition[2], 18, MUTED, width=230, anchor="rm")
    else:
        label(RIGHT, 37, scope, 22, MUTED, width=230, anchor="rm", wrap=True)

    box(MARGIN, 72, 708, 104, "#1d3937")
    box(MARGIN, 86, 5, 76, TEAL, 2)
    grade = data.get("grade") or ("Headhunting" if en else "寻访进行中")
    label(49, 107, grade, 34, TEAL, True, width=561)
    reason = data.get("ratingReason")
    if not reason:
        known = sum(c.get("knownSixes", 0) for c in categories)
        missed = sum(c.get("offBanner", 0) for c in categories)
        if en:
            reason = f"{total / sixes:.1f} pulls per 6★" if sixes else f"{pulls(total)}, no 6★ yet"
            if known:
                reason += f", {missed:,}/{known:,} off-banner"
        else:
            reason = f"平均 {total / sixes:.1f} 抽出六星" if sixes else f"已寻访 {total:,} 抽，暂未获得六星"
            if known:
                reason += f"，已知记录中歪 {missed:,} / {known:,} 次"
    label(49, 148, reason, 21, "#c6ded7", width=604)
    # A four-point star marks the rating panel.
    cx, cy = 691, 120
    for radius, color in [(26, "#3d736a"), (13, TEAL)]:
        draw.polygon([(cx, cy - radius), (cx + radius // 4, cy - radius // 4),
                      (cx + radius, cy), (cx + radius // 4, cy + radius // 4),
                      (cx, cy + radius), (cx - radius // 4, cy + radius // 4),
                      (cx - radius, cy), (cx - radius // 4, cy - radius // 4)], fill=color)

    metrics = ([("Total pulls", f"{total:,}"), ("6★ operators", f"{sixes:,}")] if en
               else [("累计寻访", pulls(total)), ("获得六星", f"{sixes:,} 次")])
    multi = data.get("multiSixTens", 0)
    if multi:
        metrics.append(("10-pulls with 2+ 6★", f"{multi:,}") if en else ("十连多金", f"{multi:,} 次"))
    elif data.get("sinceSix") is not None:
        metrics.append(("Since last 6★" if en else "当前已垫", pulls(data["sinceSix"])))
    else:
        metrics.append(("6★ rate" if en else "六星占比", f"{sixes / total * 100:.1f}%" if total else "0%"))
    for index, (title, value) in enumerate(metrics):
        x = MARGIN + index * 240
        box(x, 188, 228, 86, PANEL)
        label(x + 15, 211, title, 21, MUTED, width=200)
        label(x + 15, 246, value, 31, TEXT, True, width=200)

    y = 296
    rarities = [(f"{rarity}★" if en else name, counts.get(rarity, 0), color)
                for rarity, name, color in RARITIES]
    if data.get("unclassified", 0):
        rarities.append(("Unknown" if en else "星级未知", data["unclassified"], MUTED))
    step = 708 // len(rarities)
    for i, (name, count, color) in enumerate(rarities):
        x = MARGIN + i * step
        draw.ellipse((x, y - 5, x + 10, y + 5), fill=color)
        label(x + 17, y, f"{name} {count:,}", 21 if len(rarities) == 4 else 18, width=step - 21)
    y = 325
    if show_categories:
        w = (708 - 10 * (len(show_categories) - 1)) // len(show_categories)
        for i, cat in enumerate(show_categories):
            x = MARGIN + i * (w + 10)
            box(x, y, w, 96, PANEL)
            category = cat["name"].removesuffix(" Headhunting") if en else cat["name"]
            label(x + 13, y + 23, category, 22, MUTED, True, w - 24)
            label(x + 13, y + 56, pulls(cat["total"]), 27, bold=True, width=w - 24)
            detail = f"6★ {cat['sixes']:,}" if en else f"六星 {cat['sixes']:,}"
            if cat.get("knownSixes"):
                missed = f"{cat['offBanner']:,}"
                if cat["knownSixes"] < cat["sixes"]:
                    missed += f"/{cat['knownSixes']:,}"
                detail += f", {missed} off-banner" if en else f"，歪 {missed}"
            label(x + 13, y + 80, detail, 17, MUTED, width=w - 24)
        y += 112
    elif single_line:
        box(MARGIN, y, 708, 42, PANEL)
        category = single_category["name"].removesuffix(" Headhunting") if en else single_category["name"]
        label(41, y + 21, category, 21, MUTED, width=220)
        label(RIGHT - 15, y + 21, single_line, 21, width=435, anchor="rm")
        y += 48

    if groups and not filtered:
        label(MARGIN, y + 13, "Recent 6★ pulls" if en else "近期六星", 24, bold=True)
        label(RIGHT, y + 13, "Pulls between 6★ on each banner" if en else "同卡池出货间隔",
              20, MUTED, anchor="rm")
        y += 40
    for banner, rows in groups:
        panel_h = 60 + 58 * max(1, len(rows))
        box(MARGIN, y, 708, panel_h, PANEL)
        heading = "Pulls between 6★" if en else "近期六星出货间隔"
        label(42, y + 27, heading if filtered else banner["name"], 26, TEXT, True, 385, wrap=True)
        details = [] if filtered else [pulls(banner["total"])]
        if banner.get("sinceSix") is not None:
            if not filtered or data.get("multiSixTens") or data.get("sinceSix") is None:
                n = banner["sinceSix"]
                details.append(f"{n:,} since 6★" if en else f"已垫 {n:,} 抽")
        separator = ", " if en else "，"
        label(RIGHT - 15, y + 27, separator.join(details), 21, MUTED, width=272, anchor="rm")
        draw.line((42, y + 51, RIGHT - 15, y + 51), fill="#374148")
        if not rows:
            label(43, y + 82, "No 6★ records yet" if en else "暂无六星明细", 23, MUTED)
        for i, op in enumerate(rows):
            ry = y + 58 + i * 58
            icon = portrait(assets, op["id"])
            if icon is not None:
                box(42, ry, 48, 48, RAISED, 6)
                image.paste(icon, (42, ry), icon)
            name_x = 101 if icon is not None else 42
            tag_x = 308 if en else 344
            width = tag_x - 12 - name_x
            label(name_x, ry + 25, op["name"], 24, bold=True, width=width, wrap=True)
            multi = op.get("multi", 0)
            if op.get("featured") is not None:
                tag = ("Featured" if en else "UP") if op["featured"] else ("Off-banner" if en else "歪")
                label(tag_x, ry + (15 if multi > 1 else 25), tag, 19,
                      TEAL if op["featured"] else CORAL, True, width=419 - tag_x)
            if multi > 1:
                tag = f"{multi} in 10" if en else {2: "十连双金", 3: "十连三金"}.get(multi, "十连多金")
                label(tag_x, ry + (37 if op.get("featured") is not None else 25), tag, 17, GOLD)
            wait = op.get("wait")
            if wait is not None:
                start, full = 429, 181
                box(start, ry + 18, full, 15, "#374249", 7)
                length = max(5, round(full * min(wait / 100, 1)))
                box(start, ry + 18, length, 15, interval_color(wait), min(7, length // 2))
                value = pulls(wait)
            else:
                value = f"Pull #{op['draw']:,}" if en else f"第 {op['draw']:,} 抽"
            label(RIGHT - 15, ry + 25, value, 23, TEXT, True, 102 if en else 121, "rm")
        y += panel_h + 12

    return image.crop((0, 0, WIDTH, y + 9))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    assets = Path(os.environ.get("EXUBOT_HEADHUNTING_ASSETS") or
                  Path(__file__).resolve().parents[1] / "data/headhunting")
    report = json.load(sys.stdin)
    render(report, assets).save(args.output or sys.stdout.buffer, "PNG", compress_level=3)


if __name__ == "__main__":
    main()
