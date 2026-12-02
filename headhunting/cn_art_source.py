"""Immutable CN game image downloads for preparing a local media catalog."""
from hashlib import sha1, sha256
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen

REPO = 'ArknightsAssets/ArknightsAssets2'
API = f'https://api.github.com/repos/{REPO}'
PREVIEW_REVISION = 'f983814e0092b3b42fdff9c82a36214c073674fc'
FONTS = {
    'sans': ('google/fonts/2894aab31764f10f29c421bdfd2340d3b382d384/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',
             'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da'),
    'serif': ('google/fonts/2e61f4355afd22b801791b0df176065082423b87/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf',
              '050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9'),
    'roman': ('zrjzsyyx/arknights_nogambing/04dbf3fcd9656d397fa8da27268fc97407a3e2be/dist/assets/official/Novecento.otf',
              '10aba19768ead3b038576d7baaf427d41b4a3b73d66f41c3ee7193ee65679156'),
}


def fetch(url):
    for attempt in range(3):
        try:
            request = Request(url, headers={'User-Agent': 'exubot-headhunting-updater'})
            with urlopen(request, timeout=45) as response:
                return response.read()
        except (TimeoutError, URLError) as exc:
            if attempt == 2 or isinstance(exc, HTTPError) and exc.code < 500 and exc.code != 429:
                raise
            time.sleep(2 ** attempt)


def commit_id(value):
    if not isinstance(value, str) or not re.fullmatch('[0-9a-f]{40}', value):
        raise ValueError('Expected a full CN artwork Git revision')
    return value


def art_revision():
    return commit_id(json.loads(fetch(f'{API}/commits/cn'))['sha'])


def cached(cache, key, url, digest=None):
    dest = cache / key
    if dest.exists() and (not digest or digest(dest.read_bytes()) == key):
        return dest
    data = fetch(url)
    if digest and digest(data) != key:
        raise ValueError(f'Content hash mismatch: {url}')
    with NamedTemporaryFile(dir=cache, delete=False) as tmp:
        tmp.write(data)
    Path(tmp.name).replace(dest)
    return dest


def game_index(cache, revision):
    """Map game paths to Git blob IDs within the four trees used by the renderer."""
    commit_id(revision)
    directory = cached(cache, revision + '-arts.json', f'{API}/contents/assets/dyn/arts?ref={revision}')
    folders = {entry['name']: entry['sha'] for entry in json.loads(directory.read_bytes())}
    paths = {}
    for name in ('characters', 'charportraits', 'camplogo', 'items'):
        sha = commit_id(folders[name])
        tree = cached(cache, sha + '-tree.json', f'{API}/git/trees/{sha}?recursive=1')
        data = json.loads(tree.read_bytes())
        if data.get('truncated') or data['sha'] != sha:
            raise ValueError(f'Incomplete CN art index: {name}')
        paths.update((name + '/' + v['path'], v['sha']) for v in data['tree'] if v['type'] == 'blob')
    return paths


def game_image(cache, revision, path, sha):
    url = f'https://raw.githubusercontent.com/{REPO}/{revision}/assets/dyn/arts/{quote(path)}'
    def blob(data):
        return sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
    return cached(cache, commit_id(sha), url, blob)


def wiki_files(titles):
    """Resolve missing game exports to published PNG URLs and content hashes on PRTS."""
    titles = sorted(set(titles))
    found = {}
    for offset in range(0, len(titles), 50):
        batch = titles[offset:offset + 50]
        query = urlencode({'action': 'query', 'format': 'json', 'formatversion': 2,
                           'titles': '|'.join('File:' + name for name in batch),
                           'prop': 'imageinfo', 'iiprop': 'url|mime|sha1'})
        pages = json.loads(fetch('https://prts.wiki/api.php?' + query))['query']['pages']
        for page in pages:
            title = page['title'].split(':', 1)[-1].replace(' ', '_')
            info = page.get('imageinfo')
            if title not in batch or not info:
                continue
            file = info[0]
            url = urlsplit(file['url'])
            if url.scheme != 'https' or url.netloc != 'media.prts.wiki' or file['mime'] != 'image/png':
                raise ValueError(f'Unexpected PRTS image source for {title}')
            found[title] = (file['url'], commit_id(file['sha1']))
    return found


def wiki_image(cache, url, sha):
    return cached(cache, 'prts-' + sha, url, lambda data: 'prts-' + sha1(data).hexdigest())


def font_file(cache, key):
    path, digest = FONTS[key]
    return cached(cache, digest, 'https://raw.githubusercontent.com/' + path, lambda b: sha256(b).hexdigest())
