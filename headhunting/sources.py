"""Local operator metadata shared by the single- and ten-pull renderers."""
from functools import lru_cache
import json
import os
from pathlib import Path

DATA = Path(os.environ.get("EXUBOT_HEADHUNTING_ASSETS") or Path(__file__).resolve().parent.parent / "data/headhunting")


PRACTICE_OPERATORS = {
    "practice_morpheus": {"name": "莫菲丝", "rarity": 6, "class": "CASTER"},
    "practice_roland": {"name": "罗兰", "rarity": 5, "class": "SNIPER"},
}


@lru_cache(maxsize=1)
def game_operators():
    return json.loads((DATA / "renderer/operators.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def render_operators():
    return game_operators() | PRACTICE_OPERATORS
