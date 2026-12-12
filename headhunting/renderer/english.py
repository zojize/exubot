"""English nameplates and offline recruitment text."""
from dataclasses import dataclass
from functools import lru_cache
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PROFESSIONS = {
    "CASTER": "Caster", "MEDIC": "Medic", "PIONEER": "Vanguard", "SNIPER": "Sniper",
    "SPECIAL": "Specialist", "SUPPORT": "Supporter", "TANK": "Defender", "WARRIOR": "Guard",
}


@dataclass(frozen=True)
class EnglishText:
    name: str
    line: str


@lru_cache(maxsize=1)
def operators():
    path = Path(__file__).resolve().parents[1] / "en.json"
    if not path.exists():
        return {}
    return json.loads(path.read_bytes())["operators"]


def recruitment_text(key, operator, name=None):
    entry = operators().get(key, {})
    profession = PROFESSIONS[operator["class"]]
    name = name or entry.get("name") or operator.get("codename") or profession
    line = entry.get("line") or f"{operator['rarity']}-star {profession} recruited."
    return EnglishText(name, line)


def wrap(text, width, measure):
    rows = []
    for word in text.split():
        if rows and measure(rows[-1] + " " + word) <= width:
            rows[-1] += " " + word
        else:
            rows.append(word)
    return rows


def latin_face(text, face, *, bold=False):
    # The bundled CJK face lacks the Polish stroke in Młynar.
    if "ł" in text:
        for path in ("Arial Bold.ttf", "DejaVuSans-Bold.ttf") if bold else ("Arial.ttf", "DejaVuSans.ttf"):
            try:
                return ImageFont.truetype(path, face.size)
            except OSError:
                continue
    return face


def lettering(text, face, width, height, *, dark=False):
    face = latin_face(text, face, bold=True)
    fill, edge = ("#17191d", "white") if dark else ("white", "#24262a")
    stroke = 3 if dark else 5
    x, y, r, b = face.getbbox(text, stroke_width=stroke)
    label = Image.new("RGBA", (r - x, b - y))
    ImageDraw.Draw(label).text((-x, -y), text, font=face, fill=fill, stroke_width=stroke, stroke_fill=edge)
    return label.resize((min(width, round(label.width / 4)), min(height, round(label.height / 4))),
                        Image.Resampling.LANCZOS)


def title(name, font):
    # Keep the right edge clear of the certificate panel, even on long alternate names.
    top, _, bottom = name.partition(" the ")
    if bottom:
        bottom = "the " + bottom
    elif len(name) > 10 and " " in name:
        top, bottom = name.split(" ", 1)
    plate = Image.new("RGBA", (167, 57))
    main = lettering(top, font(136, 800), 165, 36)
    plate.alpha_composite(main, (2, 36 - main.height))
    if bottom:
        plate.alpha_composite(lettering(bottom, font(67, 700), 165, 18), (2, 37))
    return plate


def class_label(profession, badge, font):
    # The right square of each class sprite is language independent.
    label = lettering(PROFESSIONS[profession].upper(), font(60, 800), 96, 16, dark=True)
    icon = badge.crop((badge.width - 38, 0, badge.width, badge.height))
    sprite = Image.new("RGBA", (label.width + 40, badge.height))
    sprite.alpha_composite(label, (0, (badge.height - label.height) // 2))
    sprite.alpha_composite(icon, (label.width + 2, 0))
    return sprite
