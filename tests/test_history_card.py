import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageColor, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'headhunting'))
import history_card as card


def report(total=329):
    rows = [{"name": "凯尔希", "id": "char_003_kalts", "wait": n, "draw": n * 2,
             "multi": 2, "featured": i == 0} for i, n in enumerate([30, 47, 62, 93])]
    return {
        "player": "博士", "grade": "歪打正着的欧皇", "total": total,
        "counts": {"6": 10, "5": 25, "4": 174, "3": 120},
        "multiSixTens": 1, "categories": [
            {"name": "限定寻访", "total": 220, "sixes": 7, "knownSixes": 7, "offBanner": 2},
            {"name": "标准寻访", "total": 109, "sixes": 3, "knownSixes": 3, "offBanner": 1},
        ],
        "banners": [{"name": "惊奇幻想夜", "total": 220, "sinceSix": 16, "recent": rows}],
    }


class HistoryCardTests(unittest.TestCase):
    def test_saved_preview_six_star_uses_its_released_portrait(self):
        with tempfile.TemporaryDirectory() as root:
            assets = Path(root)
            portraits = assets / 'renderer/assets/portraits'
            portraits.mkdir(parents=True)
            key = 'char_4152_morphs'
            Image.new('RGBA', (180, 360), 'green').save(portraits / (key + '.png'))
            catalog = {key: {'name': '莫菲丝', 'rarity': 6, 'class': 'CASTER'}}
            with patch('sources.game_operators', return_value=catalog):
                self.assertEqual(card.portrait(assets, 'practice_morpheus').getpixel((24, 24)), (0, 128, 0, 255))

    def test_first_pull_renders_with_system_font_and_no_portraits(self):
        with tempfile.TemporaryDirectory() as empty:
            data = {"total": 1, "counts": {"3": 1}, "banners": [
                {"name": "标准寻访", "total": 1, "sinceSix": 1, "recent": []},
            ]}
            result = subprocess.run(
                [sys.executable, str(ROOT / "headhunting/history_card.py")],
                input=json.dumps(data, ensure_ascii=False).encode(), stdout=subprocess.PIPE,
                env={**os.environ, "EXUBOT_HEADHUNTING_ASSETS": empty}, check=True,
            )
            with Image.open(io.BytesIO(result.stdout)) as im:
                self.assertEqual(im.format, "PNG")
                self.assertEqual(im.width, 760)
                self.assertLess(im.height, 550)
                # The title, grade and first empty banner row all have legible foreground text.
                for area, color in [((25, 14, 330, 60), card.TEXT),
                                    ((44, 90, 610, 132), card.TEAL),
                                    ((37, 426, 340, 466), card.MUTED)]:
                    self.assertIn(ImageColor.getrgb(color), im.crop(area).get_flattened_data())

    def test_report_bounds_intervals_and_banner_groups(self):
        data = report()
        data["player"] = "罗德岛" * 100
        data["banners"] *= 10
        visible = card.recent_banners(data["banners"])
        self.assertEqual(len(visible), card.MAX_BANNERS)
        self.assertEqual(sum(len(rows) for _, rows in visible), card.MAX_ROWS)
        self.assertTrue(all(rows for _, rows in visible))
        with tempfile.TemporaryDirectory() as directory:
            assets = Path(directory)
            portraits = assets / "renderer/assets/portraits"
            portraits.mkdir(parents=True)
            Image.new("RGBA", (80, 160), "#d33be4").save(portraits / "char_003_kalts.png")
            im = card.render(data, assets)
            self.assertLessEqual(im.height, 1160)
            self.assertEqual(im.width, 760)
            self.assertIn((211, 59, 228), im.crop((40, 534, 92, 590)).get_flattened_data())
            for i, (wait, color) in enumerate([(30, card.TEAL), (47, card.GOLD), (62, card.CORAL)]):
                y = 560 + i * 58
                end = 429 + round(181 * wait / 100)
                self.assertEqual(im.getpixel((end - 4, y)), ImageColor.getrgb(color))
                self.assertEqual(im.getpixel((end + 4, y)), ImageColor.getrgb("#374249"))

    def test_missing_font_is_reported_so_command_can_send_text(self):
        with tempfile.TemporaryDirectory() as empty, patch.object(card, "SYSTEM_FONTS", ()):
            with self.assertRaisesRegex(RuntimeError, "Chinese font"):
                card.render(report(), Path(empty))

    def test_filtered_card_keeps_names_and_distinguishes_unknown_outcomes(self):
        data = report()
        data["pool"] = data["banners"][0]["name"]
        data["unclassified"] = 1
        data["categories"] = [{"name": "限定寻访", "total": 329, "sixes": 10,
                               "knownSixes": 8, "featured": 6, "offBanner": 2}]
        rows = data["banners"][0]["recent"]
        rows[0]["name"], rows[1]["name"] = "予愿安洁莉娜", "维娜·维多利亚"
        labels = []
        draw_text = ImageDraw.ImageDraw.text

        def record(draw, xy, value, *args, **kwargs):
            labels.append(value)
            return draw_text(draw, xy, value, *args, **kwargs)

        with tempfile.TemporaryDirectory() as empty, patch.object(ImageDraw.ImageDraw, "text", record):
            # A portrait takes up more space on the operator's row.
            with patch.object(card, "portrait", return_value=Image.new("RGBA", (48, 48))):
                card.render(data, Path(empty))
        for wanted in ("博士的寻访记录", "予愿安洁莉娜", "维娜·维多利亚", "星级未知 1",
                       "UP 6 次，歪 2 次（已知 8 次）"):
            self.assertIn(" ".join(wanted.split()), labels)
        self.assertEqual(labels.count(data["pool"]), 1)

    def test_history_header_keeps_the_record_and_date_together(self):
        for language, title, qualifier in [
            ("zh", "惊奇幻想夜", "（记录 2, 2026/12/22）"),
            ("en", "Night of Wonders", "(Record 2, 12/22/2026)"),
        ]:
            with self.subTest(language=language), tempfile.TemporaryDirectory() as empty:
                data = report()
                data["language"] = language
                data["pool"] = title + (" " if language == "en" else "") + qualifier
                lines = []
                draw_text = ImageDraw.ImageDraw.text

                def record(draw, xy, value, *args, **kwargs):
                    if xy[0] == card.RIGHT and xy[1] < 72:
                        lines.append((value, draw.textbbox(xy, value, font=kwargs["font"], anchor=kwargs["anchor"])))
                    return draw_text(draw, xy, value, *args, **kwargs)

                with patch.object(ImageDraw.ImageDraw, "text", record):
                    card.render(data, Path(empty))
                self.assertEqual([value for value, _ in lines], [title, qualifier])
                top, bottom = (bounds for _, bounds in lines)
                self.assertGreaterEqual(min(top[0], bottom[0]), card.RIGHT - 230)
                self.assertLessEqual(top[3], bottom[1])
                self.assertLess(bottom[3], 72)

    def test_english_card_translates_all_labels_and_wraps_long_names(self):
        data = report()
        data.update(language="en", player="Doctor", grade="A lucky detour")
        data["categories"][0]["name"] = "Limited Headhunting"
        data["categories"][1]["name"] = "Standard Headhunting"
        banner = data["banners"][0]
        banner["name"] = "Anniversary"
        for row in banner["recent"]:
            row["name"] = "Skadi the Corrupting Heart"
        banner["recent"][0]["wait"] = 1
        banner["recent"][1]["name"] = "Młynar"
        labels = []
        draw_text = ImageDraw.ImageDraw.text

        def record(draw, xy, value, *args, **kwargs):
            labels.append(value)
            return draw_text(draw, xy, value, *args, **kwargs)

        with tempfile.TemporaryDirectory() as empty, patch.object(ImageDraw.ImageDraw, "text", record):
            with patch.object(card, "portrait", return_value=Image.new("RGBA", (48, 48))):
                card.render(data, Path(empty))
        self.assertNotRegex(" ".join(labels), r"[一-鿿]")
        for wanted in ("Doctor's pull history", "All banners", "Total pulls", "10-pulls with 2+ 6★",
                       "1 pull", "Młynar", "Featured", "Off-banner", "2 in 10", "Anniversary", "Limited", "Standard"):
            self.assertIn(wanted, labels)
        self.assertIn("Skadi the Corrupting Heart", " ".join(labels))
        self.assertEqual(card.rate_up_line({"knownSixes": 8, "sixes": 10, "offBanner": 2}, en=True),
                         "6 featured, 2 off-banner (8 known)")
