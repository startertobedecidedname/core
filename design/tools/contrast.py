#!/usr/bin/env python3
"""Contrast check for the design tokens (WCAG 2.x relative luminance).

Usage: python3 design/tools/contrast.py
Reads the colour tokens from design/prototype/assets/tokens.css and checks
every pair listed in PAIRS. Exit code 1 when a pair misses its minimum.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CSS = (ROOT / "prototype" / "assets" / "tokens.css").read_text()


def block(selector: str) -> dict:
    m = re.search(re.escape(selector) + r"\s*\{(.*?)\n\}", CSS, re.S)
    if not m:
        sys.exit(f"selector not found: {selector}")
    return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;", m.group(1)))


def lum(hex_: str) -> float:
    rgb = [int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def ratio(a: str, b: str) -> float:
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


# (foreground token, background token, minimum, use)
PAIRS = [
    ("text", "surface", 4.5, "body text"),
    ("text", "canvas", 4.5, "body text on canvas"),
    ("text-2", "surface", 4.5, "secondary text"),
    ("text-2", "canvas", 4.5, "secondary text on canvas"),
    ("text-2", "surface-2", 4.5, "secondary text on raised"),
    ("text-3", "surface", 3.0, "placeholder / disabled-adjacent, large or non-essential only"),
    ("ink-contrast", "ink", 4.5, "primary button"),
    ("brand-text", "surface", 4.5, "links, brand text"),
    ("brand-contrast", "brand", 4.5, "brand button"),
    ("brand", "surface", 3.0, "brand non-text (indicator, focus)"),
    ("focus", "surface", 3.0, "focus ring"),
    ("focus", "canvas", 3.0, "focus ring on canvas"),
    ("border-strong", "surface", 3.0, "input border (non-text)"),
    ("success", "surface", 4.5, "success text"),
    ("success", "success-bg", 4.5, "success badge"),
    ("warning", "surface", 4.5, "warning text"),
    ("warning", "warning-bg", 4.5, "warning badge"),
    ("danger", "surface", 4.5, "danger text"),
    ("danger", "danger-bg", 4.5, "danger badge"),
    ("info", "surface", 4.5, "info text"),
    ("info", "info-bg", 4.5, "info badge"),
    ("brand-text", "brand-bg", 4.5, "selected chip"),
    ("text", "surface-raised", 4.5, "text on sheets and dialogs"),
    ("text-2", "surface-raised", 4.5, "secondary text on sheets"),
    ("text-2", "surface-3", 4.5, "secondary text on pressed"),
    ("accent-contrast", "accent", 4.5, "default accent button"),
    ("accent-text", "surface", 4.5, "default accent as text"),
    ("accent-text", "accent-subtle", 4.5, "default accent text on tint"),
    ("on-media-fg", "on-media-bg", 4.5, "controls on photos"),
]

fail = 0
LIGHT = block(":root")
for theme, sel in (("light", ":root"), ("dark", '[data-theme="dark"]')):
    t = {**LIGHT, **block(sel)}  # dark inherits tokens it does not override
    print(f"\n{theme}")
    for fg, bg, minimum, use in PAIRS:
        r = ratio(t[fg], t[bg])
        ok = r >= minimum
        fail += not ok
        print(f"  {'PASS' if ok else 'FAIL'} {r:5.2f}:1 (min {minimum}) {fg} {t[fg]} on {bg} {t[bg]}  {use}")
# Business accents are generated, not listed: design/tools/check-accents.mjs checks them.
sys.exit(1 if fail else 0)
