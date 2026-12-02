"""Read missing potential tokens from the CN client's versioned item atlases."""
from hashlib import md5, sha256
from io import BytesIO
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from zipfile import ZipFile

from sync_sources import fetch_bytes

VERSION = 'https://ak-conf.hypergryph.com/config/prod/official/Android/version'
ASSETS = 'https://ak.hycdn.cn/assetbundle/official/Android/assets'
TOKEN = re.compile(r'(?:class_)?p_char_[0-9]+_[a-z0-9]+')
ATLAS = re.compile(r'arts/ui_item_icons_([0-9]+)\.[a-f0-9]+\.ab')
MAX_BUNDLE = 32 * 1024 * 1024


def write_atomic(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        name = Path(temp.name)
        try:
            temp.write(data)
            temp.flush()
            name.replace(path)
        finally:
            name.unlink(missing_ok=True)


def item_atlases():
    version = json.loads(fetch_bytes(VERSION, 4096))['resVersion']
    if not re.fullmatch(r'[0-9]+(?:-[0-9]+)+', version):
        raise ValueError('Unexpected CN resource version')
    base = f'{ASSETS}/{version}/'
    manifest = json.loads(fetch_bytes(base + 'hot_update_list.json', 16 * 1024 * 1024))
    if manifest['versionId'] != version:
        raise ValueError('CN item manifest does not match its resource version')
    # New operators usually live in the newest numbered atlas.
    rows = [(int(match[1]), row) for row in manifest['abInfos']
            if (match := ATLAS.fullmatch(row['name']))]
    if not 0 < len(rows) <= 128 or len({index for index, row in rows}) != len(rows):
        raise ValueError('Invalid CN item atlas list')
    return base, [row for index, row in sorted(rows, reverse=True)]


def verified_bundle(base, row, cache):
    digest, size, zipped = row['md5'], row['abSize'], row['totalSize']
    if not re.fullmatch(r'[0-9a-f]{32}', digest) or not (0 < size <= MAX_BUNDLE and 0 < zipped <= MAX_BUNDLE):
        raise ValueError('Invalid CN item bundle hash or size')
    local = cache / (digest + '.ab')
    if local.exists() and local.stat().st_size == size:
        payload = local.read_bytes()
        if md5(payload).hexdigest() == digest:
            return payload
    filename = row['name']
    archive = fetch_bytes(base + filename.replace('/', '_').removesuffix('.ab') + '.dat', zipped)
    if len(archive) != zipped:
        raise ValueError(f'CN download size mismatch: {filename}')
    with ZipFile(BytesIO(archive)) as z:
        members = z.infolist()
        if len(members) != 1 or members[0].filename != filename or members[0].file_size != size:
            raise ValueError(f'Unexpected CN archive contents: {filename}')
        payload = z.read(members[0])
    if not payload.startswith(b'UnityFS\0') or md5(payload).hexdigest() != digest:
        raise ValueError(f'CN bundle checksum mismatch: {filename}')
    write_atomic(local, payload)
    return payload


def standard_lz4(block, size):
    """CN item bundles swap the token nibbles and store each LZ4 match offset big-endian."""
    data = bytearray(block)
    i = output_size = 0

    def length(nibble):
        nonlocal i
        if nibble == 15:
            while i < len(data):
                byte = data[i]
                i += 1
                nibble += byte
                if byte != 255:
                    break
            else:
                raise ValueError('Truncated CN LZ4 length')
        return nibble

    while i < len(data):
        token = data[i]
        literal, match = token & 15, token >> 4
        data[i] = (literal << 4) | match
        i += 1
        count = length(literal)
        i += count
        output_size += count
        if output_size == size and i == len(data):
            break
        if i + 2 > len(data) or output_size >= size:
            raise ValueError('Invalid CN LZ4 literals or offset')
        data[i], data[i + 1] = data[i + 1], data[i]
        i += 2
        output_size += length(match) + 4
    if output_size != size or i != len(data):
        raise ValueError('Invalid CN LZ4 block size')
    return bytes(data)


def read_sprites(bundle, wanted, cache):
    import lz4.block
    import UnityPy
    from UnityPy.enums.BundleFile import CompressionFlags
    from UnityPy.helpers import CompressionHelper

    def decode(block, size):
        return lz4.block.decompress(standard_lz4(block, size), uncompressed_size=size)

    # Only this updater reads Unity files, one atlas at a time.
    decoders = CompressionHelper.DECOMPRESSION_MAP
    previous = decoders[CompressionFlags.LZHAM]
    try:
        decoders[CompressionFlags.LZHAM] = decode
        assets = UnityPy.load(bundle)
    finally:
        decoders[CompressionFlags.LZHAM] = previous
    found = {}
    for obj in assets.objects:
        if obj.type.name != 'Sprite':
            continue
        name = obj.peek_name() or obj.read().m_Name
        if not TOKEN.fullmatch(name):
            continue
        if name in found:
            raise ValueError(f'Duplicate potential token sprite: {name}')
        found[name] = None
        if name in wanted:
            image = obj.read().image.convert('RGBA')
            if max(image.size) > 1024 or image.getchannel('A').getextrema() != (0, 255):
                raise ValueError(f'Invalid CN token pixels: {name}')
            output = BytesIO()
            image.save(output, format='PNG')
            data = output.getvalue()
            key = sha256(data).hexdigest()
            write_atomic(cache / (key + '.png'), data)
            found[name] = key
    return found


def official_tokens(cache: Path, item_ids: set[str]) -> dict[str, tuple[str, Path]]:
    if not item_ids:
        return {}
    if any(not TOKEN.fullmatch(item) for item in item_ids):
        raise ValueError('Invalid potential token ID')
    cache = cache / 'hg-tokens'
    cache.mkdir(parents=True, exist_ok=True)
    base, atlases = item_atlases()
    result = {}
    for row in atlases:
        digest = row['md5']
        if not re.fullmatch(r'[a-f0-9]{32}', digest):
            raise ValueError('Invalid item atlas digest')
        index = cache / (digest + '.json')
        known = json.loads(index.read_bytes()) if index.exists() else None
        pending = item_ids - result.keys()
        if known is not None:
            pending.intersection_update(known)
            for item in list(pending):
                key = known[item]
                if isinstance(key, str) and re.fullmatch(r'[a-f0-9]{64}', key):
                    file = cache / (key + '.png')
                    if file.is_file() and sha256(file.read_bytes()).hexdigest() == key:
                        result[item] = ('hg:' + key, file)
                        pending.remove(item)
        if pending:
            names = read_sprites(verified_bundle(base, row, cache), pending, cache)
            if known:
                names.update({item: key for item, key in known.items() if item not in pending and item in names})
            write_atomic(index, json.dumps(names, sort_keys=True).encode())
            for item in pending.intersection(names):
                key = names[item]
                result[item] = ('hg:' + key, cache / (key + '.png'))
        if result.keys() == item_ids:
            break
    return result
