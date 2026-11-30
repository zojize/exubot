"""Shared inputs and H.264 output for the ten-file result animations."""
from functools import lru_cache
import json
from sources import DATA
import subprocess

from PIL import Image

HERE = DATA / "ten"
ASSETS = HERE / 'assets'
RENDERER = HERE.parent / 'renderer'
SCREEN = (640, 360)


@lru_cache(maxsize=1)
def catalog():
    return json.loads((RENDERER / 'operators.json').read_text())


def validate(operator_ids):
    keys = tuple(operator_ids)
    if len(keys) != 10:
        raise ValueError('十连寻访需要十位干员')
    for key in keys:
        if key not in catalog():
            raise ValueError(f'找不到干员 {key}')
    return keys


@lru_cache(maxsize=64)
def asset(name):
    with Image.open(ASSETS / (name + '.webp')) as im:
        return im.convert('RGBA')


def video(frames, destination, fps):
    first = next(frames).convert('RGB')
    with subprocess.Popen(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'rawvideo',
                           '-pix_fmt', 'rgb24', '-s', f'{first.width}x{first.height}', '-r', str(fps),
                           '-i', 'pipe:0', '-an', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
                           '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709', '-movflags', '+faststart', str(destination)],
                          stdin=subprocess.PIPE) as encoder:
        try:
            encoder.stdin.write(first.tobytes())
            for frame in frames:
                encoder.stdin.write(frame.convert('RGB').tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError('十连寻访动画编码失败')
    return destination
