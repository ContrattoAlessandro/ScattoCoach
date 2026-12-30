"""Scarica modelli e foto votate usati SOLO in sviluppo (mai inclusi nell'app).

Gli archivi AADB (2,6 GB) e TAD66K (10,6 GB) non vengono scaricati interi: si legge l'indice
remoto dello zip e si prelevano con richieste HTTP Range solo i file che servono.

Uso:  python -I tools/ai/fetch_data.py <cartella_di_lavoro> <gruppo> [<gruppo> ...]
Gruppi: models aadb-labels aadb-thumbs aadb-test tad66k charm-aadb
"""

import concurrent.futures as cf
import io
import random
import struct
import sys
import time
import urllib.request
import zipfile
import zlib
from pathlib import Path

HF = "https://huggingface.co"
MODELS = {
    "charm/para.onnx": f"{HF}/Miosp/charm-onnx/resolve/main/para/model.onnx",
    "charm/para_pos_embed.npy": f"{HF}/Miosp/charm-onnx/resolve/main/para/pos_embed.npy",
    "depth/model_q4.onnx": f"{HF}/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_q4.onnx",
    "depth/model_q4f16.onnx": f"{HF}/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_q4f16.onnx",
    "tinyclip/model.onnx": f"{HF}/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX/resolve/main/onnx/model.onnx",
    "tinyclip/tokenizer.json": f"{HF}/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX/resolve/main/tokenizer.json",
    "yunet/face_detection_yunet_2026may.onnx": f"{HF}/pollen-robotics/face_detection_yunet_2026may/resolve/main/face_detection_yunet_2026may.onnx",
}
CHARM_AADB = {
    "charm/aadb.onnx": f"{HF}/Miosp/charm-onnx/resolve/main/aadb/model.onnx",
    "charm/aadb_pos_embed.npy": f"{HF}/Miosp/charm-onnx/resolve/main/aadb/pos_embed.npy",
}
AADB_ZIP = f"{HF}/datasets/Iceclear/AADB/resolve/main/AADB.zip"
TAD_ZIP = f"{HF}/datasets/Shuai1995/TAD66K_for_Image_Aesthetics_Assessment/resolve/main/TAD66K.zip"
TAD_LABELS = f"{HF}/datasets/Shuai1995/TAD66K_for_Image_Aesthetics_Assessment/resolve/main/labels.zip"
ALLOWED_SUFFIXES = {".jpg", ".jpeg", ".png", ".txt", ".csv"}
CHUNK = 8 << 20


def http_range(url: str, start: int, end: int, tries: int = 5) -> bytes:
    """Byte [start, end] inclusi, con ripetizione in caso di errore di rete."""
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}", "User-Agent": "python-urllib"})
            with urllib.request.urlopen(req, timeout=60) as res:
                data = res.read()
            if len(data) == end - start + 1:
                return data
        except OSError:
            if attempt == tries - 1:
                raise
        time.sleep(1.5 * (attempt + 1))
    raise OSError(f"risposta incompleta da {url}")


def http_size(url: str) -> int:
    req = urllib.request.Request(url, headers={"Range": "bytes=0-0", "User-Agent": "python-urllib"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return int(res.headers["Content-Range"].split("/")[-1])


def fetch_file(url: str, dest: Path, pool: cf.Executor) -> None:
    size = http_size(url)
    if dest.exists() and dest.stat().st_size == size:
        print(f"  gia' presente  {dest.name}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    spans = [(o, min(o + CHUNK, size) - 1) for o in range(0, size, CHUNK)]
    tmp = dest.with_suffix(dest.suffix + ".part")
    with open(tmp, "wb") as fh:
        for data in pool.map(lambda s: http_range(url, *s), spans):
            fh.write(data)
    tmp.replace(dest)
    print(f"  ok {size / 1e6:8.1f} MB  {dest.name}")


class RemoteTail(io.RawIOBase):
    """Vista a sola lettura della coda di un file remoto: basta a zipfile per leggere l'indice."""

    def __init__(self, url: str, tail: int):
        self.size = http_size(url)
        self.start = max(0, self.size - tail)
        spans = [(o, min(o + CHUNK, self.size) - 1) for o in range(self.start, self.size, CHUNK)]
        with cf.ThreadPoolExecutor(8) as pool:
            self.data = b"".join(pool.map(lambda s: http_range(url, *s), spans))
        self.pos = 0

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def readinto(self, buf):
        if self.pos < self.start:
            raise EOFError(f"serve una coda piu' lunga: richiesto {self.pos}, disponibile da {self.start}")
        rel = self.pos - self.start
        part = self.data[rel : rel + len(buf)]
        buf[: len(part)] = part
        self.pos += len(part)
        return len(part)


def zip_index(url: str, tail: int) -> list[zipfile.ZipInfo]:
    while True:
        try:
            return zipfile.ZipFile(io.BufferedReader(RemoteTail(url, tail), 1 << 20)).infolist()
        except EOFError:
            tail *= 3


def fetch_members(url: str, members: list[zipfile.ZipInfo], dest: Path, pool: cf.Executor) -> int:
    """Estrae i membri richiesti raggruppando quelli vicini in un'unica richiesta."""
    dest.mkdir(parents=True, exist_ok=True)
    todo = []
    for m in members:
        name = Path(m.filename).name  # solo il nome: nessun percorso deciso dall'archivio
        if Path(name).suffix.lower() not in ALLOWED_SUFFIXES:
            continue
        out = dest / name
        if not (out.exists() and out.stat().st_size == m.file_size):
            todo.append((m, out))
    todo.sort(key=lambda t: t[0].header_offset)

    groups: list[list] = []
    for item in todo:
        m = item[0]
        end = m.header_offset + m.compress_size + 30 + len(m.filename.encode()) + 512
        if groups and m.header_offset - groups[-1][1] < 128 << 10 and end - groups[-1][0] < CHUNK:
            groups[-1][1] = end
            groups[-1][2].append(item)
        else:
            groups.append([m.header_offset, end, [item]])

    size = http_size(url) if groups else 0

    def work(group) -> int:
        start, end, items = group
        blob = http_range(url, start, min(end, size) - 1)
        for m, out in items:
            p = m.header_offset - start
            if blob[p : p + 4] != b"PK\x03\x04":
                raise ValueError(f"intestazione inattesa per {m.filename}")
            name_len, extra_len = struct.unpack("<HH", blob[p + 26 : p + 30])
            q = p + 30 + name_len + extra_len
            raw = blob[q : q + m.compress_size]
            data = raw if m.compress_type == zipfile.ZIP_STORED else zlib.decompress(raw, -15)
            if zlib.crc32(data) != m.CRC:
                raise ValueError(f"CRC errato per {m.filename}")
            out.write_bytes(data)
        return len(items)

    done = sum(pool.map(work, groups))
    print(f"  ok {done} file nuovi, {len(members) - len(todo)} gia' presenti -> {dest.name}")
    return done


def main() -> None:
    root = Path(sys.argv[1])
    wanted = sys.argv[2:]
    t0 = time.time()
    with cf.ThreadPoolExecutor(12) as pool, cf.ThreadPoolExecutor(4) as outer:
        if "models" in wanted:
            list(outer.map(lambda kv: fetch_file(kv[1], root / kv[0], pool), MODELS.items()))
        if "charm-aadb" in wanted:
            list(outer.map(lambda kv: fetch_file(kv[1], root / kv[0], pool), CHARM_AADB.items()))
        if any(w.startswith("aadb-") for w in wanted):
            index = [i for i in zip_index(AADB_ZIP, 6 << 20) if not i.is_dir()]
            if "aadb-labels" in wanted:
                fetch_members(AADB_ZIP, [i for i in index if "/imgListFiles_label/" in i.filename], root / "aadb/labels", pool)
            if "aadb-thumbs" in wanted:
                fetch_members(AADB_ZIP, [i for i in index if "/datasetImages_warp256/" in i.filename], root / "aadb/warp256", pool)
            if "aadb-test" in wanted:
                fetch_members(AADB_ZIP, [i for i in index if "/AADB_newtest_originalSize/" in i.filename], root / "aadb/test", pool)
        if "tad66k" in wanted:
            fetch_file(TAD_LABELS, root / "tad66k/labels.zip", pool)
            index = [i for i in zip_index(TAD_ZIP, 16 << 20) if not i.is_dir()]
            images = sorted((i for i in index if Path(i.filename).suffix.lower() in {".jpg", ".png"}), key=lambda i: i.filename)
            print(f"  TAD66K: {len(images)} foto nell'indice")
            sample = random.Random(20261230).sample(images, 700)
            fetch_members(TAD_ZIP, sample, root / "tad66k/images", pool)
    print(f"finito in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
