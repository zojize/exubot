"""Published illustrations used by preview recruits until the CN catalog arrives."""
from functools import lru_cache
import os
from pathlib import Path

from PIL import Image, ImageOps


ASSETS = Path(os.environ.get("EXUBOT_HEADHUNTING_PRACTICE_ASSETS") or
              Path(__file__).resolve().parents[1] / "data/headhunting-practice")

# The faces are offset to the left of the names on the official 1000 × 2100 cards.
PORTRAIT_BOUNDS = {
    "practice_morpheus": (68, 486, 514, 1837),
    "practice_roland": (96, 340, 534, 1668),
}


@lru_cache(maxsize=2)
def illustration(key):
    with Image.open(ASSETS / f"{key}-reveal.png") as poster:
        return poster.convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)


def portrait(key, size):
    with Image.open(ASSETS / f"{key}-portrait.png") as poster:
        face = poster.crop(PORTRAIT_BOUNDS[key]).convert("RGBA")
    return ImageOps.fit(face, size, Image.Resampling.LANCZOS)
