"""Verify that the installed banner rosters can render with local media only."""
import argparse
from pathlib import Path
import subprocess

from PIL import Image

from banner_assets import GAME_DATA, read_json, rosters
from renderer.operator_reveal import TIMELINE, op_title, render_frame
from sources import DATA, game_operators
from ten.fan import render_fan
from ten.summary import render_summary


def verify(game_data):
    catalog = game_operators()
    banners, eligible, classic = rosters(game_data, read_json(DATA / 'gacha_table.json'), catalog)
    characters = read_json(game_data / 'character_table.json')
    groups = {}
    for char in sorted(catalog):
        operator = catalog[char]
        source = characters.get(char)
        if not operator['line'].strip() or source and (
                source['name'] != operator['name'] or source['profession'] != operator['class']
                or source['rarity'] + 1 != operator['rarity']):
            raise ValueError(f'Mismatched operator metadata: {char}')
        if not op_title(char).getchannel('A').getbbox():
            raise ValueError(f'Empty nameplate: {char}')
        tier = operator['rarity']
        groups.setdefault(tier, []).append(char)
        # Retired operators can still appear in saved replies. Welfare operators without
        # personal tokens cannot be drawn on these banners and only have a first-hire frame.
        repeat = char in eligible or (DATA / 'renderer/assets/award' / (char + '.png')).is_file()
        render_frame(char, TIMELINE[tier][-1] + 2, copies_before=int(repeat))
        if char in classic:
            render_frame(char, TIMELINE[tier][-1] + 2, copies_before=1, classic=True)

    bag = DATA / 'bag'
    for tier, operators in sorted(groups.items()):
        # First and seventh hires use different reward rows from an ordinary duplicate.
        for kernel in (False, True):
            sample = next((char for char in operators if char in eligible and (not kernel or char in classic)), None)
            if sample:
                for copies in (0, 6):
                    render_frame(sample, TIMELINE[tier][-1] + 2, copies_before=copies, classic=kernel)
        # Each operator's portrait is decoded on the same path as the final ten-pull.
        for start in range(0, len(operators), 10):
            batch = operators[start:start + 10]
            render_summary((batch * 10)[:10], 2)
        with Image.open(bag / f'drop-{tier}.gif') as drop:
            if drop.format != 'GIF' or not drop.is_animated or 'loop' in drop.info:
                raise ValueError(f'Expected a single-play {tier}-star bag GIF')
        with Image.open(bag / f'upright-{tier}.png') as cover, Image.open(bag / f'background-{tier}.png') as room:
            render_fan([operators[0]] * 10, cover, 0.7, background=room)
        for film in [bag / f'single-{tier}.mp4', bag / f'prefix-{tier}.mp4',
                     DATA / f'renderer/assets/entrances/{tier}.mp4']:
            subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-nostdin', '-i', str(film),
                            '-map', '0:v:0', '-f', 'null', '-'], check=True)
    return len(banners), len(eligible), len(classic)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--game-data', type=Path, default=GAME_DATA, help='CN gamedata/excel directory')
    counts = verify(cli.parse_args().game_data)
    print('Verified %d banners, %d drawable operators, and %d kernel operator tokens.' % counts)
