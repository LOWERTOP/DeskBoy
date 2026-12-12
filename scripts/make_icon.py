# -*- coding: utf-8 -*-
"""从 IP 角色头部素材生成 1024×1024 图标源图"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src', 'assets', '51eae148.png')
OUT = os.path.join(ROOT, 'scripts', 'icon.png')


def main():
    im = Image.open(SRC).convert('RGBA')
    im = im.crop((80, 16, 272, 210))
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    side = int(max(im.size) * 1.12)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - im.width) // 2, (side - im.height) // 2), im)
    canvas = canvas.resize((1024, 1024), Image.LANCZOS)
    canvas.save(OUT, 'PNG')
    print('icon ->', OUT)


if __name__ == '__main__':
    main()
