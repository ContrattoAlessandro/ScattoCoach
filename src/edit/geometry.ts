import { createPixels, type Pixels } from '../ai/pixels';
import type { Box } from '../scene/types';

export interface Frame {
  /** Angolo in alto a sinistra e assi della zona tenuta, in pixel dell'immagine di partenza. */
  originX: number;
  originY: number;
  stepXx: number; // spostamento nell'immagine di partenza per un pixel verso destra
  stepXy: number;
  stepYx: number;
  stepYy: number;
  width: number;
  height: number;
}

/** Rettangolo piu' grande con le stesse proporzioni che resta dentro l'immagine ruotata. */
export function inscribedScale(width: number, height: number, degrees: number): number {
  const angle = Math.abs((degrees * Math.PI) / 180);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return Math.min(width / (width * cos + height * sin), height / (width * sin + height * cos));
}

/** Dove cade la zona finale nell'immagine di partenza. `maxSide` limita il lato lungo del risultato. */
export function frameFor(width: number, height: number, rotate: number, crop: Box | null, maxSide = Infinity): Frame {
  const keep = inscribedScale(width, height, rotate);
  const box = crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const spanX = width * keep * box.width;
  const spanY = height * keep * box.height;
  const ratio = Math.min(1, maxSide / Math.max(spanX, spanY));
  const outWidth = Math.max(1, Math.round(spanX * ratio));
  const outHeight = Math.max(1, Math.round(spanY * ratio));
  // L'immagine gira in senso orario: si leggono i pixel lungo assi girati al contrario.
  const angle = (-rotate * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const localX = (box.x - 0.5) * width * keep;
  const localY = (box.y - 0.5) * height * keep;
  return {
    originX: width / 2 + localX * cos - localY * sin,
    originY: height / 2 + localX * sin + localY * cos,
    stepXx: (cos * spanX) / outWidth,
    stepXy: (sin * spanX) / outWidth,
    stepYx: (-sin * spanY) / outHeight,
    stepYy: (cos * spanY) / outHeight,
    width: outWidth,
    height: outHeight,
  };
}

/** Copia la zona con interpolazione bilineare (o diretta, se non c'e' nulla da interpolare). */
export function warpPixels(source: Pixels, frame: Frame): Pixels {
  const { width, height } = frame;
  const { data, width: sw, height: sh } = source;
  const out = createPixels(width, height);
  const straight = Math.abs(frame.stepXy) < 1e-9 && Math.abs(frame.stepXx - 1) < 1e-6 && Math.abs(frame.stepYy - 1) < 1e-6;
  if (straight) {
    const left = Math.round(frame.originX);
    const top = Math.round(frame.originY);
    for (let y = 0; y < height; y++) {
      const from = ((Math.min(sh - 1, top + y)) * sw + left) * 4;
      out.data.set(data.subarray(from, from + Math.min(width, sw - left) * 4), y * width * 4);
    }
    return out;
  }
  for (let y = 0; y < height; y++) {
    let fx = frame.originX + frame.stepXx * 0.5 + frame.stepYx * (y + 0.5) - 0.5;
    let fy = frame.originY + frame.stepXy * 0.5 + frame.stepYy * (y + 0.5) - 0.5;
    for (let x = 0, o = y * width * 4; x < width; x++, o += 4, fx += frame.stepXx, fy += frame.stepXy) {
      const cx = fx < 0 ? 0 : fx > sw - 1 ? sw - 1 : fx;
      const cy = fy < 0 ? 0 : fy > sh - 1 ? sh - 1 : fy;
      const x0 = cx | 0;
      const y0 = cy | 0;
      const tx = cx - x0;
      const ty = cy - y0;
      const p = (y0 * sw + x0) * 4;
      const right = x0 < sw - 1 ? 4 : 0;
      const below = y0 < sh - 1 ? sw * 4 : 0;
      const a = (1 - tx) * (1 - ty);
      const b = tx * (1 - ty);
      const c = (1 - tx) * ty;
      const d = tx * ty;
      out.data[o] = data[p] * a + data[p + right] * b + data[p + below] * c + data[p + below + right] * d;
      out.data[o + 1] = data[p + 1] * a + data[p + right + 1] * b + data[p + below + 1] * c + data[p + below + right + 1] * d;
      out.data[o + 2] = data[p + 2] * a + data[p + right + 2] * b + data[p + below + 2] * c + data[p + below + right + 2] * d;
      out.data[o + 3] = 255;
    }
  }
  return out;
}

export interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}

/** Stessa zona, letta da una mappa a risoluzione diversa dall'immagine. */
export function warpPlane(plane: Plane, frame: Frame, sourceWidth: number, sourceHeight: number, width: number, height: number): Plane {
  const out = new Float32Array(width * height);
  const kx = plane.width / sourceWidth;
  const ky = plane.height / sourceHeight;
  const scaleX = frame.width / width;
  const scaleY = frame.height / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) * scaleX;
      const v = (y + 0.5) * scaleY;
      const fx = (frame.originX + frame.stepXx * u + frame.stepYx * v) * kx - 0.5;
      const fy = (frame.originY + frame.stepXy * u + frame.stepYy * v) * ky - 0.5;
      out[y * width + x] = samplePlane(plane, fx, fy);
    }
  }
  return { width, height, data: out };
}

export function samplePlane({ width, height, data }: Plane, fx: number, fy: number): number {
  const cx = fx < 0 ? 0 : fx > width - 1 ? width - 1 : fx;
  const cy = fy < 0 ? 0 : fy > height - 1 ? height - 1 : fy;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 < width - 1 ? x0 + 1 : x0;
  const y1 = y0 < height - 1 ? y0 + 1 : y0;
  const tx = cx - x0;
  const ty = cy - y0;
  return (
    (data[y0 * width + x0] * (1 - tx) + data[y0 * width + x1] * tx) * (1 - ty) +
    (data[y1 * width + x0] * (1 - tx) + data[y1 * width + x1] * tx) * ty
  );
}
