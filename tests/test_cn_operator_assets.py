from hashlib import sha1
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'headhunting'))
import cn_art_source as source
import operator_assets as art


class OperatorAssetTest(unittest.TestCase):
    def test_published_png_is_cached_by_content_and_replaced_when_primary_catches_up(self):
        with TemporaryDirectory() as tmp:
            cache = Path(tmp)
            path = cache / 'renderer/char_4152_morphs.png'
            data = io.BytesIO()
            Image.new('RGBA', (20, 20), 'red').save(data, 'PNG')
            data = data.getvalue()
            sha = sha1(data).hexdigest()
            title = '立绘_莫菲丝_1.png'
            url = 'https://media.prts.wiki/0/0b/test.png'
            page = {'title': '文件:立绘 莫菲丝 1.png', 'imageinfo': [
                {'url': url, 'sha1': sha, 'mime': 'image/png'},
            ]}
            with patch.object(source, 'fetch', return_value=json.dumps({'query': {'pages': [page]}}).encode()):
                wiki_file = source.wiki_files([title])[title]
            wiki_source = art.image_source(cache, 'rev', None, None, wiki_file)
            with patch.object(source, 'fetch', return_value=b'wrong download'):
                with self.assertRaisesRegex(ValueError, 'hash mismatch'):
                    art.prepare_image(path, 'figure', wiki_source, None)
                self.assertFalse(path.exists())
            with patch.object(source, 'fetch', return_value=data) as download:
                entry, rebuilt = art.prepare_image(path, 'figure', wiki_source, None)
                self.assertTrue(rebuilt)
                self.assertEqual(entry, ['prts:' + sha, art.hash_file(path)])
                self.assertEqual(art.prepare_image(path, 'figure', wiki_source, entry), (entry, False))
                path.write_bytes(b'damaged')
                repaired, rebuilt = art.prepare_image(path, 'figure', wiki_source, entry)
                self.assertTrue(rebuilt)
                self.assertEqual(repaired, entry)
                download.assert_called_once_with(url)
            primary = cache / 'game.png'
            Image.new('RGBA', (16, 16), 'blue').save(primary)
            with patch.object(art, 'game_image', return_value=primary) as read:
                git = art.image_source(cache, 'newrev', 'characters/id.png', 'a' * 40, wiki_file)
                newer, rebuilt = art.prepare_image(path, 'figure', git, entry)
                self.assertTrue(rebuilt)
                self.assertEqual(newer, ['a' * 40, art.hash_file(path)])
                read.assert_called_once_with(cache, 'newrev', 'characters/id.png', 'a' * 40)
                with Image.open(path) as installed:
                    self.assertEqual(installed.getpixel((0, 0)), (0, 0, 255, 255))

    def test_token_uses_publisher_sprite_when_both_mirrors_lack_it(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / 'item.png'
            Image.new('RGBA', (180, 179), 'pink').save(raw)
            resolved = art.image_source(root, 'rev', None, None, publisher_item=('hg:token', raw))
            dest = root / 'award/char_4152_morphs.png'
            self.assertEqual(art.prepare_image(dest, 'token', resolved, None),
                             (['hg:token', art.hash_file(dest)], True))
            with Image.open(dest) as icon:
                self.assertEqual(icon.size, (128, 127))


if __name__ == '__main__':
    unittest.main()
