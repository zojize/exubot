"""Install the publisher's practice operator images into a private media directory."""
import argparse
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

CDN = "https://img2-tc.tapimg.com/moment/etag/"
# Original operator illustrations from taptap.cn/moment/876426577917774080 (Morpheus)
# and taptap.cn/moment/875492387458123922 (Roland).
IMAGES = {
    "practice_morpheus-portrait.png": (CDN + "tc_1796008842836_c8348877bda226bf.png",
                                     "8baedf0611dfbc7284b0b973e7fe96fb7ae95c253fa33458c9117f074b7891f4"),
    "practice_morpheus-reveal.png": (CDN + "tc_1796008854113_6f7cf820bf4cd518.png",
                                    "47162e0c6b07f4b96f18211fcb8a4b49b30dfee00de3cb3f048b42d87aa4a48e"),
    "practice_roland-portrait.png": (CDN + "tc_1795786361250_c554409f623d8bc8.png",
                                    "80918c630d6fc8acb6f78ad51f2eb856a7aa5747ea2a944b564e8e265f53f11a"),
    "practice_roland-reveal.png": (CDN + "tc_1795786361250_42d4ef046ed353d7.png",
                                  "28e3f6a279978bb69b7a5bf9dc63359f6bea8181404d08d92941d8599100f25c"),
}


def install(destination, source_directory=None):
    destination.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in IMAGES.items():
        target = destination / name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == digest:
            continue
        if source_directory is None:
            with urlopen(url, timeout=30) as response:
                content = response.read(8 * 1024 * 1024 + 1)
        else:
            content = (source_directory / Path(url).name).read_bytes()
        if hashlib.sha256(content).hexdigest() != digest:
            raise ValueError(f"Unexpected SHA-256 for {name}")
        with NamedTemporaryFile(dir=destination, delete=False) as temporary:
            temporary.write(content)
        staging = Path(temporary.name)
        try:
            staging.chmod(0o644)
            staging.replace(target)
        finally:
            staging.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--source-dir", type=Path, help="Directory of original files named as in the source URLs")
    args = parser.parse_args()
    install(args.destination, args.source_dir)
