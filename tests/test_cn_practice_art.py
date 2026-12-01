import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

WORKER = Path(__file__).resolve().parents[1] / "headhunting"
sys.path.insert(0, str(WORKER))
from provision_practice import IMAGES, install


class PracticeMediaTest(unittest.TestCase):
    def test_both_posters_reveal_and_share_a_ten_result_with_regular_operators(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            private = base / "practice"
            assets = base / "renderer/assets"
            ten = base / "ten/assets"
            for path in (private, assets / "portraits", assets / "entrances", ten):
                path.mkdir(parents=True)

            (assets.parent / "positions.json").write_text("{}")
            (assets / "operator_names.json").write_text("{}")
            (assets.parent / "operators.json").write_text(json.dumps({
                "char_123_fang": {"rarity": 3, "class": "PIONEER"},
            }))
            colors = {"practice_morpheus": (224, 35, 40), "practice_roland": (32, 49, 215)}
            for key, color in colors.items():
                Image.new("RGB", (192, 108), color).save(private / f"{key}-reveal.png")
                portrait = Image.new("RGB", (1000, 2100))
                ImageDraw.Draw(portrait).rectangle((80, 560, 520, 1500), fill=color)
                portrait.save(private / f"{key}-portrait.png")
            for rank in (5, 6):
                Image.new("RGB", (48, 27)).save(assets / "entrances" / f"light-{rank}.png")

            green = (41, 212, 46)
            Image.new("RGBA", (184, 369), green).save(assets / "portraits/char_123_fang.png")
            Image.new("RGBA", (640, 360), "black").save(ten / "room.webp", lossless=True)
            for file in ("result_back_low_1_3", "class_pioneer", "class_sniper", "class_caster",
                         "result_star_3", "result_star_5", "result_star_6"):
                Image.new("RGBA", (140, 369)).save(ten / (file + ".webp"), lossless=True)

            # Start a fresh worker, just as media.ts does for each Discord attachment.
            env = dict(os.environ, EXUBOT_HEADHUNTING_ASSETS=str(base),
                       EXUBOT_HEADHUNTING_PRACTICE_ASSETS=str(private))
            subprocess.run([sys.executable, "-c", """
import sys
from pathlib import Path
from renderer.operator_reveal import render_frame
from ten.summary import render_summary
out = Path(sys.argv[1])
for key in ('practice_morpheus', 'practice_roland'):
    render_frame(key, 7, copies_before=2).save(out / (key + '.png'))
keys = ['practice_morpheus', 'practice_roland', 'char_123_fang'] * 3 + ['practice_roland']
render_summary(keys, 1.05).save(out / 'lineup.png')
""", str(base)], cwd=WORKER, env=env, check=True)
            for key, color in colors.items():
                with Image.open(base / (key + ".png")) as reveal:
                    self.assertEqual(reveal.size, (640, 360))
                    self.assertEqual(reveal.getpixel((322, 151)), color)
            with Image.open(base / "lineup.png") as lineup:
                for index, color in enumerate([*colors.values(), green] * 3 + [colors["practice_roland"]]):
                    self.assertEqual(lineup.getpixel((round(44 + 61.3 * index), 150)), color)

    def test_install_rejects_bad_content_and_reuses_verified_files(self):
        self.assertEqual(set(IMAGES), {f"practice_{operator}-{kind}.png"
                                      for operator in ("morpheus", "roland") for kind in ("reveal", "portrait")})
        with TemporaryDirectory() as directory:
            base = Path(directory)
            target = base / "installed"
            source = base / "published.png"
            source.write_bytes(b"unexpected")
            expected = hashlib.sha256(b"authorized").hexdigest()
            with patch.dict(IMAGES, {"card.png": ("https://example.org/published.png", expected)}, clear=True):
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    install(target, base)
                self.assertFalse((target / "card.png").exists())
                source.write_bytes(b"authorized")
                install(target, base)
                source.unlink()
                install(target, base)
                self.assertEqual((target / "card.png").read_bytes(), b"authorized")


if __name__ == "__main__":
    unittest.main()
