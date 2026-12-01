import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageStat

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "headhunting"))
from gif import encode_gif


class RecruitmentGifTest(unittest.TestCase):
    def test_held_lineup_preserves_the_purple_and_gold_gradients(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            intro = work / "intro.mkv"
            subprocess.run([
                "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                "testsrc2=s=192x108:r=20:d=2", "-c:v", "ffv1", str(intro),
            ], check=True)
            lineup = Image.new("RGB", (192, 108))
            for y in range(lineup.height):
                strength = min(y / 50, 1) ** 1.5
                for x in range(lineup.width):
                    if y < 51 and (x < 64 or x >= 128):
                        end = (169, 146, 221) if x < 64 else (245, 216, 172)
                        color = tuple(round(9 + (c - 9) * strength) for c in end)
                    else:
                        color = ((x * 3 + y) % 256, (x + y * 3) % 256, (x * 2 + y * 2) % 256)
                    lineup.putpixel((x, y), color)
            lineup.save(work / "lineup.png")
            summary = work / "summary.mkv"
            subprocess.run([
                "ffmpeg", "-nostdin", "-loglevel", "error", "-loop", "1", "-framerate", "20",
                "-i", str(work / "lineup.png"), "-t", "0.2", "-c:v", "ffv1", str(summary),
            ], check=True)
            output = work / "lineup.gif"
            encode_gif([intro, summary], output, lineup.width, hold=2)
            with Image.open(output) as gif:
                gif.seek(gif.n_frames - 1)
                final = gif.convert("RGB").filter(ImageFilter.GaussianBlur(2))
            reference = lineup.filter(ImageFilter.GaussianBlur(2))
            for left in (8, 136):
                box = (left, 4, left + 48, 46)
                diff = ImageChops.difference(final.crop(box), reference.crop(box))
                self.assertLess(sum(ImageStat.Stat(diff).mean) / 3, 2.25)

    def test_plays_two_clips_once_and_holds_the_final_frame(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            clips = []
            for color in ("red", "blue"):
                clip = work / f"{color}.mkv"
                subprocess.run([
                    "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                    f"color=c={color}:s=96x54:r=20:d=0.2", "-c:v", "ffv1", str(clip),
                ], check=True)
                clips.append(clip)

            output = work / "pack.gif"
            encode_gif(clips, output, 96, hold=2)
            with Image.open(output) as image:
                self.assertEqual(image.format, "GIF")
                self.assertNotIn("loop", image.info)
                elapsed = 0
                for frame in range(image.n_frames):
                    image.seek(frame)
                    red, green, blue = image.convert("RGB").getpixel((48, 27))
                    if elapsed < 200:
                        self.assertGreater(red, max(blue, green) + 200)
                    else:
                        self.assertGreater(blue, max(red, green) + 200)
                    elapsed += image.info["duration"]
                self.assertGreaterEqual(image.info["duration"], 2000)
                self.assertEqual(elapsed, 2400)


if __name__ == "__main__":
    unittest.main()
