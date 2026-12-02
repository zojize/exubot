from hashlib import md5, sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'headhunting'))
import hg_item_assets as hg


class OfficialTokenTests(unittest.TestCase):
    def test_no_missing_items_never_opens_catalog(self):
        with patch.object(hg, 'item_atlases', side_effect=AssertionError):
            self.assertEqual(hg.official_tokens(Path('/unused'), set()), {})

    def test_custom_lz4_literals_normal_and_extended(self):
        # Two literals, offset 2, a five-byte match, then five final literals.
        self.assertEqual(hg.standard_lz4(b'\x12ab\x00\x02\x05cdefg', 12),
                         b'\x21ab\x02\x00\x50cdefg')
        self.assertEqual(hg.standard_lz4(b'\x0f\x01' + b'x' * 16, 16),
                         b'\xf0\x01' + b'x' * 16)
        for data, size in ((b'\x00\x01', 4), (b'\x0f\xff', 15), (b'\x01ab', 1)):
            with self.assertRaises(ValueError):
                hg.standard_lz4(data, size)

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name)
        self.name = 'arts/ui_item_icons_8.2bcfe0.ab'
        self.bundle = b'UnityFS\0item-sprites'
        self.zipped = self.archive(self.name, self.bundle)
        self.md5 = md5(self.bundle).hexdigest()
        self.row = {'name': self.name, 'abSize': len(self.bundle),
                    'totalSize': len(self.zipped), 'md5': self.md5}
        self.version = '26-11-27-15-06-12-14016618'
        self.base = f'{hg.ASSETS}/{self.version}/'
        self.item = 'p_char_4152_morphs'
        self.second = 'class_p_char_4240_roland'

    @staticmethod
    def archive(name, payload):
        out = BytesIO()
        with ZipFile(out, 'w') as z:
            z.writestr(name, payload)
        return out.getvalue()

    def test_catalog_pins_version_and_only_matches_numbered_item_atlases(self):
        early = dict(self.row, name='arts/ui_item_icons_2.abcdef.ab')
        ignored = dict(self.row, name='other/item.ab')
        def response(url, limit):
            if url == hg.VERSION:
                return json.dumps({'resVersion': self.version}).encode()
            self.assertEqual(url, self.base + 'hot_update_list.json')
            return json.dumps({'versionId': self.version, 'abInfos': [early, ignored, self.row]}).encode()
        with patch.object(hg, 'fetch_bytes', side_effect=response):
            self.assertEqual(hg.item_atlases(), (self.base, [self.row, early]))
        with patch.object(hg, 'fetch_bytes', side_effect=[json.dumps({'resVersion': self.version}).encode(),
                                                          b'{"versionId":"other"}']):
            with self.assertRaisesRegex(ValueError, 'resource version'):
                hg.item_atlases()

    def test_validates_archive_size_member_and_checksum_before_caching(self):
        wrong_name = self.archive('arts/other.ab', self.bundle)
        wrong_hash = self.archive(self.name, b'UnityFS\0other-icons!')
        for data, url_size in ((self.zipped[:-1], len(self.zipped)), (wrong_name, len(wrong_name)),
                               (wrong_hash, len(wrong_hash))):
            with patch.object(hg, 'fetch_bytes', return_value=data), self.assertRaises(ValueError):
                hg.verified_bundle(self.base, dict(self.row, totalSize=url_size), self.cache)
        self.assertEqual(list(self.cache.iterdir()), [])
        with patch.object(hg, 'fetch_bytes', return_value=self.zipped) as fetch:
            self.assertEqual(hg.verified_bundle(self.base, self.row, self.cache), self.bundle)
            fetch.assert_called_once_with(self.base + 'arts_ui_item_icons_8.2bcfe0.dat', len(self.zipped))

    def test_cached_hits_and_absences_skip_decoding_and_corrupt_png_rebuilds(self):
        def extract(_bundle, wanted, cache):
            names = {self.item: None, self.second: None}
            for item in wanted.intersection(names):
                data = item.encode()
                key = sha256(data).hexdigest()
                (cache / (key + '.png')).write_bytes(data)
                names[item] = key
            return names
        with (patch.object(hg, 'item_atlases', return_value=(self.base, [self.row])),
              patch.object(hg, 'fetch_bytes', return_value=self.zipped) as fetch,
              patch.object(hg, 'read_sprites', side_effect=extract) as decoder):
            def get(*items):
                return hg.official_tokens(self.cache, set(items))
            first = get(self.item)
            again = get(self.item, 'p_char_000_absent')
            self.assertEqual(first, again)
            self.assertEqual(decoder.call_count, 1)
            pair = get(self.item, self.second)
            self.assertEqual(set(pair), {self.item, self.second})
            self.assertEqual(get(self.item, self.second), pair)
            self.assertEqual(decoder.call_count, 2)
            first[self.item][1].write_bytes(b'corrupt')
            self.assertEqual(get(self.item), first)
            self.assertEqual(first[self.item][1].read_bytes(), self.item.encode())
            self.assertEqual(decoder.call_count, 3)
            fetch.assert_called_once()


if __name__ == '__main__':
    unittest.main()
