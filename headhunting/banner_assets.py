"""Prepare the pool snapshot and the recruitment items for the installed CN game data."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from urllib.request import urlopen

POOL_URL = 'https://weedy.prts.wiki/gacha_table.json'
# Transparent game sprites, before the inventory screen adds its rarity frame.
ASSET_REVISION = '727b9742c9f09db96e5365edfda5188752a8ab5e'
ART_PATH = f'ArknightsAssets/ArknightsAssets2/{ASSET_REVISION}/assets/dyn/arts'
ITEM_URL = f'https://raw.githubusercontent.com/{ART_PATH}/items/icons/'
RULES_URL = (f'https://raw.githubusercontent.com/{ART_PATH}/ui/'
             '%5Buc%5Dclassicgachapool/imagetypepart/image_type_classic_shd_rule.png')
GAME_DATA = Path(__file__).resolve().parents[1] / 'data/ArknightsGameResource/gamedata/excel'


def read_json(path):
    return json.loads(path.read_bytes())


def rosters(game_data, snapshot, operators):
    clients = {pool['gachaPoolId']: pool for pool in read_json(game_data / 'gacha_table.json')['gachaPoolClient']}
    eligible = set()
    classic = set()
    banners = set()
    for pool in snapshot['gachaPoolClient']:
        key = pool['gachaPoolId']
        if key not in clients:
            continue
        detail = pool['gachaPoolDetail']['detailInfo']
        rows = list(detail['availCharInfo']['perAvailList'])
        rows.extend((detail.get('upCharInfo') or {}).get('perCharList', []))
        expected = [(char, row['rarityRank'] + 1) for row in rows for char in row['charIdList']]
        expected.extend((row['charId'], row['rarityRank'] + 1) for row in detail.get('weightUpCharInfoList') or [])
        if not expected:
            raise ValueError(f'Empty recruitment roster: {key}')
        for char, rarity in expected:
            if operators.get(char, {}).get('rarity') != rarity:
                raise ValueError(f'{key}: missing or mismatched {rarity}-star operator {char}')
        ids = {char for char, _ in expected}
        eligible.update(ids)
        kernel = key.startswith(('CLASSIC_', 'FESCLASSIC_'))
        shows_kernel_rules = any(
            row.get('param') == '【通用凭证】获取规则' for row in detail.get('gachaObjList', [])
        )
        if kernel != shows_kernel_rules:
            raise ValueError(f'{key}: certificate type differs from the in-game banner rules')
        if kernel:
            classic.update(ids)
        banners.add(key)
    if not banners:
        raise ValueError('The server snapshot and the installed game data share no banners')
    return banners, eligible, classic


def write_provenance(output, snapshot):
    icons = f'https://github.com/ArknightsAssets/ArknightsAssets2/tree/{ASSET_REVISION}/assets/dyn/arts/items/icons'
    (output / 'BANNER_SOURCES.md').write_text(
        f'# Recruitment data and kernel items\n\n'
        f'The banner rosters come from the [PRTS server pool table]({POOL_URL}). '
        f'The packaged `gacha_table.json` has SHA-256 `{sha256(snapshot).hexdigest()}`.\n\n'
        f'The [CN game item atlas]({icons}) contains the universal certificate '
        f'(`classic_normal_ticket`) and individual kernel tokens (`classpotential`). '
        f'The [in-game certificate table]({RULES_URL}) lists the rewards for first and repeat hires. '
        f'The source art belongs to Hypergryph. Game asset export revision `{ASSET_REVISION}`.\n',
        encoding='utf-8',
    )


def prepare_banners(output, game_data, snapshot_file=None):
    from PIL import Image

    if snapshot_file:
        snapshot = snapshot_file.read_bytes()
    else:
        with urlopen(POOL_URL, timeout=30) as response:
            snapshot = response.read()
    operators = read_json(output / 'renderer/operators.json')
    _, _, classic = rosters(game_data, json.loads(snapshot), operators)
    target = output / 'renderer/assets/award/kernel'
    target.mkdir(exist_ok=True, parents=True)
    icons = {'certificate': 'classic_normal_ticket'}
    icons.update({char: 'classpotential/class_p_' + char for char in classic})

    def prepare_icon(item):
        name, source = item
        with urlopen(ITEM_URL + source + '.png', timeout=30) as response:
            raw = response.read()
        with Image.open(BytesIO(raw)) as image:
            sprite = image.convert('RGBA')
            bounds = sprite.getchannel('A').getbbox()
            if not bounds:
                raise ValueError(f'Empty kernel item sprite: {source}')
            sprite = sprite.crop(bounds)
            sprite.thumbnail((180, 180), Image.Resampling.LANCZOS)
            sprite.save(target / (name + '.png'), optimize=True)

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(prepare_icon, sorted(icons.items())))
    (output / 'gacha_table.json').write_bytes(snapshot)
    write_provenance(output, snapshot)
