"""Install matching CN client tables and full recruitment rates in a staged generation."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from banner_assets import POOL_URL

GAME_REPO = 'ArknightsAssets/ArknightsGamedata'
CN_COMMITS = f'https://api.github.com/repos/{GAME_REPO}/commits?sha=master&path=cn%2Fgamedata%2Fexcel&per_page=1'
CLIENT_TABLES = ('gacha_table.json', 'character_table.json', 'charword_table.json')
# These rules are implemented by the pinned PRTS simulator used by Exubot.
SUPPORTED_RULES = {'NORMAL', 'LIMITED', 'LINKAGE', 'ATTAIN', 'CLASSIC', 'SINGLE',
                   'FESCLASSIC', 'CLASSIC_ATTAIN', 'SPECIAL', 'DOUBLE', 'CLASSIC_DOUBLE'}


def fetch_bytes(url, limit):
    for attempt in range(3):
        try:
            request = Request(url, headers={'User-Agent': 'exubot-cn-recruitment'})
            with urlopen(request, timeout=45) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f'Source exceeds {limit} bytes: {url}')
            return data
        except (HTTPError, URLError, TimeoutError) as exc:
            if attempt == 2 or isinstance(exc, HTTPError) and exc.code not in (429, 500, 502, 503, 504):
                raise
            time.sleep(2 ** attempt)


@dataclass(frozen=True)
class SourceInputs:
    game_revision: str
    detail_sha256: str
    details: bytes = field(repr=False)

    @property
    def fingerprint(self):
        return sha256(f'cn-v2:{self.game_revision}:{self.detail_sha256}'.encode()).hexdigest()


def discover_sources():
    """Resolve the latest CN-only commit and keep the exact Weedy response used for discovery."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        commit_job = pool.submit(fetch_bytes, CN_COMMITS, 1024 * 1024)
        detail_job = pool.submit(fetch_bytes, POOL_URL, 32 * 1024 * 1024)
        revision = json.loads(commit_job.result())[0]['sha']
        if not re.fullmatch(r'[0-9a-f]{40}', revision):
            raise ValueError('Invalid CN game revision')
        details = detail_job.result()
    return SourceInputs(revision, sha256(details).hexdigest(), details)


def indexed(rows, key):
    result = {}
    for row in rows:
        value = row[key]
        if not isinstance(value, str) or not value or value in result:
            raise ValueError(f'Missing or duplicate {key}: {value}')
        result[value] = row
    return result


def normalize_characters(table):
    if not table:
        raise ValueError('Empty character table')
    for char_id, char in table.items():
        rarity = char['rarity']
        if isinstance(rarity, str) and re.fullmatch(r'TIER_[1-6]', rarity):
            rarity = int(rarity[-1]) - 1
        if type(rarity) is not int or not 0 <= rarity < 6:
            raise ValueError(f'{char_id}: unknown rarity {rarity}')
        char['rarity'] = rarity


def validate_pool(pool_id, detail, characters):
    def reject(reason):
        raise ValueError(f'{pool_id}: {reason}')

    available = detail['availCharInfo']['perAvailList']
    tiers = {row['rarityRank'] for row in available}
    if tiers != {2, 3, 4, 5} or len(available) != len(tiers):
        reject('invalid rarity groups')
    rates = [row['totalPercent'] for row in available]
    if not all(0 < rate <= 1 for rate in rates) or not math.isclose(sum(rates), 1, abs_tol=1e-6):
        reject('invalid rarity probabilities')
    rosters = {}
    for row in available:
        members = set(row['charIdList'])
        tier = row['rarityRank']
        if not members or len(members) != len(row['charIdList']):
            reject('missing or duplicated roster members')
        if any(not isinstance(char, str) or not re.fullmatch(r'char_[0-9]+_[a-z0-9]+', char) for char in members):
            reject('invalid operator ID')
        if any(characters.get(char, {}).get('rarity') != tier for char in members):
            reject('operator is missing from the CN table or has the wrong rarity')
        rosters[tier] = members
    ups = (detail.get('upCharInfo') or {}).get('perCharList', [])
    if len({up['rarityRank'] for up in ups}) != len(ups):
        reject('duplicate rate-up rarity group')
    for up in ups:
        members = set(up['charIdList'])
        if (not members or not members <= rosters.get(up['rarityRank'], set())
                or up['count'] != len(members) or len(members) != len(up['charIdList'])
                or not 0 < up['percent'] * len(members) <= 1.000001):
            reject('invalid rate-up group')
    for weight in detail.get('weightUpCharInfoList') or []:
        if weight['charId'] not in rosters.get(weight['rarityRank'], set()) or weight['weight'] <= 0:
            reject('invalid weighted operator')
    if not set(detail.get('limitedChar') or []) <= set.union(*rosters.values()):
        reject('limited operator missing from roster')


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')


def materialize_sources(inputs, candidate, *, now=None):
    """Write only to a staging directory. The caller publishes it after the artwork verifies."""
    now = int(time.time()) if now is None else now
    candidate = Path(candidate)
    if sha256(inputs.details).hexdigest() != inputs.detail_sha256:
        raise ValueError('Changed pool details after discovery')
    if not re.fullmatch(r'[0-9a-f]{40}', inputs.game_revision):
        raise ValueError('Invalid CN game revision')
    base = f'https://raw.githubusercontent.com/{GAME_REPO}/{inputs.game_revision}/cn/gamedata/excel/'
    with ThreadPoolExecutor(max_workers=len(CLIENT_TABLES)) as workers:
        jobs = {name: workers.submit(fetch_bytes, base + name, 64 * 1024 * 1024) for name in CLIENT_TABLES}
        tables = {name: job.result() for name, job in jobs.items()}
    chars = json.loads(tables['character_table.json'])
    normalize_characters(chars)
    if not json.loads(tables['charword_table.json']).get('charWords'):
        raise ValueError('Missing CN operator voice lines')
    clients = indexed(json.loads(tables['gacha_table.json'])['gachaPoolClient'], 'gachaPoolId')
    server = indexed(json.loads(inputs.details)['gachaPoolClient'], 'gachaPoolId')

    selected = []
    excluded = {}
    for key, pool in clients.items():
        rule = pool['gachaRuleType']
        if rule not in SUPPORTED_RULES:
            excluded[key] = rule
            continue
        if rule == 'LINKAGE' and pool.get('linkageRuleId') not in ('LINKAGE_R6_01', 'LINKAGE_MH_01'):
            excluded[key] = pool.get('linkageRuleId') or 'unknown LINKAGE guarantee'
            continue
        if type(pool['openTime']) is not int or type(pool['endTime']) is not int or pool['endTime'] <= pool['openTime']:
            raise ValueError(f'{key}: invalid banner opening or closing time')
        if key not in server:
            if pool['openTime'] > now:
                continue  # The client can preload a banner before the server publishes its odds.
            raise ValueError(f'{key}: CN banner has opened without a published draw table')
        validate_pool(key, server[key]['gachaPoolDetail']['detailInfo'], chars)
        selected.append(pool)
    opened = [p for p in selected if p['openTime'] <= now]
    if not opened:
        raise ValueError('No opened CN recruitment banners')
    newest = max(opened, key=lambda p: (p['openTime'], p['gachaPoolId']))
    active = [p['gachaPoolId'] for p in opened if p['endTime'] >= now]
    keys = {p['gachaPoolId'] for p in selected}
    excel = candidate / 'excel'
    excel.mkdir(parents=True, exist_ok=True)
    write_json(excel / 'character_table.json', chars)
    write_json(excel / 'gacha_table.json', {'gachaPoolClient': selected})
    (excel / 'charword_table.json').write_bytes(tables['charword_table.json'])
    write_json(candidate / 'gacha_table.json', {'gachaPoolClient': [row for key, row in server.items() if key in keys]})
    return {'gameRevision': inputs.game_revision, 'detailSha256': inputs.detail_sha256,
            'clientTableSource': base, 'detailSource': POOL_URL,
            'clientTableSha256': {k: sha256(v).hexdigest() for k, v in tables.items()},
            'latestPoolId': newest['gachaPoolId'], 'latestOpenTime': newest['openTime'],
            'latestEndTime': newest['endTime'], 'activePoolIds': active,
            'bannerCount': len(selected), 'unsupportedRules': excluded}
