"""Prepare the private Discord media bundle from a local headhunting prototype."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil

from banner_assets import GAME_DATA, prepare_banners
from gif import encode_gif


def pack(source, output, game_data=GAME_DATA, snapshot=None):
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
        encode_gif([source / "bag" / f"drop-{rarity}.mp4"],
                   output / "bag" / f"drop-{rarity}.gif", 448, fps=24)

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(tier, range(3, 7)))
    prepare_banners(output, game_data, snapshot)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("prototype", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument('--game-data', type=Path, default=GAME_DATA, help='CN gamedata/excel directory')
    cli.add_argument('--pool-table', type=Path, help='Use a saved Weedy server pool table')
    args = cli.parse_args()
    pack(args.prototype, args.destination, args.game_data, args.pool_table)
