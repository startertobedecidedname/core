#!/usr/bin/env python3
"""Writes the curated screenshots kept in git.

design/tools/shoot.mjs writes every shot to design/screens/all/ (git-ignored; CI keeps it as a build
artifact). This copies the KEEP list to design/screens/ as WebP: lossless (exact colours for brand, theme and
contrast review) unless the screen is mostly photography and lossless would pass 150 KB; those use
quality 90, which leaves flat UI colours within one step. Shots not yet taken are skipped.
Usage: python3 design/tools/optimise.py   (needs Pillow)"""
from pathlib import Path
from PIL import Image

SCREENS = Path(__file__).resolve().parents[1] / "screens"
ALL = SCREENS / "all"
KEEP = [
    "index-1440",
    "store-taqueria-390", "store-taqueria-1440", "store-taqueria-item-390", "store-taqueria-dark-390",
    "cart-390", "checkout-separate-390", "track-390", "booking-service-390", "booking-slot-390", "shop-product-1440",
    "marketplace-390", "marketplace-1440",
    "app-home-390", "app-store-390", "app-biz-orders-390", "app-biz-camera-390",
    "dash-home-1440", "dash-orders-1440", "dash-menu-edit-1440", "dash-billing-1440",
    "kitchen-1440", "signup-account-1440", "signup-review-1440",
    "themes-1440", "brand-1440",
]
total = 0
for name in KEEP:
    src = ALL / f"{name}.png"
    if not src.exists():
        continue
    dst = SCREENS / f"{name}.webp"
    im = Image.open(src).convert("RGB")
    im.save(dst, lossless=True, method=6, quality=100)
    if dst.stat().st_size > 150_000:
        im.save(dst, quality=90, method=6)
    total += dst.stat().st_size
print(f"curated {len(KEEP)} screens: {total/1e6:.2f} MB in design/screens/")
