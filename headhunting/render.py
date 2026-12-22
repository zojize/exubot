"""Render one Discord attachment from the operators chosen when the bag dropped."""
import json
import sys
from pathlib import Path

from PIL import Image

from gif import GIF_FPS, encode_gif
from renderer.english import recruitment_text
from renderer.operator_reveal import OPERATORS, render_video
from sources import DATA, artwork_id
from ten.fan import render_fan_video
from ten.summary import render_summary_video

BAG = DATA / "bag"


def render(operators, stage, index, output, language="zh"):
    if len(operators) not in (1, 10):
        raise ValueError("Expected one or ten operators")
    ids = tuple(artwork_id(op["id"]) for op in operators)
    for key, op in zip(ids, operators):
        if OPERATORS[key]["rarity"] != op["rarity"] or op["copiesBefore"] < 0:
            raise ValueError("Unknown operator rarity or copy count")
    rarity = max(op["rarity"] for op in operators)
    ten = len(ids) == 10

    def reveal(i, path):
        op = operators[i]
        translated = recruitment_text(ids[i], OPERATORS[ids[i]], op.get("name")) if language == "en" else None
        render_video(ids[i], path, first_hire=op["copiesBefore"] == 0,
                     copies_before=op["copiesBefore"], seed=op["seed"], lineup=ten,
                     classic=op.get("classic", False), fps=GIF_FPS, translated=translated)

    work = output.parent
    if stage == "open":
        part = work / "reveal.mp4"
        if ten:
            with Image.open(BAG / f"upright-{rarity}.png") as cover, Image.open(BAG / f"background-{rarity}.png") as room:
                render_fan_video(ids, cover.convert("RGB"), part, fps=GIF_FPS, background=room)
            first = BAG / f"prefix-{rarity}.mp4"
        else:
            reveal(0, part)
            first = BAG / f"single-{rarity}.mp4"
        encode_gif((first, part), output, 416)
    elif ten and stage == "operator" and 0 <= index < 9:
        part = work / "operator.mp4"
        reveal(index, part)
        encode_gif([part], output, 448)
    elif ten and (stage == "summary" or (stage == "operator" and index == 9)):
        summary = work / "summary.mp4"
        render_summary_video(ids, summary, fps=GIF_FPS)
        parts = []
        if stage == "operator":
            last = work / "last.mp4"
            reveal(index, last)
            parts.append(last)
        encode_gif([*parts, summary], output, 512 if parts else 576, hold=2)
    else:
        raise ValueError("Unsupported recruitment stage")


if __name__ == "__main__":
    request = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    render(request["operators"], request["stage"], request["index"], Path(sys.argv[1]), request.get("language", "zh"))
