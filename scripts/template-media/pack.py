"""Turns the output of still-life.rs into the pictures the templates load.

python scripts/template-media/pack.py <folder with the .ppm and .mask.pgm files> app/assets/templates/media
"""
import os, sys
from PIL import Image, ImageFilter

src, out = sys.argv[1], sys.argv[2]
have = lambda n: os.path.exists(os.path.join(src, n + ".ppm"))
load = lambda n: Image.open(os.path.join(src, n + ".ppm")).convert("RGB")

def jpg(name, to, size=None, q=84):
    if not have(name): return print("missing", name)
    im = load(name)
    if size and im.size != size: im = im.resize(size, Image.LANCZOS)
    im.save(os.path.join(out, to), quality=q, optimize=True, progressive=False, dpi=(300, 300), subsampling=0)

def cut(name, to, size=None, q=86):
    if not have(name): return print("missing", name)
    im = load(name)
    mask = Image.open(os.path.join(src, name + ".mask.pgm")).convert("L")
    im.putalpha(mask)
    if size and im.size != size: im = im.resize(size, Image.LANCZOS)
    im.save(os.path.join(out, to), quality=q, method=6, alpha_quality=95)

jpg("vase", "clay-vase.jpg", (2551, 3378))
jpg("vase", "clay-vase-small.jpg", (900, 1192))
jpg("bowl", "clay-bowl.jpg", (2551, 3378))
jpg("shelf", "clay-shelf.jpg", (5031, 1807))
jpg("stack", "clay-stack.jpg", (1181, 1575))
jpg("cactus", "cactus.jpg", (2000, 2500))
cut("cactus", "cactus-cut.webp", (2000, 2500))
cut("saguaro", "saguaro-cut.webp", (1000, 1400))
cut("orange", "orange-cut.webp", (1300, 1300))
for f in sorted(os.listdir(out)): print(f, os.path.getsize(os.path.join(out, f)) // 1024, "KB")
