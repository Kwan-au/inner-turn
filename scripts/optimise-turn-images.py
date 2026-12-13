#!/usr/bin/env python3
"""Optimise the homepage "standard turn" gallery images.

Create assets/img/turn/src/ (do not commit or deploy it), drop a replacement photo there as <key>.jpg (JPEG/PNG, ideally 4:3, >= 1152px wide)
and run:  python3 scripts/optimise-turn-images.py
Keys: beds, bathroom, kitchen, floors, photopack, caddy
Outputs <key>-480|800|1152 as .avif, .webp and .jpg next to this folder's parent (assets/img/turn/).
"""
import os, sys
from PIL import Image
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "img", "turn")
src = os.path.join(root, "src")
if not os.path.isdir(src): sys.exit("Create assets/img/turn/src/ with <key>.jpg files first")
W = (480, 800, 1152)
for f in sorted(os.listdir(src)):
    key, ext = os.path.splitext(f)
    if ext.lower() not in (".jpg", ".jpeg", ".png"): continue
    im = Image.open(os.path.join(src, f)).convert("RGB")
    # normalise to 4:3
    w, h = im.size
    th = round(w * 3 / 4)
    if h > th: im = im.crop((0, (h - th) // 2, w, (h - th) // 2 + th))
    elif h < th:
        nw = round(h * 4 / 3); im = im.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    for tw in W:
        if tw > im.width: continue
        r = im.resize((tw, round(tw * 3 / 4)), Image.LANCZOS)
        base = os.path.join(root, f"{key}-{tw}")
        r.save(base + ".avif", quality=50, speed=4)
        r.save(base + ".webp", quality=76, method=6)
        r.save(base + ".jpg", quality=78, optimize=True, progressive=True)
    print("done", key)
