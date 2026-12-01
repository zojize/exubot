import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

WORKER = Path(__file__).resolve().parents[1] / "headhunting"
sys.path.insert(0, str(WORKER))
from provision_practice import IMAGES, masked_figure, original
from sources import artwork_id


class RecruitmentArtworkTest(unittest.TestCase):
    def test_masked_figures_share_the_recruitment_room_and_lineup(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            private = base / "posters"
            assets = base / "renderer/assets"
            ten = base / "ten/assets"
            for path in (private, assets / "portraits", assets / "entrances", ten):
                path.mkdir(parents=True)

            (assets.parent / "positions.json").write_text("{}")
            (assets / "operator_names.json").write_text("{}")
            (assets.parent / "operators.json").write_text(json.dumps({
                "char_123_fang": {"rarity": 3, "class": "PIONEER"},
            }))
            colors = {"practice_morpheus": (245, 20, 20), "practice_roland": (20, 40, 245)}
            for key, color in colors.items():
                figure = masked_figure(key, Image.new("RGB", (1000, 2100), color))
                self.assertEqual(figure.getpixel((0, 0)), (0, 0, 0, 0))
                self.assertEqual(figure.getchannel("A").getextrema(), (0, 255))
                figure.save(private / f"{key}-figure.png")
                Image.new("RGBA", (99, 57), "white").save(private / f"{key}-title.png")
            for rank in (5, 6):
                Image.new("RGB", (48, 27)).save(assets / "entrances" / f"light-{rank}.png")
                Image.new("RGB", (640, 360)).save(assets / "entrances" / f"room-{rank}.webp", lossless=True)
            Image.new("RGBA", (20, 20), "white").save(assets / "star.webp", lossless=True)

            green = (41, 212, 46)
            Image.new("RGBA", (184, 369), green).save(assets / "portraits/char_123_fang.png")
            Image.new("RGBA", (640, 360), "black").save(ten / "room.webp", lossless=True)
            for file in ("result_back_low_1_3", "result_back_five", "class_pioneer", "class_sniper", "class_caster",
                         "result_star_3", "result_star_5", "result_star_6"):
                Image.new("RGBA", (140, 369)).save(ten / (file + ".webp"), lossless=True)

            # Imports resolve the same media roots used by a real attachment worker.
            env = dict(os.environ, EXUBOT_HEADHUNTING_ASSETS=str(base),
                       EXUBOT_HEADHUNTING_PRACTICE_ASSETS=str(private))
            subprocess.run([sys.executable, "-c", """
import sys
from pathlib import Path
from PIL import Image
import practice_art
from renderer.operator_reveal import render_frame, op_title, TIMELINE
from ten.summary import render_summary
out = Path(sys.argv[1])
for key, tier in [('practice_morpheus', 6), ('practice_roland', 5)]:
    assert op_title(key).size == (99, 57)
    render_frame(key, TIMELINE[tier][-1] + 1 / 60).save(out / (key + '.png'))
    practice_art.token(key, Image.new('RGBA', (128, 128), 'white')).save(out / (key + '-token.png'))
keys = ['practice_morpheus', 'practice_roland', 'char_123_fang'] * 3 + ['practice_roland']
render_summary(keys, 1.05).save(out / 'lineup.png')
""", str(base)], cwd=WORKER, env=env, check=True)
            for key, color in colors.items():
                with Image.open(base / (key + ".png")) as reveal:
                    self.assertEqual(reveal.size, (640, 360))
                    pixel = reveal.getpixel((348, 96))
                    main = 0 if key == "practice_morpheus" else 2
                    self.assertGreater(pixel[main], min(pixel) + 120)
                    self.assertLess(max(reveal.getpixel((5, 5))), 70)
                with Image.open(base / (key + "-token.png")) as token:
                    self.assertEqual(token.getpixel((39, 82))[:3], color)
                    self.assertEqual(token.getpixel((90, 25)), (255, 255, 255, 255))
            with Image.open(base / "lineup.png") as lineup:
                for index, color in enumerate([*colors.values(), green] * 3 + [colors["practice_roland"]]):
                    self.assertEqual(lineup.getpixel((round(44 + 61.3 * index), 151)), color)

    def test_saved_packs_resolve_new_artwork_only_for_an_unambiguous_operator(self):
        released = {"name": "莫菲丝", "rarity": 6, "class": "CASTER"}
        roster = {"official_morpheus": released, "other_roland": {"name": "罗兰", "rarity": 4, "class": "SNIPER"}}
        with patch("sources.game_operators", return_value=roster):
            self.assertEqual(artwork_id("practice_morpheus"), "official_morpheus")
            self.assertEqual(artwork_id("practice_roland"), "practice_roland")
            self.assertEqual(artwork_id("official_morpheus"), "official_morpheus")
            roster["another_caster"] = released
            self.assertEqual(artwork_id("practice_morpheus"), "practice_morpheus")

    def test_installer_only_accepts_the_pinned_profiles(self):
        self.assertEqual(set(IMAGES), {"practice_morpheus", "practice_roland"})
        with TemporaryDirectory() as directory:
            base = Path(directory)
            source = base / "published.png"
            source.write_bytes(b"unexpected")
            expected = hashlib.sha256(b"expected").hexdigest()
            url = "https://example.org/published.png"
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                original(url, expected, base)
            source.write_bytes(b"expected")
            self.assertEqual(original(url, expected, base), b"expected")
            with self.assertRaisesRegex(ValueError, "dimensions"):
                masked_figure("practice_morpheus", Image.new("RGB", (100, 100)))


if __name__ == "__main__":
    unittest.main()
