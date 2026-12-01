import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageChops, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "headhunting"))
from ten.summary import column_beam, lighting


class LineupLightingTest(unittest.TestCase):
    def test_badges_and_stars_in_the_sample_do_not_reappear_in_the_glow(self):
        self.addCleanup(lighting.cache_clear)
        for tier, tint in ((4, (170, 135, 255)), (5, (255, 218, 160))):
            with self.subTest(tier=tier):
                sample = Image.new("RGBA", (61, 360))
                pen = ImageDraw.Draw(sample)
                for y in range(83):
                    pen.line((0, y, 60, y), fill=(*tint, min(255, y * 3)))
                clean = sample.copy()
                pen.rectangle((16, 78, 44, 84), fill="white")
                pen.rectangle((12, 267, 50, 309), fill="red")
                for stage in ("beam_flash", "pillar"):
                    lighting.cache_clear()
                    with patch("ten.summary.lighting_frames", return_value=[sample]):
                        beam = lighting(stage, tier, 0, 61)
                    lighting.cache_clear()
                    with patch("ten.summary.lighting_frames", return_value=[clean]):
                        self.assertEqual(beam.tobytes(), lighting(stage, tier, 0, 61).tobytes())
                    self.assertGreater(beam.getpixel((30, 296))[2], 100)
                    alpha = [beam.getpixel((30, y))[3] for y in range(273, 360)]
                    self.assertGreater(alpha[0], 75)
                    self.assertLess(alpha[-1], alpha[0] // 8)
                    self.assertTrue(all(0 <= a - b <= 8 for a, b in zip(alpha, alpha[1:])))

    def test_matching_columns_share_light_through_the_flash_transition(self):
        self.addCleanup(lighting.cache_clear)
        tiers = (3, 4, 4, 5)
        # From flash frame 33 onward the capture continues at pillar sample 3.
        def samples(kind, tier):
            values = range(30, 110, 10) if kind == "pillar" else [60] * 33
            return [Image.new("RGBA", (61, 360), (180, 140, 255, alpha)) for alpha in values]

        center = []
        with patch("ten.summary.lighting_frames", side_effect=samples), patch("ten.summary.mote_paths", return_value=[]):
            for frame in (32, 33, 34, 35):
                elapsed = (34 + frame) / 30
                left = column_beam(tiers, 1, frame, elapsed, 61)
                right = column_beam(tiers, 2, frame, elapsed, 62)
                alpha = left.getpixel((30, 60))[3]
                self.assertGreater(right.getpixel((0, 60))[3], .55 * alpha)
                self.assertGreater(left.getpixel((60, 60))[3], right.getpixel((0, 60))[3])
                self.assertLess(left.getpixel((0, 60))[3], right.getpixel((0, 60))[3])
                center.append(alpha)
        self.assertEqual(center[:2], [60, 60])
        self.assertTrue(center[1] < center[2] < center[3])

    def test_motes_are_sparse_and_advance_on_an_unchanging_beam(self):
        self.addCleanup(lighting.cache_clear)
        static = Image.new("RGBA", (61, 360), (250, 212, 170, 155))
        with patch("ten.summary.lighting_frames", return_value=[static] * 33):
            first = column_beam([5], 0, 28, 62 / 30, 61)
            next_frame = column_beam([5], 0, 29, 63 / 30, 61)
        changed = ImageChops.difference(first, next_frame).convert("L").histogram()
        self.assertGreater(sum(changed[1:]), 2)
        self.assertLess(sum(changed[1:]), first.width * first.height * .01)


if __name__ == "__main__":
    unittest.main()
