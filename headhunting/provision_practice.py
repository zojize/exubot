"""Prepare operator figures and nameplates from the published recruitment profiles."""
import argparse
import hashlib
import io
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from PIL import Image

from cn_art_source import font_file
from operator_titles import codename_renderer, label_image, title_renderer
from practice_art import FRAMING
from sources import PRACTICE_OPERATORS

CDN = "https://img2-tc.tapimg.com/moment/etag/"
# Original full-body illustrations in the publisher's posts, second panel in each.
# https://www.taptap.cn/moment/876426577917774080 and https://www.taptap.cn/moment/875492387458123922
IMAGES = {
    "practice_morpheus": (CDN + "tc_1796008845851_965e20906d6b0fc1.png",
                          "685745f0c0fc1182b180766e6e54e7f7edce92bf0086fa05c98ce829d3d20000"),
    "practice_roland": (CDN + "tc_1795786361250_5bf9720db7fee1a6.png",
                        "cba492ab51cdbae1ccf874231d732c3326529074927582b2b8655602dd19f2c6"),
}


def original(url, digest, source_directory):
    if source_directory is None:
        with urlopen(url, timeout=30) as response:
            content = response.read(8 * 1024 * 1024 + 1)
    else:
        content = (source_directory / Path(url).name).read_bytes()
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError(f"Unexpected SHA-256 for {url}")
    return content


def masked_figure(key, poster):
    if poster.size != (1000, 2100):
        raise ValueError(f"Unexpected illustration dimensions for {key}")
    crop, _, _ = FRAMING[key]
    figure = poster.crop(crop).convert("RGBA")
    matte = Path(__file__).with_name("mattes") / (key.removeprefix("practice_") + ".png")
    with Image.open(matte) as mask:
        figure.putalpha(mask.convert("L"))
    # Clear RGB outside the contour in the distributable file.
    result = Image.new("RGBA", figure.size)
    result.alpha_composite(figure)
    return result


def save_png(image, destination):
    with NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        staging = Path(temp.name)
        try:
            image.save(temp, format="PNG", optimize=True)
            temp.flush()
            staging.chmod(0o644)
            staging.replace(destination)
        finally:
            staging.unlink(missing_ok=True)


def install(destination, source_directory=None, cache=None):
    destination.mkdir(parents=True, exist_ok=True)
    cache = cache or destination / ".cache"
    cache.mkdir(parents=True, exist_ok=True)
    chinese = title_renderer(font_file(cache, "serif"))
    roman = codename_renderer(font_file(cache, "roman"), font_file(cache, "sans"))
    for key, (url, digest) in IMAGES.items():
        data = original(url, digest, source_directory)
        with Image.open(io.BytesIO(data)) as poster:
            figure = masked_figure(key, poster)
        operator = PRACTICE_OPERATORS[key]
        title = label_image(chinese(operator["name"]), roman(operator["codename"]))
        save_png(figure, destination / (key + "-figure.png"))
        save_png(title, destination / (key + "-title.png"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--source-dir", type=Path, help="Directory of original files named as in the source URLs")
    parser.add_argument("--cache", type=Path, help="Reuse the CN catalog font cache")
    args = parser.parse_args()
    install(args.destination, args.source_dir, args.cache)
