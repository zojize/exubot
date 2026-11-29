"""Prepare the private Discord media bundle from a local headhunting prototype."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess


def pack(source, output):
    for file in ("operators.json", "positions.json"):
        (output / "renderer").mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / "renderer" / file, output / "renderer" / file)
    for directory in ("renderer/assets", "ten/assets"):
        shutil.copytree(source / directory, output / directory, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store"))
    for section in ("renderer", "ten"):
        shutil.copyfile(source / section / "SOURCES.md", output / section / "SOURCES.md")
    shutil.copyfile(source / "SOURCES.md", output / "SOURCES.md")
    (output / "bag").mkdir(parents=True, exist_ok=True)

    def tier(rarity):
        for name in ("single", "prefix", "background", "upright"):
            ext = "mp4" if name in ("single", "prefix") else "png"
            filename = f"{name}-{rarity}.{ext}"
            shutil.copyfile(source / "bag" / filename, output / "bag" / filename)
        # A finite GIF can autoplay inline in Discord and finish on the closed bag.
        filt = ("fps=30,split[a][b];[a]palettegen=stats_mode=diff[p];"
                "[b][p]paletteuse=dither=bayer:bayer_scale=3")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-nostdin", "-y", "-i",
                        str(source / "bag" / f"drop-{rarity}.mp4"), "-filter_complex", filt,
                        "-loop", "-1", str(output / "bag" / f"drop-{rarity}.gif")], check=True)

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(tier, range(3, 7)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("prototype", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    pack(args.prototype, args.destination)
