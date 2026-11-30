"""Synchronize operator media into an unpublished, independently writable CN catalog."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory

from PIL import Image

from banner_assets import read_json, rosters
from cn_art_source import FONTS, PREVIEW_REVISION, art_revision, font_file, game_image, game_index
from operator_titles import build as build_titles

CLASSES = dict(PIONEER='先锋', WARRIOR='近卫', TANK='重装', SNIPER='狙击', CASTER='术师',
               MEDIC='医疗', SUPPORT='辅助', SPECIAL='特种')
KERNEL_BASELINE = '727b9742c9f09db96e5365edfda5188752a8ab5e'


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def hash_file(path):
    return sha256(path.read_bytes()).hexdigest()


def camp(record, camp_paths):
    for field in ('teamId', 'groupId', 'nationId'):
        if record.get(field) in camp_paths:
            return record[field]
    return 'rhodes'


def entrances(table):
    lines = {}
    for word in table['charWords'].values():
        if word['placeType'] == 'GACHA' and word.get('voiceText'):
            key = word['charId']
            if key not in lines or word.get('wordKey') == key:
                lines[key] = word['voiceText']
    return lines


def placement(figure, portrait):
    """Locate this operator's own portrait on the full art with the preview's SIFT fit."""
    import cv2
    import numpy as np
    sift = cv2.SIFT_create(nfeatures=500)
    def features(path):
        rgba = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
        return sift.detectAndCompute(cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_BGR2GRAY), rgba[:, :, 3])
    wp, wd = features(figure)
    pp, pd = features(portrait)
    if wd is None or pd is None:
        return None
    matches = [m for pair in cv2.BFMatcher().knnMatch(pd, wd, k=2)
               if len(pair) == 2 for m, n in [pair] if m.distance < .72 * n.distance]
    if len(matches) < 5:
        return None
    src = np.float32([pp[m.queryIdx].pt for m in matches])
    dst = np.float32([wp[m.trainIdx].pt for m in matches])
    matrix, inliers = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=3)
    if matrix is None or sum(inliers[:, 0]) < 5 or abs(matrix[1, 0]) > .04 or matrix[0, 0] <= 0:
        return None
    with Image.open(portrait) as im:
        center = matrix @ np.array([im.width / 2, im.height / 2, 1.])
    return [float(center[0]), float(center[1]), float(matrix[0, 0])]


def apply_art(source, output, kind):
    with Image.open(source) as file:
        sprite = file.convert('RGBA')
    bounds = sprite.getchannel('A').getbbox()
    if not bounds:
        raise ValueError(f'Empty sprite for {output.name}')
    if kind in ('figure', 'kernel'):
        sprite = sprite.crop(bounds)
    limit = {'figure': (1200, 620), 'portrait': (1200, 430), 'token': (128, 128),
             'kernel': (180, 180), 'faction': (512, 512)}[kind]
    sprite.thumbnail(limit, Image.Resampling.LANCZOS)
    if kind == 'faction':
        sprite.save(output, lossless=True)
    else:
        sprite.save(output, compress_level=4)


def sync_art(candidate: Path, revision: str, cache: Path | None = None):
    if cache is None:
        with TemporaryDirectory() as tmp:
            return sync_art(candidate, revision, Path(tmp))
    cache.mkdir(parents=True, exist_ok=True)
    renderer = candidate / 'renderer'
    assets = renderer / 'assets'
    excel = candidate / 'excel'
    snapshot = read_json(candidate / 'gacha_table.json')
    characters = read_json(excel / 'character_table.json')
    # Validate rarities against upstream character data before rendering any operator.
    ranks = {k: {'rarity': v['rarity'] + 1} for k, v in characters.items()}
    banners, eligible, classic = rosters(excel, snapshot, ranks)
    lines = entrances(read_json(excel / 'charword_table.json'))
    operators = read_json(renderer / 'operators.json')
    previous_ids = set(operators)
    manifest = candidate / 'operator-art.json'
    prior = read_json(manifest) if manifest.exists() else {}
    index = game_index(cache, revision)
    old = {} if prior else game_index(cache, PREVIEW_REVISION)
    kernel_old = {} if prior else game_index(cache, KERNEL_BASELINE)
    camps = {Path(p).stem.removeprefix('logo_'): p for p in index if p.startswith('camplogo/')}
    by_item = {Path(p).stem: p for p in index if p.startswith('items/icons/') and p.endswith('.png')}
    positions = read_json(renderer / 'positions.json')
    jobs = {}
    def add(relative, source, kind, *, seeded=False):
        if not source or source not in index:
            raise ValueError(f'Missing CN source for {relative}')
        expected = index[source]
        seeded_by = kernel_old if kind == 'kernel' else old
        same_source = seeded and expected == seeded_by.get(source)
        jobs[relative] = (source, expected, kind, same_source)

    obtainable = {
        key for key, record in characters.items()
        if key.startswith('char_') and not record.get('isNotObtainable')
        and record['profession'] in CLASSES and ranks[key]['rarity'] in (3, 4, 5, 6)
    }
    for key in sorted(eligible | obtainable | previous_ids):
        if not re.fullmatch(r'char_[0-9]+_[a-z0-9]+', key):
            raise ValueError(f'Invalid operator ID: {key}')
        record = characters.get(key)
        if not record:
            if key in eligible:
                raise ValueError(f'Missing CN character: {key}')
            continue
        faction = camp(record, camps)
        if not lines.get(key):
            raise ValueError(f'Missing recruitment dialogue for {key}')
        operators[key] = dict(name=record['name'], rarity=ranks[key]['rarity'], **{'class': record['profession']},
                              className=CLASSES[record['profession']], faction=faction, line=lines[key])
        add(f'camp_{faction}.webp', camps[faction], 'faction', seeded=True)
        base = f'characters/{key}/{key}_1'
        figure = base + 'b.png' if base + 'b.png' in index else base + '.png'
        seeded = key in previous_ids
        add(key + '.png', figure, 'figure', seeded=seeded)
        add(f'portraits/{key}.png', f'charportraits/{key}_1.png', 'portrait', seeded=seeded)
        item = record.get('potentialItemId')
        if key in eligible or item:
            add(f'award/{key}.png', by_item.get(item), 'token', seeded=seeded)
        item = record.get('classicPotentialItemId')
        if key in classic or item:
            add(f'award/kernel/{key}.png', by_item.get(item), 'kernel', seeded=seeded)
    add('award/kernel/certificate.png', by_item['classic_normal_ticket'], 'kernel', seeded=True)

    def prepare(spec):
        relative, (src, sha, kind, seeded) = spec
        dest = assets / relative
        installed = hash_file(dest) if dest.is_file() else None
        previous = prior.get('images', {}).get(relative)
        if installed and ((previous == [sha, installed]) or (not previous and seeded)):
            return relative, [sha, installed], False
        dest.parent.mkdir(parents=True, exist_ok=True)
        apply_art(game_image(cache, revision, src, sha), dest, kind)
        return relative, [sha, hash_file(dest)], True

    with ThreadPoolExecutor(max_workers=6) as pool:
        prepared = list(pool.map(prepare, jobs.items()))
    changed = {name for name, _, rebuilt in prepared if rebuilt}
    for key in operators:
        if key + '.png' in changed or f'portraits/{key}.png' in changed:
            fit = placement(assets / (key + '.png'), assets / 'portraits' / (key + '.png'))
            if fit:
                positions[key] = fit
            else:
                positions.pop(key, None)

    write_json(renderer / 'positions.json', positions)
    write_json(renderer / 'operators.json', operators)
    sans = assets / 'NotoSansSC.ttf'
    if not sans.exists() or hash_file(sans) != FONTS['sans'][1]:
        shutil.copyfile(font_file(cache, 'sans'), sans)
    # Unlisted historic operators keep their authored title when the CN client drops the record.
    names = {key: (value['name'], characters[key]['appellation']) if key in characters else None
             for key, value in operators.items()}
    title_key = sha256(json.dumps(names, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    title_files = [assets / 'operator_names.webp', assets / 'operator_names.json']
    hashes = [hash_file(p) if p.exists() else None for p in title_files]
    if prior.get('titles') != [title_key, *hashes]:
        build_titles(renderer, names, font_file(cache, 'serif'), font_file(cache, 'roman'), assets)
        hashes = [hash_file(p) for p in title_files]

    sources = candidate / 'BANNER_SOURCES.md'
    pool_hash = hash_file(candidate / 'gacha_table.json')
    sources.write_text(
        '# CN recruitment catalog\n\n'
        f'Pool odds and rosters come from [PRTS](https://weedy.prts.wiki/gacha_table.json). '
        f'The bundled pool table has SHA-256 `{pool_hash}`.\n\n'
        f'Character illustrations, portraits, faction emblems, and individual tokens come from the '
        f'[CN game art export](https://github.com/ArknightsAssets/ArknightsAssets2/tree/{revision}/assets/dyn/arts). '
        f'The [kernel reward table](https://raw.githubusercontent.com/ArknightsAssets/ArknightsAssets2/{revision}/'
        'assets/dyn/arts/ui/%5Buc%5Dclassicgachapool/imagetypepart/image_type_classic_shd_rule.png) '
        'lists certificate rewards. Game artwork belongs to Hypergryph.\n',
        encoding='utf-8',
    )
    write_json(manifest, {'revision': revision, 'titles': [title_key, *hashes],
                          'images': {name: hashes for name, hashes, _ in prepared}})
    return {'operators': len(operators), 'drawable': len(eligible), 'banners': len(banners),
            'newOperators': len(set(operators) - previous_ids), 'imagesUpdated': len(changed)}
