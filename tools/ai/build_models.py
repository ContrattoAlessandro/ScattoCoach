"""Raccoglie i modelli compressi in public/models/ e ne scrive l'elenco per l'app.

Uso: python -I tools/ai/build_models.py <judge.onnx> <scene.onnx> <depth.onnx> <faces.onnx> <pos_embed.npy>
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "public" / "models"

judge, scene, depth, faces, positions = map(Path, sys.argv[1:6])
TARGET.mkdir(parents=True, exist_ok=True)
for source, name in ((judge, "judge.onnx"), (scene, "scene.onnx"), (depth, "depth.onnx"), (faces, "faces.onnx")):
    shutil.copyfile(source, TARGET / name)
np.load(positions)[0].astype("<f2").tofile(TARGET / "positions.bin")

listing = {}
for name in ("judge.onnx", "positions.bin", "scene.onnx", "faces.onnx", "depth.onnx"):
    data = (TARGET / name).read_bytes()
    listing[name.split(".")[0]] = {"file": name, "bytes": len(data), "version": hashlib.sha256(data).hexdigest()[:12]}
(ROOT / "src" / "ai" / "data" / "models.json").write_text(json.dumps(listing, indent=2) + "\n", encoding="utf8", newline="\n")
print(json.dumps(listing), f"{sum(v['bytes'] for v in listing.values()) / 1e6:.1f} MB")
