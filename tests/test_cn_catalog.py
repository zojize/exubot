import contextlib
import fcntl
import io
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'headhunting'))
import sync_cn


class CatalogUpdateTest(unittest.TestCase):
    def test_safe_promotion_and_retry(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            store, seed = root / 'store', root / 'seed'
            (seed / 'renderer').mkdir(parents=True)
            (seed / 'renderer/operators.json').write_text('{"old":{}}')
            inputs = types.SimpleNamespace(fingerprint='data-1')
            pools = ['first']
            stages = []

            def materialize(_, candidate):
                (candidate / 'gacha_table.json').write_text(json.dumps({
                    'gachaPoolClient': [{'gachaPoolId': p} for p in pools],
                }))
                return {'latestPoolId': pools[-1]}

            def art(candidate, revision, cache):
                stages.append(candidate)
                return {'operatorCount': 1}

            fake = {
                'sync_sources': types.SimpleNamespace(discover_sources=lambda: inputs, materialize_sources=materialize),
                'operator_assets': types.SimpleNamespace(art_revision=lambda: 'art', sync_art=art),
            }
            with patch.dict(sys.modules, fake), patch.object(sync_cn, 'verify') as verify, contextlib.redirect_stdout(io.StringIO()):
                sync_cn.update(store, seed)
                first = (store / 'current').resolve(strict=True)
                sync_cn.update(store, seed)
                self.assertEqual(len(stages), 1)
                inputs.fingerprint = 'data-2'
                pools.append('new')
                verify.side_effect = ValueError('missing operator portrait')
                with self.assertRaisesRegex(ValueError, 'portrait'):
                    sync_cn.update(store, seed)
                self.assertEqual(first, (store / 'current').resolve(strict=True))
                self.assertEqual(list(store.glob('.stage-*')), [])
                verify.side_effect = None
                with (store / 'sync.lock').open('a') as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    sync_cn.update(store, seed)
                self.assertEqual(len(stages), 2)
                sync_cn.update(store, seed)
                second = (store / 'current').resolve(strict=True)
                self.assertNotEqual(first, second)
                self.assertTrue(first.is_dir())
                self.assertEqual(sync_cn.banner_ids(second), {'first', 'new'})
                inputs.fingerprint = 'data-3'
                pools.remove('first')
                with self.assertRaisesRegex(ValueError, 'dropped'):
                    sync_cn.update(store, seed)
                self.assertEqual(second, (store / 'current').resolve(strict=True))


if __name__ == '__main__':
    unittest.main()
