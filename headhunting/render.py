"""Render one Discord attachment from the operators chosen when the bag dropped."""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

from renderer.operator_reveal import OPERATORS, render_video
from sources import DATA
from ten.fan import render_fan_video
from ten.summary import render_summary_video

BAG = DATA / "bag"


def join_videos(paths, output, hold=0):
    args = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y"]
    for path in paths:
        args += ["-i", str(path)]
    streams = [f"[{n}:v]setsar=1,fps=60,setpts=PTS-STARTPTS[v{n}]" for n in range(len(paths))]
    sequence = "".join(f"[v{n}]" for n in range(len(paths)))
    end = f"{sequence}concat=n={len(paths)}:v=1:a=0"
    if hold:
        end += f",tpad=stop_mode=clone:stop_duration={hold}"
    streams.append(end + "[out]")
    subprocess.run([
        *args, "-filter_complex_threads", "2", "-filter_complex", ";".join(streams),
        "-map", "[out]", "-an", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast",
        "-crf", "17", "-maxrate", "3200k", "-bufsize", "3200k", "-pix_fmt", "yuv420p",
        "-colorspace", "bt709", "-color_trc", "bt709", "-color_primaries", "bt709",
        "-movflags", "+faststart", str(output),
    ], check=True)


def render(operators, stage, index, output):
    if len(operators) not in (1, 10):
        raise ValueError("Expected one or ten operators")
    ids = tuple(op["id"] for op in operators)
    for op in operators:
        if OPERATORS[op["id"]]["rarity"] != op["rarity"] or op["copiesBefore"] < 0:
            raise ValueError("Unknown operator rarity or copy count")
    rarity = max(op["rarity"] for op in operators)
    ten = len(ids) == 10

    def reveal(i, path):
        op = operators[i]
        render_video(op["id"], path, first_hire=op["copiesBefore"] == 0,
                     copies_before=op["copiesBefore"], seed=op["seed"], lineup=ten)

    work = output.parent
    if stage == "open":
        part = work / "reveal.mp4"
        if ten:
            with Image.open(BAG / f"upright-{rarity}.png") as cover, Image.open(BAG / f"background-{rarity}.png") as room:
                render_fan_video(ids, cover.convert("RGB"), part, fps=60, background=room)
            first = BAG / f"prefix-{rarity}.mp4"
        else:
            reveal(0, part)
            first = BAG / f"single-{rarity}.mp4"
        join_videos((first, part), output)
    elif ten and stage == "operator" and 0 <= index < 9:
        reveal(index, output)
    elif ten and (stage == "summary" or (stage == "operator" and index == 9)):
        summary = work / "summary.mp4"
        render_summary_video(ids, summary)
        parts = []
        if stage == "operator":
            last = work / "last.mp4"
            reveal(index, last)
            parts.append(last)
        join_videos([*parts, summary], output, hold=2)
    else:
        raise ValueError("Unsupported recruitment stage")


if __name__ == "__main__":
    request = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    render(request["operators"], request["stage"], request["index"], Path(sys.argv[1]))
