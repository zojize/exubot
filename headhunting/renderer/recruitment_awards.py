"""Compose recruitment certificates and operator tokens over the settled playfield."""
from functools import lru_cache
import practice_art
from sources import DATA, PRACTICE_OPERATORS

from PIL import Image, ImageFont

ASSETS = DATA / "renderer" / "assets"
ART = ASSETS / "award"
# Seconds after the white plateau gives way to the operator. Captured component
# contrast is normalized against its own settled frame; the two repeat rows fade together.
FIRST_SIX = ((.42, 0), (.45, .12), (.483, .30), (.517, .48), (.55, .61),
             (.583, .73), (.617, .81), (.65, .91), (.683, .96), (.733, .99), (.8, 1))
REPEAT_THREE = ((21/60, 0), (22/60, .26), (24/60, .35), (25/60, .48),
                (27/60, .65), (29/60, .75), (30/60, .84), (32/60, .91),
                (35/60, .95), (38/60, .98), (45/60, .99), (52/60, 1))
REPEAT_FOUR = ((.50, 0), (.517, .49), (.55, .71), (.583, .80),
               (.617, .87), (.65, .95), (.683, .98), (.733, 1))


REPEAT_FIVE = ((.45, 0), (28/60, .30), (29/60, .36), (.50, .46),
               (31/60, .58), (32/60, .62), (.55, .70), (34/60, .77),
               (35/60, .83), (.60, .84), (37/60, .94), (40/60, .96),
               (41/60, .99), (.70, 1))


def opacity(track, elapsed):
    if elapsed <= track[0][0]:
        return 0
    for (start, low), (end, high) in zip(track, track[1:]):
        if elapsed < end:
            return low + (high - low) * (elapsed - start) / (end - start)
    return 1


@lru_cache(maxsize=64)
def art(name):
    with Image.open(ART / name) as file:
        return file.copy()


@lru_cache(maxsize=2)
def face(weight):
    f = ImageFont.truetype(str(ASSETS / "NotoSansSC.ttf"), 72)
    f.set_variation_by_axes([weight])
    return f


def glyphs(text, width, height, weight=850):
    mask = face(weight).getmask(text, mode="L")
    image = Image.frombytes("L", mask.size, bytes(mask))
    ink = image.crop(image.getbbox())
    return ink.resize((width, height), Image.Resampling.LANCZOS)


def white_back(width):
    # Preserve the original four-sided soft drop shadow at the width of the actual name.
    sprite = art("nameplate.webp").convert("RGBA")
    native = Image.new("RGBA", (width * 2, sprite.height))
    native.paste(sprite.crop((0, 0, 14, 42)), (0, 0))
    native.paste(sprite.crop((14, 0, 15, 42)).resize((native.width-28, 42)), (14, 0))
    native.paste(sprite.crop((134, 0, 148, 42)), (native.width-14, 0))
    return native.resize((width, 21), Image.Resampling.LANCZOS)


def ink(layer, mask, xy, color):
    text = Image.new("RGBA", mask.size, color)
    text.putalpha(mask)
    layer.alpha_composite(text, xy)


@lru_cache(maxsize=64)
def item_row(icon_file, caption, count, first, english=False):
    row = Image.new("RGBA", (128, 66))
    # Content center is (576,250.5) for the bottom row in a 640 x 360 game viewport.
    black = art("panel.webp").resize((128, 45), Image.Resampling.LANCZOS)
    row.alpha_composite(black, (0, 12))
    key = icon_file.removesuffix(".png")
    if key in PRACTICE_OPERATORS:
        frame = "char_248_mgllan.png" if PRACTICE_OPERATORS[key]["rarity"] == 6 else "char_4105_almond.png"
        icon = practice_art.token(key, art(frame))
    else:
        icon = art(icon_file).convert("RGBA")
    size = (round(icon.width * 61 / max(icon.size)), round(icon.height * 61 / max(icon.size)))
    row.alpha_composite(icon.resize(size, Image.Resampling.LANCZOS),
                        (int(45.5 - size[0] / 2), round(32.5 - size[1] / 2)))
    if english:
        label = glyphs("First" if first else "Repeat", 21 if first else 33, 8)
        ink(row, label, (110 - label.width, 16), "white")
    else:
        ink(row, art("label-first.png" if first else "label-repeat.png"), (75, 17), "white")
    if count in (1, 5, 10, 15, 30):
        ink(row, art(f"count-{count}.png"), (93 if count < 10 else 86, 27), "white")
    else:
        mask = glyphs(f"+{count}", 14 if count < 10 else 21, 10, 700)
        ink(row, mask, (110-mask.width, 28), "white")
    if english:
        width = min(92, round(face(800).getlength(caption) * 11 / 72))
        text = glyphs(caption, width, 10, 800)
        box_width = width + 12
        text_xy = (round(77.5 - text.width / 2), 40)
    elif icon_file == "kernel/certificate.png":
        text = glyphs("通用凭证", 35, 8)
        box_width = 48
        text_xy = (60, 40)
    elif icon_file in ("distinction.png", "qualification.png"):
        text = art("name-gold.png" if icon_file == "distinction.png" else "name-green.png")
        box_width = 48
        text_xy = (60, 40)
    else:
        # The game centers the white strip on the same anchor for every operator.
        # Long names fit inside the right edge of this row.
        width = min(90, max(8, round(face(850).getlength(caption) * 8.5 / 72)))
        text = glyphs(caption, width, 8)
        box_width = width + 14
        text_xy = (round(77.5 - text.width / 2), 41)
    row.alpha_composite(white_back(box_width), (round(77.5-box_width / 2), 35))
    ink(row, text, text_xy, "black")
    return row


def draw_awards(im, operator_id, op, copies_before, since_color, *, classic=False, translated=None):
    """Draw the complete overlay last. since_color is zero on the first frame following the white plateau."""
    rarity = op["rarity"]
    track = {3: REPEAT_THREE, 4: REPEAT_FOUR, 5: REPEAT_FIVE}.get(rarity, FIRST_SIX) if copies_before else FIRST_SIX
    alpha = opacity(track, since_color + 1/60)
    if not alpha:
        return
    first = copies_before == 0
    if classic:
        amount = 10 if first else {3: 1, 4: 5, 5: 50, 6: 100}[rarity]
        certificate = "kernel/certificate.png"
    elif first:
        amount, certificate = 1, "distinction.png"
    else:
        amounts = {3: (5,5), 4: (30,30), 5: (5,8), 6: (10,15)}
        amount = amounts[rarity][int(copies_before >= 6)]
        certificate = "qualification.png" if rarity < 5 else "distinction.png"
    caption = {
        "kernel/certificate.png": "Universal Cert.",
        "distinction.png": "Distinction",
        "qualification.png": "Qualification",
    }[certificate] if translated else ""
    rows = [item_row(certificate, caption, amount, first, bool(translated))]
    token = operator_id + ".png"
    if classic:
        token = "kernel/" + token
    if not first:
        if translated:
            caption = "Kernel Token" if classic else "Operator Token"
        else:
            caption = op["name"] + ("的中坚信物" if classic else "的信物")
        rows.append(item_row(token, caption, 1, False, bool(translated)))
    for index, layer in enumerate(rows):
        mask = layer.getchannel("A")
        if alpha < 1:
            mask = mask.point(lambda value: round(value*alpha))
        im.paste(layer, (512, 216 + 60*(index+1-len(rows))), mask)
