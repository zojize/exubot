"""Project ten stock files using the recorded transforms of an Arknights ten-pull."""
from dataclasses import dataclass
from functools import lru_cache
import json
import math
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

from .common import ASSETS, SCREEN, asset, catalog, validate, video

DURATION = 1.35
FIRST = 195
LAST = 234


@lru_cache(maxsize=1)
def poses():
    return json.loads((ASSETS / 'fan-poses.json').read_text())


def coefficients(rows):
    # A four-corner projective transform maps screen pixels back into the texture.
    for col in range(8):
        pivot = max(range(col,8),key=lambda r:abs(rows[r][col]))
        rows[col],rows[pivot]=rows[pivot],rows[col]
        factor=rows[col][col]
        rows[col]=[a/factor for a in rows[col]]
        for r in range(8):
            if r!=col:
                factor=rows[r][col]
                rows[r]=[a-b*factor for a,b in zip(rows[r],rows[col])]
    return [row[-1] for row in rows]


def draw_paper(canvas, texture, corners):
    x0=max(0,math.floor(min(x for x,y in corners))-3); x1=min(canvas.width,math.ceil(max(x for x,y in corners))+4)
    y0=max(0,math.floor(min(y for x,y in corners))-3); y1=min(canvas.height,math.ceil(max(y for x,y in corners))+4)
    if x0>=x1 or y0>=y1:
        return
    rows=[]
    w,h=texture.size
    for (x,y),(u,v) in zip(corners,((0,0),(w,0),(w,h),(0,h))):
        x-=x0;y-=y0
        rows += [[x,y,1,0,0,0,-x*u,-y*u,u], [0,0,0,x,y,1,-x*v,-y*v,v]]
    tile=texture.transform((x1-x0,y1-y0),Image.Transform.PERSPECTIVE,coefficients(rows),Image.Resampling.BILINEAR)
    mask=tile.getchannel('A')
    shadow=mask.filter(ImageFilter.GaussianBlur(1.5)).point(lambda a:round(a*.38))
    canvas.paste((7,8,11),(x0+1,y0+2,x1+1,y1+2),shadow)
    canvas.paste(tile,(x0,y0),mask)


@lru_cache(maxsize=48)
def material(tier,index):
    tex=asset(f'folder_{tier}')
    if tier=='cover':
        return tex
    brightness=.968-index*.019
    return ImageEnhance.Brightness(tex).enhance(brightness)


@dataclass
class Stage:
    holding: Image.Image
    scene: Image.Image
    tiers: tuple
    size: tuple
    offset: tuple
    separate_plate: bool


def prepare(operator_ids,upright,size=None,background=None):
    keys=validate(operator_ids); tiers=tuple(catalog()[k]['rarity'] for k in keys)
    holding=upright.convert('RGB').resize(SCREEN,Image.Resampling.LANCZOS)
    # Match the last native file pose before the ten-paper camera takes over.
    upright_poses = json.loads((ASSETS / 'upright-poses.json').read_text())
    measured = upright_poses[str(max(tiers))]
    first = poses()[str(FIRST)][0]
    offset = tuple((x - fx, y - fy) for (x, y), (fx, fy) in zip(measured, first))
    scene=holding.copy()
    repair=scene.copy()
    if background is not None:
        repair=background.convert('RGB').resize(SCREEN,Image.Resampling.LANCZOS)
    else:
        patch=asset('cover-repair').convert('RGB')
        if max(tiers)<6:
            hue={3:149,4:193,5:29}[max(tiers)]
            h,s,v=patch.convert('HSV').split()
            h=h.point(lambda a:hue)
            patch=Image.merge('HSV',(h,s,v)).convert('RGB')
        repair.paste(patch,(177,22))
    mask=Image.new('L',SCREEN)
    corner_mask = [(183, 28), (391, 26), (398, 306), (187, 312)]
    ImageDraw.Draw(mask).polygon([(x + dx, y + dy) for (x, y), (dx, dy) in zip(corner_mask, offset)], fill=255)
    scene.paste(repair,(0,0),mask.filter(ImageFilter.GaussianBlur(2.1)))
    return Stage(holding, scene, tiers, size or upright.size, offset, background is not None)


@lru_cache(maxsize=80)
def ambient(frame, colored, separate_plate):
    with Image.open(ASSETS / 'fan-light.webp') as source:
        source.seek(frame)
        light = source.convert('RGB' if colored else 'L')
        gain = 2 if colored else 1.1
        if separate_plate:
            light = light.filter(ImageFilter.GaussianBlur(4.0))
            gain *= .14
        light = light.point(lambda x: max(0, min(255, round(128 + (x - 128) * gain))))
        return light.convert('RGB').resize(SCREEN, Image.Resampling.BILINEAR)


def draw(stage, elapsed):
    if elapsed<=0:
        result=stage.holding.copy()
    else:
        pos=min(LAST,FIRST+elapsed*30); n=int(pos); t=pos-n
        a=poses()[str(n)];b=poses()[str(min(n+1,LAST))]
        quads=[[(x0+(x1-x0)*t,y0+(y1-y0)*t) for (x0,y0),(x1,y1) in zip(before,after)] for before,after in zip(a,b)]
        carry = max(0, 1 - elapsed / .32) ** 2
        if carry:
            quads = [[(x + dx * carry, y + dy * carry) for (x, y), (dx, dy) in zip(quad, stage.offset)] for quad in quads]
        result=ImageChops.add(stage.scene,ambient(n-FIRST, max(stage.tiers)==6, stage.separate_plate),offset=-128)
        for j in reversed(range(10)):
            draw_paper(result,material(stage.tiers[j],j),quads[j+1])
        draw_paper(result,material('cover',0),quads[0])
        if elapsed<.10:
            result=Image.blend(stage.holding,result,elapsed/.10)
    return result if result.size==stage.size else result.resize(stage.size,Image.Resampling.LANCZOS)


def render_fan(operator_ids, upright, elapsed, size=None, background=None):
    return draw(prepare(operator_ids,upright,size,background),elapsed)


def render_fan_video(operator_ids, upright, destination, fps=30, size=None, background=None):
    stage=prepare(operator_ids,upright,size,background)
    return video((draw(stage,i/fps) for i in range(math.ceil(DURATION*fps))),destination,fps)
