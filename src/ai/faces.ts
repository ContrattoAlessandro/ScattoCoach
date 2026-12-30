import { resizePixels, type Pixels } from './pixels';

export interface Point {
  x: number;
  y: number;
}

/** Volto trovato da YuNet; tutte le coordinate sono 0..1 sulla foto. */
export interface Face {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  /** Occhi, naso e angoli della bocca visti nell'immagine: `left` e' il lato sinistro della foto. */
  eyes: { left: Point; right: Point };
  nose: Point;
  mouth: { left: Point; right: Point };
  /** Rotazione del viso: -1 guarda verso sinistra nella foto, 0 di fronte, +1 verso destra. */
  yaw: number;
}

const STRIDES = [8, 16, 32] as const;
export const FACE_OUTPUTS = STRIDES.flatMap((s) => [`cls_${s}`, `obj_${s}`, `bbox_${s}`, `kps_${s}`]);

export interface FaceInput {
  data: Float32Array;
  width: number;
  height: number;
  usedWidth: number;
  usedHeight: number;
}

/** BGR 0..255, lati multipli di 32 (bordo nero a destra e in basso). */
export function faceInput(image: Pixels, side: number): FaceInput {
  const ratio = side / Math.max(image.width, image.height);
  const usedWidth = Math.max(16, Math.round(image.width * ratio));
  const usedHeight = Math.max(16, Math.round(image.height * ratio));
  const small = resizePixels(image, usedWidth, usedHeight);
  const width = Math.ceil(usedWidth / 32) * 32;
  const height = Math.ceil(usedHeight / 32) * 32;
  const data = new Float32Array(3 * width * height);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < usedHeight; y++) {
      let o = (c * height + y) * width;
      for (let x = 0, p = y * usedWidth * 4 + 2 - c; x < usedWidth; x++, p += 4, o++) data[o] = small.data[p];
    }
  }
  return { data, width, height, usedWidth, usedHeight };
}

function overlap(a: Face, b: Face): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.width * a.height + b.width * b.height - w * h);
}

/**
 * Scarta i volti immaginari: uno grande ma incerto (macchie sfocate, musi, statue) e' quasi sempre
 * un errore, tanto piu' se la scena non parla di persone. `people` = probabilita' 0..1 di persone.
 */
export function trustFaces(faces: readonly Face[], people: number): Face[] {
  return faces.filter((face) => {
    const size = Math.min(1, Math.max(0, (face.height - 0.04) / 0.1));
    return face.score >= 0.7 + size * (0.17 - 0.13 * Math.min(1, people * 1.6));
  });
}

/** Decodifica le uscite di YuNet e toglie i doppioni. I volti sono in ordine di grandezza. */
export function decodeFaces(
  outputs: Record<string, Float32Array>,
  input: Pick<FaceInput, 'width' | 'height' | 'usedWidth' | 'usedHeight'>,
  threshold = 0.7,
): Face[] {
  const found: Face[] = [];
  for (const stride of STRIDES) {
    const cls = outputs[`cls_${stride}`];
    const obj = outputs[`obj_${stride}`];
    const box = outputs[`bbox_${stride}`];
    const kps = outputs[`kps_${stride}`];
    const cols = input.width / stride;
    const unit = (value: number) => Math.min(1, Math.max(0, value));
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(unit(cls[i]) * unit(obj[i]));
      if (score < threshold) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const width = Math.exp(box[i * 4 + 2]) * stride;
      const height = Math.exp(box[i * 4 + 3]) * stride;
      const cx = (col + box[i * 4]) * stride;
      const cy = (row + box[i * 4 + 1]) * stride;
      const point = (n: number): Point => ({
        x: ((kps[i * 10 + n * 2] + col) * stride) / input.usedWidth,
        y: ((kps[i * 10 + n * 2 + 1] + row) * stride) / input.usedHeight,
      });
      const sides = (a: Point, b: Point) => (a.x <= b.x ? { left: a, right: b } : { left: b, right: a });
      const eyes = sides(point(0), point(1));
      const nose = point(2);
      const span = Math.max(1e-4, eyes.right.x - eyes.left.x);
      const middle = (eyes.left.x + eyes.right.x) / 2;
      found.push({
        x: (cx - width / 2) / input.usedWidth,
        y: (cy - height / 2) / input.usedHeight,
        width: width / input.usedWidth,
        height: height / input.usedHeight,
        score,
        eyes,
        nose,
        mouth: sides(point(3), point(4)),
        yaw: Math.max(-1, Math.min(1, ((nose.x - middle) / span) * 1.6)),
      });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Face[] = [];
  for (const face of found) if (kept.every((other) => overlap(face, other) < 0.3)) kept.push(face);
  return kept.sort((a, b) => b.width * b.height - a.width * a.height);
}
