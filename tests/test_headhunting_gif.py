import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "headhunting"))
from gif import encode_gif


class RecruitmentGifTest(unittest.TestCase):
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
