"""Local operator metadata shared by the single- and ten-pull renderers."""
from functools import lru_cache
import json
import os
from pathlib import Path

DATA = Path(os.environ.get("EXUBOT_HEADHUNTING_ASSETS") or Path(__file__).resolve().parent.parent / "data/headhunting")


PRACTICE_OPERATORS = {
    "practice_morpheus": {"name": "莫菲丝", "codename": "Morpheus", "rarity": 6, "class": "CASTER",
                         "line": "带路吧，我的房间在哪儿？"},
    "practice_roland": {"name": "罗兰", "codename": "Roland", "rarity": 5, "class": "SNIPER",
                        "line": "梦城堡的引路人，罗兰，向您问好。"},
}


@lru_cache(maxsize=1)
def game_operators():
    return json.loads((DATA / "renderer/operators.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def render_operators():
    return game_operators() | PRACTICE_OPERATORS


def artwork_id(key):
    """Resolve a saved recruitment to the same operator in the verified game artwork."""
    profile = PRACTICE_OPERATORS.get(key)
    if profile is None:
        return key
    candidates = [char_id for char_id, operator in game_operators().items()
                  if all(operator.get(field) == profile[field] for field in ("name", "rarity", "class"))]
    return candidates[0] if len(candidates) == 1 else key
