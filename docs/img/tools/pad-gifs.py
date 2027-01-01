"""Fits the showcase table's GIFs into one frame size, so the cells of a README row line up.

Each GIF is scaled down (never up) to fit 960 x 720 and centred on a canvas of that size, filled with the colour of
its own top-left pixel (the light canvas grid; the Doom GIFs, whose corners are the game or the window's
surroundings, get the canvas colour of the others), so nothing of the picture is cut. Run it after `npm run showcase:shots`;
it needs ffmpeg on PATH and Python with Pillow. A GIF that already has the size is left alone.

    python docs/img/tools/pad-gifs.py [name ...]     (default: the fourteen GIFs of the showcase table)
"""
import os
import subprocess
import sys

from PIL import Image

W, H = 960, 720
HERE = os.path.dirname(os.path.abspath(__file__))
IMG = os.path.dirname(HERE)
TABLE = ['color-snake', 'snake-gates', 'color-bricks', 'bricks', 'color-blocks', 'ball', 'doom', 'doom-window',
         'gate-cube', 'shapes3d', 'landscape', 'seaside', 'mandelbrot', 'gpu2d']
# the padding colour of a GIF whose top-left pixel is not the canvas: the light canvas of the other GIFs
BG = {'doom': (0, 0, 0), 'doom-window': (247, 249, 251)}
# GIFs not scaled at all, only padded to the frame's 4:3 shape at their own width: the Doom picture (640 x 400) would
# shrink inside a 960 x 720 frame, and scaling it up only makes the file larger; the table shows every cell at the
# column's width, so a 640 x 480 GIF lines up with the 960 x 720 ones
OWN_WIDTH = {'doom'}


def pad(path, bg=None, own_width=False):
    with Image.open(path) as im:
        w, h = im.size
        r, g, b = bg or im.convert('RGB').getpixel((0, 0))
    fw, fh = (w, w * H // W) if own_width else (W, H)
    if (w, h) == (fw, fh):
        return False
    k = min(fw / w, fh / h, 1.0)
    sw, sh = round(w * k) // 2 * 2, round(h * k) // 2 * 2
    out = path + '.tmp.gif'
    vf = (f'scale={sw}:{sh}:flags=lanczos,pad={fw}:{fh}:(ow-iw)/2:(oh-ih)/2:color=0x{r:02x}{g:02x}{b:02x},'
          'split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', path, '-vf', vf, '-loop', '0', out], check=True)
    os.replace(out, path)
    return True


names = sys.argv[1:] or TABLE
for lang in ('en', 'tr'):
    for n in names:
        p = os.path.join(IMG, lang, f'showcase-{n}.gif')
        done = pad(p, BG.get(n), n in OWN_WIDTH)
        print(f'{lang}/showcase-{n}.gif {"padded" if done else "unchanged"} {os.path.getsize(p) / 1024 / 1024:.2f} MB')
