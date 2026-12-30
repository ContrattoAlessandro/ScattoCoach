"""Decodifica foto per node_runner.mjs: larghezza, altezza (int32) e pixel RGBA su stdout.

Uso: python -I tools/ai/decode.py <cartella> <lato massimo>   (elenco dei nomi su stdin)
"""
import struct
import sys
from pathlib import Path

from PIL import Image, ImageOps

folder, side = Path(sys.argv[1]), int(sys.argv[2])
out = sys.stdout.buffer
for name in sys.stdin.read().split("\n"):
    try:
        image = ImageOps.exif_transpose(Image.open(folder / name.strip())).convert("RGBA")
    except (OSError, ValueError):
        out.write(struct.pack("<2i", 0, 0))
        continue
    if max(image.size) > side:
        ratio = side / max(image.size)
        image = image.resize((round(image.width * ratio), round(image.height * ratio)), Image.LANCZOS)
    out.write(struct.pack("<2i", *image.size))
    out.write(image.tobytes())
