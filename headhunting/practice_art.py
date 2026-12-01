"""Framing for the standing illustrations in HG's December 2026 operator profiles."""
from functools import lru_cache
import os
from pathlib import Path

from PIL import Image, ImageDraw

ASSETS = Path(os.environ.get("EXUBOT_HEADHUNTING_PRACTICE_ASSETS") or
              Path(__file__).resolve().parents[1] / "data/headhunting-practice")

# Panel coordinates and eye midpoint, measured on each original 1000 × 2100 profile.
# Scale places the head in the same band as the regular 640 × 360 recruitment shots.
FRAMING = {
    "practice_morpheus": ((215, 503, 1000, 1376), (626, 638), 0.43),
    "practice_roland": ((400, 432, 898, 1472), (633, 601), 0.47),
}

# Eye height and illustration scale in the 184 × 369 ten-pull portrait.
LINEUP_FRAMING = {
    "practice_morpheus": (135, 1.16),
    "practice_roland": (131, 1.17),
}


@lru_cache(maxsize=4)
def image(key, kind):
    with Image.open(ASSETS / f"{key}-{kind}.png") as source:
        return source.convert("RGBA")


def place_eyes(key, target, scale):
    crop, eye, _ = FRAMING[key]
    x = (eye[0] - crop[0]) * scale
    y = (eye[1] - crop[1]) * scale
    original = image(key, "figure")
    resized = original.resize((round(original.width * scale), round(original.height * scale)),
                              Image.Resampling.LANCZOS)
    return resized, round(target[0] - x), round(target[1] - y)


@lru_cache(maxsize=2)
def figure(key):
    return place_eyes(key, (348, 96), FRAMING[key][2])


@lru_cache(maxsize=2)
def portrait(key):
    canvas = Image.new("RGBA", (184, 369))
    eye_y, scale = LINEUP_FRAMING[key]
    art, x, y = place_eyes(key, (91, eye_y), scale)
    canvas.alpha_composite(art, (x, y))
    return canvas


def token(key, template):
    # Preserve the rarity-specific token frame. Replace the full portrait inside its bezel.
    icon = template.convert("RGBA").resize((128, 128), Image.Resampling.LANCZOS)
    inside = Image.new("L", icon.size)
    ImageDraw.Draw(inside).polygon(((39, 50), (71, 82), (39, 114), (7, 82)), fill=255)
    center = Image.new("RGBA", icon.size, (60, 55, 53, 255))
    art, x, y = place_eyes(key, (39, 82), FRAMING[key][2] * .69)
    center.alpha_composite(art, (x, y))
    icon.paste(center, mask=inside)
    return icon
