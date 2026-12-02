"""Build a verified CN recruitment catalog and switch the running bot to it."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent


def load_json(path):
    return json.loads(path.read_bytes())


def sync_version():
    digest = hashlib.sha256()
    for path in [*sorted(HERE.rglob('*.py')), HERE / 'requirements-sync.txt']:
        digest.update(path.relative_to(HERE).as_posix().encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()


def verify(candidate):
    subprocess.run([sys.executable, str(HERE / 'verify_assets.py'), '--game-data', str(candidate / 'excel')],
                   check=True, env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1',
                                    'EXUBOT_HEADHUNTING_ASSETS': str(candidate)})


def operator_ids(bundle):
    return set(load_json(bundle / 'renderer/operators.json'))


def banner_ids(bundle):
    rows = load_json(bundle / 'gacha_table.json')['gachaPoolClient']
    return {row['gachaPoolId'] for row in rows}


def prune(generations, keep):
    # A renderer can still hold an absolute path in a previous generation.
    cutoff = time.time() - 24 * 3600
    for path in generations.iterdir():
        if (path.resolve() not in keep and path.is_dir() and not path.is_symlink()
                and len(path.name) == 64 and all(c in '0123456789abcdef' for c in path.name)
                and path.stat().st_mtime < cutoff):
            shutil.rmtree(path)


def update(store, seed, cache=None):
    from operator_assets import art_revision, sync_art
    from sync_sources import discover_sources, materialize_sources

    store = store.resolve()
    generations = store / 'generations'
    generations.mkdir(parents=True, exist_ok=True)
    with (store / 'sync.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Another CN catalog update is running.', flush=True)
            return

        pointer = store / 'current'
        previous = pointer.resolve(strict=True) if pointer.is_symlink() else None
        initial = previous or seed.resolve(strict=True)
        inputs = discover_sources()
        revision = art_revision()
        fingerprint = hashlib.sha256(':'.join((sync_version(), inputs.fingerprint, revision)).encode()).hexdigest()
        target = generations / fingerprint
        if previous == target and load_json(previous / 'manifest.json')['fingerprint'] == fingerprint:
            print(f'CN catalog unchanged: {fingerprint}', flush=True)
            return

        # Temporary candidates and the pointer live on the same filesystem as the catalog.
        # The advisory lock is released by the kernel even if the job is interrupted.
        for stale in store.glob('.stage-*'):
            if stale.is_dir() and not stale.is_symlink():
                shutil.rmtree(stale)
        with tempfile.TemporaryDirectory(prefix='.stage-', dir=store) as work:
            candidate = Path(work) / 'catalog'
            shutil.copytree(initial, candidate, ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '.DS_Store'))
            sources = materialize_sources(inputs, candidate)
            art = sync_art(candidate, revision, cache or store / 'cache')
            if previous:
                lost = banner_ids(previous) - banner_ids(candidate)
                if lost:
                    raise ValueError(f'Updated sources dropped {len(lost)} previously published banners: {sorted(lost)[:4]}')
            lost_operators = operator_ids(initial) - operator_ids(candidate)
            if lost_operators:
                raise ValueError(f'Previously drawn operators lost artwork: {sorted(lost_operators)[:4]}')
            verify(candidate)
            manifest = {'fingerprint': fingerprint, 'sources': sources, 'artRevision': revision, 'art': art}
            (candidate / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
            if target.exists():
                # An interrupted activation or an upstream rollback can revisit a known build.
                if load_json(target / 'manifest.json')['fingerprint'] != fingerprint:
                    raise ValueError(f'Unexpected catalog at {target}')
                verify(target)
            else:
                candidate.rename(target)
            link = Path(work) / 'current'
            link.symlink_to(target.relative_to(store), target_is_directory=True)
            if previous:
                os.utime(previous)  # Retain the retired files while in-flight renders finish.
            os.replace(link, pointer)
        print(f'Activated CN catalog {fingerprint}: {sources.get("latestPoolId")}', flush=True)
        if sources.get('pendingPoolIds'):
            print('Waiting for published draw tables: ' + ', '.join(sources['pendingPoolIds']), flush=True)
        prune(generations, {target, previous})


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--store', type=Path, default=Path(os.environ.get('EXUBOT_CN_STORE') or 'data/catalog'))
    cli.add_argument('--seed', type=Path, default=Path(os.environ.get('EXUBOT_HEADHUNTING_ASSETS') or HERE.parent / 'data/headhunting'))
    cli.add_argument('--cache', type=Path, help='Directory for downloaded art')
    args = cli.parse_args()
    update(args.store, args.seed, args.cache)
