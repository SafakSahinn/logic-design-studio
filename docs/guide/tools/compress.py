"""Makes the guide screenshots smaller in place without losing resolution (run by `npm run guide:shots` after
capturing; needs Python 3 with Pillow).

The pictures keep the full device resolution of the capture (2880 pixels across the 1440-pixel window, about 460 dpi
across the printed text width), so text and thin wires stay sharp when the PDF is zoomed or printed. Each one is
stored as the smallest of these that keeps it clean:

- a picture of at most 256 colours (most interface pictures): an exact palette, lossless;
- otherwise a 256-colour palette without dithering, if it stays close to the original (no pixel channel more than
  MAX_ERROR off on average, PSNR of at least MIN_PSNR dB): anti-aliased text, shadows and the colour gradients of
  the graphics samples come through;
- otherwise (photo-like pictures: 3D scenes, video output) the full-colour picture, PNG-optimized.

A picture that already has a palette is left alone, so running it twice changes nothing.

    python docs/guide/tools/compress.py [folder ...]     (default: docs/guide/img/tr and docs/guide/img/en)
"""
import glob
import math
import os
import sys

from PIL import Image, ImageChops, ImageStat

COLOURS = 256
MAX_ERROR = 1.2
MIN_PSNR = 40.0
HERE = os.path.dirname(os.path.abspath(__file__))


def quality(a, b):
    """Mean absolute channel error and PSNR (dB) of b against a"""
    diff = ImageChops.difference(a, b)
    stat = ImageStat.Stat(diff)
    mean = sum(stat.mean) / len(stat.mean)
    mse = sum(v / stat.count[0] for v in stat.sum2) / len(stat.sum2)
    psnr = float('inf') if mse == 0 else 10 * math.log10(255 * 255 / mse)
    return mean, psnr


def shrink(path):
    im = Image.open(path)
    if im.mode == 'P':
        return None
    im = im.convert('RGB')
    colours = im.getcolors(COLOURS)
    if colours is not None:
        # every colour the picture has is a palette entry: each pixel maps to itself
        pal = Image.new('P', (1, 1))
        flat = [c for _, rgb in colours for c in rgb]
        pal.putpalette(flat + [0] * (768 - len(flat)))
        out, kind = im.quantize(palette=pal, dither=Image.Dither.NONE), 'exact palette'
        if quality(im, out.convert('RGB'))[0] != 0:
            out, kind = im, 'full colour'
    else:
        q = im.quantize(COLOURS, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        mean, psnr = quality(im, q.convert('RGB'))
        out, kind = (q, f'256 colours, {psnr:.1f} dB') if mean <= MAX_ERROR and psnr >= MIN_PSNR else (im, f'full colour ({psnr:.1f} dB as 256)')
    out.save(path, 'PNG', optimize=True)
    return kind


def main():
    folders = sys.argv[1:] or [os.path.join(HERE, '..', 'img', lang) for lang in ('tr', 'en')]
    done = 0
    for folder in folders:
        for path in sorted(glob.glob(os.path.join(folder, '*.png'))):
            kind = shrink(path)
            if kind:
                done += 1
                print(f'  {os.path.basename(folder)}/{os.path.basename(path)}: {kind}, {os.path.getsize(path) // 1024} KB')
    print(f'compressed {done} picture(s)')


if __name__ == '__main__':
    main()
