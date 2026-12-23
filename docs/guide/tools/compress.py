"""Shrinks the guide screenshots in place (run by `npm run guide:shots` after capturing; needs Python 3 with Pillow).

Each PNG is scaled down to at most 1440 pixels wide (about 230 dpi across the printed text width) and reduced to a
64-colour palette without dithering: interface pictures are flat colour, so text stays sharp while the files shrink
to about a quarter. A picture that already has a palette is left alone, so running it twice changes nothing.

    python docs/guide/tools/compress.py [folder ...]     (default: docs/guide/img/tr and docs/guide/img/en)
"""
import glob
import os
import sys

from PIL import Image

MAX_WIDTH = 1440
COLOURS = 64
HERE = os.path.dirname(os.path.abspath(__file__))


def shrink(path):
    im = Image.open(path)
    if im.mode == 'P':
        return False
    im = im.convert('RGB')
    if im.width > MAX_WIDTH:
        im = im.resize((MAX_WIDTH, round(im.height * MAX_WIDTH / im.width)), Image.LANCZOS)
    im = im.quantize(COLOURS, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    im.save(path, 'PNG', optimize=True)
    return True


def main():
    folders = sys.argv[1:] or [os.path.join(HERE, '..', 'img', lang) for lang in ('tr', 'en')]
    done = 0
    for folder in folders:
        for path in sorted(glob.glob(os.path.join(folder, '*.png'))):
            done += shrink(path)
    print(f'compressed {done} picture(s)')


if __name__ == '__main__':
    main()
