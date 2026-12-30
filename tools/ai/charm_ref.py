"""Riferimento Python del giudice estetico Charm (solo sviluppo).

Il tokenizer e' adattato da github.com/Miosp/charm-onnx (Apache-2.0), port NumPy di
Charm (Behrad, Tuytelaars, Wagemans, CVPR 2025, github.com/FBehrad/Charm, Apache-2.0).
La versione TypeScript in src/ai/judge/charmTokenizer.ts viene verificata contro questo file.

Differenze rispetto all'originale: lavora su immagini in memoria e accetta un lato massimo
qualsiasi, cosi' si puo' misurare quanto il voto regge alla risoluzione ridotta del mirino.
"""

import numpy as np
from PIL import Image

PATCH = 14
REGION = 2 * PATCH
HIGH_RES_REGIONS = 64
MAX_TOKENS = 1025
FULL_SIDE = 1024
OFFSET = 0.1
A = -0.75  # coefficiente bicubico di PyTorch
PARA_BINS = 1 + 0.5 * np.arange(9)


def _weights(t):
    def near(x):
        return ((A + 2) * x - (A + 3)) * x * x + 1

    def far(x):
        return ((A * x - 5 * A) * x + 8 * A) * x - 4 * A

    return np.stack([far(t + 1), near(t), near(1 - t), far(2 - t)], axis=-1)


def _axis(x, axis, out, ratio):
    x = np.moveaxis(x, axis, -1)
    src = (np.arange(out) + 0.5) * ratio - 0.5
    base = np.floor(src)
    idx = np.clip(base.astype(np.int64)[:, None] + np.arange(-1, 3), 0, x.shape[-1] - 1)
    return np.moveaxis((x[..., idx] * _weights(src - base)).sum(-1), -1, axis)


def bicubic(x, hw, ratio):
    return _axis(_axis(x.astype(np.float64), -1, hw[1], ratio[1]), -2, hw[0], ratio[0]).astype(np.float32)


def _pad(img, m):
    _, h, w = img.shape
    return np.pad(img, ((0, 0), (0, -h % m), (0, -w % m)))


def _pad_or_crop(img, m):
    _, h, w = img.shape
    crop = max(h % m, 1) * max(w % m, 1)
    pad = (-h % m or 1) * (-w % m or 1)
    return img[:, : h - h % m, : w - w % m] if pad > crop else _pad(img, m)


def _grid(img, s):
    c, h, w = img.shape
    r, k = h // s, w // s
    return img.reshape(c, r, s, k, s).transpose(1, 3, 0, 2, 4).reshape(r * k, c, s, s)


def region_sharpness(regions):
    with np.errstate(divide="ignore"):
        return (20 * np.log10(np.abs(np.fft.fft2(regions.astype(np.float64))))).mean(axis=(1, 2, 3))


class CharmTokenizer:
    def __init__(self, pos_embed_path):
        table = np.load(pos_embed_path)
        self.cls = table[0, :1].astype(np.float32)
        patch = table[0, 1:]
        side = int(round(np.sqrt(len(patch))))
        self.grid = patch.reshape(side, side, -1).transpose(2, 0, 1)
        self.cache = {}

    def pos(self, rows, cols):
        if (rows, cols) not in self.cache:
            side = self.grid.shape[-1]
            g = bicubic(self.grid, (rows, cols), (side / (rows + OFFSET), side / (cols + OFFSET)))
            self.cache[rows, cols] = g.reshape(g.shape[0], -1).T
        return self.cache[rows, cols]

    def tokenize(self, img):
        """img: [3, H, W] float32 in 0..1 -> (patches, pos_embed, scale_ids), posizione 0 = CLS."""
        _, h, w = img.shape
        if -(-h // PATCH) * -(-w // PATCH) <= MAX_TOKENS:
            img = _pad(img, PATCH)
            patches = _grid(img, PATCH)
            pos = self.pos(img.shape[1] // PATCH, img.shape[2] // PATCH)
            ids = np.zeros(len(patches), np.int64)
        else:
            img = _pad_or_crop(img, REGION)
            rows, cols = img.shape[1] // REGION, img.shape[2] // REGION
            regions = _grid(img, REGION)
            rank = np.argsort(region_sharpness(regions), kind="stable")
            high = np.sort(rank[-HIGH_RES_REGIONS:])
            low = np.setdiff1d(np.arange(len(regions)), high)
            low_p = bicubic(regions[low], (PATCH, PATCH), (2.0, 2.0))
            high_p = (
                regions[high].reshape(len(high), 3, 2, PATCH, 2, PATCH).transpose(0, 2, 4, 1, 3, 5).reshape(-1, 3, PATCH, PATCH)
            )
            mask = np.zeros((rows, cols), bool)
            mask.flat[high] = True
            mask = mask.repeat(2, 0).repeat(2, 1)
            pos = np.concatenate([self.pos(rows, cols)[low], self.pos(2 * rows, 2 * cols)[mask.ravel()]])
            patches = np.concatenate([low_p, high_p])
            ids = np.repeat([0, 1], [len(low_p), len(high_p)])
        return (
            np.concatenate([np.zeros((1, 3, PATCH, PATCH), np.float32), patches]),
            np.concatenate([self.cls, pos]).astype(np.float32),
            np.concatenate([[0], ids]).astype(np.int64),
        )


def load_image(path, max_side=FULL_SIDE):
    img = Image.open(path).convert("RGB")
    return to_array(img, max_side)


def to_array(img, max_side=FULL_SIDE):
    if max_side and max(img.size) > max_side:
        r = min(max_side / img.width, max_side / img.height)
        img = img.resize((int(img.width * r), int(img.height * r)))
    return np.asarray(img, np.float32).transpose(2, 0, 1) / 255


def spearman(a, b):
    def rank(v):
        v = np.asarray(v, float)
        order = np.argsort(v, kind="stable")
        r = np.empty(len(v))
        r[order] = np.arange(len(v))
        # ranghi medi per i pari merito (i voti AADB sono a passi di 0,05)
        _, inv, cnt = np.unique(v, return_inverse=True, return_counts=True)
        return (np.bincount(inv, r) / cnt)[inv]

    return float(np.corrcoef(rank(a), rank(b))[0, 1])


def low_priority():
    """Lascia il PC reattivo durante i calcoli lunghi (Windows: priorita' sotto il normale)."""
    try:
        import ctypes

        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
    except Exception:
        pass
