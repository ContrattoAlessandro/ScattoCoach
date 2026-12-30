"""Tara il voto 0-10 sui percentili di 1.684 foto votate da persone (AADB test + TAD66K).

Uso: python -I tools/ai/calibrate.py <cartella di lavoro> [uscita.json]

Il voto combina il giudice (70%) con una testa addestrata su AADB (30%): su AADB la concordanza
sale, su TAD66K resta uguale. Dal vivo si usa il lato 448 (o 336 sui telefoni lenti); allo scatto
la media fra 448 e 1024. Ogni variante ha la sua tabella, cosi' il numero resta lo stesso.
"""
import csv
import glob
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from charm_ref import spearman  # noqa: E402
from train_heads import labels, load, pack  # noqa: E402

HEAD_SHARE = 0.3
CURVE = [(0, 1.5), (1, 2.6), (5, 3.5), (25, 5.0), (50, 6.0), (75, 7.2), (90, 8.0), (97, 9.0), (99.5, 9.6), (100, 10)]


def raw_scores(folder, pattern):
    table = {}
    for file in glob.glob(str(folder / pattern)):
        for row in csv.reader(open(file, encoding="utf8")):
            table[row[0]] = float(row[2])
    return table


def main():
    root = Path(sys.argv[1])
    feat, bench = root / "feat", root / "bench"
    heads = np.load(feat / "heads.npz")
    human = {"aadb": labels(root / "dl/aadb/labels", "TestNew", "score")}
    human["tad"] = {
        line.rsplit(" ", 1)[0]: float(line.rsplit(" ", 1)[1])
        for line in (bench / "tad_labels.txt").read_text(encoding="utf8").splitlines() if line.strip()
    }
    clip = {"aadb": load(feat, "clip_test_orig.npz"), "tad": load(feat, "clip_tad.npz")}
    full = {"aadb": raw_scores(bench, "A1024_*.csv"), "tad": raw_scores(bench, "T1024_*.csv")}
    names = {k: sorted(n for n in human[k] if n in clip[k][0] and n in full[k]) for k in human}
    where = np.array([k for k in names for _ in names[k]])
    target = np.array([human[k][n] for k in names for n in names[k]])

    def variant(side):
        raw, head = [], []
        for kind in names:
            index, x, score = load(feat, f"{'test' if kind == 'aadb' else 'tad'}{side}_*.npz")
            rows = [index[n] for n in names[kind]]
            features = np.concatenate([x[rows], clip[kind][1][[clip[kind][0][n] for n in names[kind]]]], 1)
            raw.append(score[rows])
            head.append(features @ heads["score_both_w"] + heads["score_both_b"])
        return np.concatenate(raw), np.concatenate(head)

    out, points = {"headShare": HEAD_SHARE, "curve": CURVE, "sample": int(len(target)), "variants": {}}, {}
    full_raw = np.array([full[k][n] for k in names for n in names[k]])
    sides = {side: variant(side) for side in (336, 448)}
    for name, side in (("live336", 336), ("live448", 448), ("capture", 448)):
        raw, head = sides[side]
        stats = {"raw": [float(raw.mean()), float(raw.std())], "head": [float(head.mean()), float(head.std())]}
        z = (raw - raw.mean()) / raw.std()
        if name == "capture":
            stats["full"] = [float(full_raw.mean()), float(full_raw.std())]
            z = (z + (full_raw - full_raw.mean()) / full_raw.std()) / 2
        z = (1 - HEAD_SHARE) * z + HEAD_SHARE * (head - head.mean()) / head.std()
        grid = np.concatenate([[0, 0.5, 1, 2], np.arange(5, 100, 5), [97, 98, 99, 99.5, 100]])
        stats["percentiles"] = [round(float(g), 1) for g in grid]
        stats["quantiles"] = [round(float(np.percentile(z, g)), 4) for g in grid]
        out["variants"][name] = stats
        percentile = np.interp(z, stats["quantiles"], grid)
        points[name] = np.interp(percentile, *zip(*CURVE))
        print(f"{name:8s} AADB {spearman(target[where == 'aadb'], z[where == 'aadb']):.3f}  TAD66K "
              f"{spearman(target[where == 'tad'], z[where == 'tad']):.3f}  voto medio {points[name].mean():.2f}")
    for name in ("live336", "live448"):
        gap = np.abs(points[name] - points["capture"])
        print(f"{name} contro scatto: scarto medio {gap.mean():.2f} punti, 90% entro {np.percentile(gap, 90):.2f}")
    # Senza GPU il voto dal vivo e' quello dell'allievo: solo TinyCLIP, con la sua tabella.
    clip_x = np.concatenate([clip[k][1][[clip[k][0][n] for n in names[k]]] for k in names])
    guess = clip_x @ heads["student_clip_w"] + heads["student_clip_b"]
    z = (guess - guess.mean()) / guess.std()
    out["variants"]["student"] = {
        "raw": [float(guess.mean()), float(guess.std())], "percentiles": [round(float(g), 1) for g in grid],
        "quantiles": [round(float(np.percentile(z, g)), 4) for g in grid],
    }
    points["student"] = np.interp(np.interp(z, out["variants"]["student"]["quantiles"], grid), *zip(*CURVE))
    gap = np.abs(points["student"] - points["capture"])
    print(f"student  AADB {spearman(target[where == 'aadb'], z[where == 'aadb']):.3f}  TAD66K {spearman(target[where == 'tad'], z[where == 'tad']):.3f}"
          f"  scarto medio dallo scatto {gap.mean():.2f} punti, 90% entro {np.percentile(gap, 90):.2f}")
    out["scoreHead"] = {"weights": pack(heads["score_both_w"]), "bias": float(heads["score_both_b"])}
    out["student"] = {"weights": pack(heads["student_clip_w"]), "bias": float(heads["student_clip_b"])}
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(out), encoding="utf8")
        print("scritto", sys.argv[2])


if __name__ == "__main__":
    main()
