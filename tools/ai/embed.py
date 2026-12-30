"""Calcola le caratteristiche di un elenco di foto con TinyCLIP (clip) o col giudice (judge).

Uso: python -I tools/ai/embed.py clip|judge <modello.onnx> <elenco> <cartella foto> <out.npz>
        [--shard 0/1] [--threads 2] [--side 448] [--pos pos_embed.npy] [--limit N]
Le foto per TinyCLIP vengono portate a 224x224 deformando il rapporto, come nell'app.
"""
import argparse
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent))
from charm_ref import CharmTokenizer, load_image, low_priority  # noqa: E402

MEAN = np.array([0.48145466, 0.4578275, 0.40821073], np.float32)[:, None, None]
STD = np.array([0.26862954, 0.26130258, 0.27577711], np.float32)[:, None, None]


def clip_pixels(path):
    image = ImageOps.exif_transpose(Image.open(path)).convert("RGB").resize((224, 224), Image.BICUBIC, reducing_gap=3)
    return ((np.asarray(image, np.float32).transpose(2, 0, 1) / 255 - MEAN) / STD)[None]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=("clip", "judge"))
    parser.add_argument("model")
    parser.add_argument("names")
    parser.add_argument("folder")
    parser.add_argument("out")
    parser.add_argument("--shard", default="0/1")
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--side", type=int, default=448)
    parser.add_argument("--pos")
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    low_priority()
    k, of = map(int, args.shard.split("/"))
    names = [line.split()[0] for line in Path(args.names).read_text(encoding="utf8").splitlines() if line.strip()]
    names = names[: args.limit][k::of]
    options = ort.SessionOptions()
    options.intra_op_num_threads = args.threads
    options.log_severity_level = 3
    session = ort.InferenceSession(args.model, options, providers=["CPUExecutionProvider"])
    tokenizer = CharmTokenizer(args.pos) if args.kind == "judge" else None
    start, done, vectors, scores = time.time(), [], [], []
    for name in names:
        path = Path(args.folder) / name
        try:
            if args.kind == "clip":
                vector = session.run(["image_embeds"], {"pixel_values": clip_pixels(path)})[0][0]
                vector = vector / np.linalg.norm(vector)
                score = 0.0
            else:
                patches, pos, scales = tokenizer.tokenize(load_image(path, args.side))
                score, vector = session.run(["score", "features"], {
                    "patches": patches[None], "pos_embed": pos[None], "scale_ids": scales[None]})
                score, vector = float(np.ravel(score)[0]), vector[0]
        except (OSError, ValueError) as error:
            print("saltata", name, repr(error)[:80])
            continue
        done.append(name)
        vectors.append(vector)
        scores.append(score)
    np.savez(args.out, names=np.array(done), x=np.array(vectors, np.float32), score=np.array(scores, np.float32))
    print(f"{Path(args.out).name}: {len(done)} foto, {(time.time() - start) / max(1, len(done)) * 1000:.0f} ms/foto")


if __name__ == "__main__":
    main()
