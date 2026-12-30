"""Addestra le teste leggere della pagella sugli attributi AADB votati da persone.

Uso: python -I tools/ai/train_heads.py <cartella feat> <cartella etichette AADB> [scene.json]

Ogni testa e' una regressione ridge sulle caratteristiche del giudice (768) e di TinyCLIP (512):
si addestra sulle 8.458 miniature di train, sceglie la regolarizzazione sulle 500 di validazione
e si misura sulle 1.000 foto originali di test, con le loro proporzioni, come nell'app.
Senza terzo argomento stampa solo la tabella; con il terzo scrive il file usato dall'app.
"""
import base64
import glob
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from charm_ref import spearman  # noqa: E402

ATTRIBUTES = {
    "Light": "light", "ColorHarmony": "harmony", "VividColor": "vivid", "Object": "subject", "Content": "content",
    "DoF": "depth", "BalacingElements": "balance", "RuleOfThirds": "thirds", "Symmetry": "symmetry",
    "Repetition": "repetition", "MotionBlur": "motion",
}
SHIPPED = ("light", "harmony", "vivid", "subject", "content", "depth")


def load(folder, pattern):
    names, x, score = [], [], []
    for file in sorted(glob.glob(str(Path(folder) / pattern))):
        data = np.load(file)
        names += [str(n) for n in data["names"]]
        x.append(data["x"])
        score.append(data["score"])
    return {n: i for i, n in enumerate(names)}, np.concatenate(x), np.concatenate(score)


def labels(folder, split, attribute):
    lines = (Path(folder) / f"imgList{split}Regression_{attribute}.txt").read_text().splitlines()
    return {line.split()[0]: float(line.split()[1]) for line in lines if line.strip()}


class Ridge:
    def __init__(self, x):
        self.mean, self.std = x.mean(0), x.std(0) + 1e-6
        z = (x - self.mean) / self.std
        values, self.vectors = np.linalg.eigh(z.T @ z / len(z))
        self.values, self.z, self.n = np.maximum(values, 0), z, len(z)

    def fit(self, y, strength):
        target = self.z.T @ (y - y.mean()) / self.n
        w = self.vectors @ ((self.vectors.T @ target) / (self.values + strength))
        return w / self.std, y.mean() - (w / self.std) @ self.mean


def best_head(ridge, y, x_val, y_val):
    options = []
    for strength in (0.03, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2):
        w, b = ridge.fit(y, strength)
        options.append((spearman(y_val, x_val @ w + b), strength, w, b))
    return max(options, key=lambda o: o[0])


def pack(array):
    return base64.b64encode(np.asarray(array, "<f2").tobytes()).decode()


def main():
    feat, label_dir = Path(sys.argv[1]), sys.argv[2]
    judge_i, judge_x, judge_s = load(feat, "judge256_*.npz")
    clip_i, clip_x, _ = load(feat, "clip_[0-9].npz")
    real_i, real_x, real_s = load(feat, "test448_*.npz")
    orig_i, orig_x, _ = load(feat, "clip_test_orig.npz")

    def matrix(names, kind, original=False):
        a, b = ((real_i, real_x), (orig_i, orig_x)) if original else ((judge_i, judge_x), (clip_i, clip_x))
        parts = []
        if kind != "clip":
            parts.append(a[1][[a[0][n] for n in names]])
        if kind != "judge":
            parts.append(b[1][[b[0][n] for n in names]])
        return np.concatenate(parts, 1).astype(np.float64)

    splits = {s: list(labels(label_dir, s, "score")) for s in ("Train", "Validation", "TestNew")}
    splits["TestNew"] = [n for n in splits["TestNew"] if n in real_i and n in orig_i]
    kinds = ("clip", "judge", "both")
    ridge = {k: Ridge(matrix(splits["Train"], k)) for k in kinds}
    val = {k: matrix(splits["Validation"], k) for k in kinds}
    test = {k: matrix(splits["TestNew"], k, original=True) for k in kinds}
    print(f"{'attributo':18s}" + "".join(f"{k:>9s}" for k in kinds) + "   (Spearman su foto originali di test)")
    heads, human = {}, {}
    for attribute, key in {**ATTRIBUTES, "score": "score"}.items():
        y = {s: labels(label_dir, s, attribute) for s in splits}
        target = {s: np.array([y[s][n] for n in splits[s]]) for s in splits}
        row = []
        for kind in kinds:
            _, strength, w, b = best_head(ridge[kind], target["Train"], val[kind], target["Validation"])
            row.append(spearman(target["TestNew"], test[kind] @ w + b))
            heads[key, kind] = (w, b)
        human[key] = target["TestNew"]
        print(f"{attribute:18s}" + "".join(f"{v:9.3f}" for v in row))
    raw = np.array([real_s[real_i[n]] for n in splits["TestNew"]])
    print(f"voto del giudice da solo: {spearman(human['score'], raw):.3f}")
    learned = test["both"] @ heads["score", "both"][0]
    for share in (0.25, 0.5, 0.75):
        z = (raw - raw.mean()) / raw.std() * (1 - share) + (learned - learned.mean()) / learned.std() * share
        print(f"  giudice + testa voto ({share:.0%}): {spearman(human['score'], z):.3f}")

    # Allievo: stima il voto del giudice dalla sola TinyCLIP, per i telefoni senza WebGPU.
    y = np.array([judge_s[judge_i[n]] for n in splits["Train"]])
    y_val = np.array([judge_s[judge_i[n]] for n in splits["Validation"]])
    _, strength, w, b = best_head(ridge["clip"], y, val["clip"], y_val)
    guess = test["clip"] @ w + b
    print(f"allievo: accordo col giudice {spearman(raw, guess):.3f}, con le persone {spearman(human['score'], guess):.3f}")
    heads["student", "clip"] = (w, b)
    np.savez(feat / "heads.npz", **{f"{k}_{kind}_w": v[0] for (k, kind), v in heads.items()},
             **{f"{k}_{kind}_b": v[1] for (k, kind), v in heads.items()})

    if len(sys.argv) > 3:
        prompts = np.load(feat / "prompts.npz")
        out = {"judgeDim": 768, "clipDim": 512, "heads": {}, "student": {"weights": pack(w), "bias": float(b)}}
        for key in SHIPPED:
            w, b = heads[key, "both"]
            values = np.sort(test["both"] @ w + b)
            out["heads"][key] = {
                "weights": pack(w), "bias": float(b),
                "quantiles": [round(float(np.quantile(values, q)), 4) for q in np.linspace(0, 1, 21)],
            }
        for group in ("scene", "light", "concept"):
            out[group] = {"names": [str(n) for n in prompts[f"{group}_names"]], "vectors": pack(prompts[f"{group}_x"])}
        Path(sys.argv[3]).write_text(json.dumps(out), encoding="utf8")
        print("scritto", sys.argv[3], Path(sys.argv[3]).stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
