#!/usr/bin/env python3
"""Recompresses the screenshots losslessly: RGB, max zlib effort, no palette reduction.
Colour accuracy matters more than bytes here: brand, theme and contrast reviews read these files.
Usage: python3 design/tools/optimise.py   (needs Pillow)"""
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "screens"
before = after = 0
for p in sorted(OUT.glob("*.png")):
    before += p.stat().st_size
    im = Image.open(p).convert("RGB")
    im.save(p, optimize=True, compress_level=9)
    after += p.stat().st_size
print(f"{before/1e6:.1f} MB -> {after/1e6:.1f} MB")
