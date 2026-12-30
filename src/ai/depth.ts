import { resizePixels, toPlanes, type Pixels } from './pixels';

/** Mappa di vicinanza: 1 = il punto piu' vicino della scena, 0 = infinito (cielo). */
export interface DepthMap {
  width: number;
  height: number;
  data: Float32Array;
}

const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;
const PATCH = 14;

export interface DepthInput {
  data: Float32Array;
  width: number;
  height: number;
}

export function depthInput(image: Pixels, side: number): DepthInput {
  const ratio = side / Math.max(image.width, image.height);
  const fit = (value: number) => Math.max(PATCH * 4, Math.round((value * ratio) / PATCH) * PATCH);
  const width = fit(image.width);
  const height = fit(image.height);
  return { data: toPlanes(resizePixels(image, width, height), MEAN, STD), width, height };
}

/** Porta l'uscita grezza (distanza inversa relativa) nella scala 0..1 senza spostarne lo zero. */
export function normalizeDepth(raw: Float32Array, width: number, height: number): DepthMap {
  const sorted = Float32Array.from(raw).sort();
  const top = Math.max(1e-6, sorted[Math.floor((sorted.length - 1) * 0.995)]);
  const data = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = Math.min(1, Math.max(0, raw[i] / top));
  return { width, height, data };
}

/** Valore interpolato in coordinate 0..1. */
export function sampleDepth(map: DepthMap, x: number, y: number): number {
  const fx = Math.min(map.width - 1, Math.max(0, x * map.width - 0.5));
  const fy = Math.min(map.height - 1, Math.max(0, y * map.height - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(map.width - 1, x0 + 1);
  const y1 = Math.min(map.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const { data, width } = map;
  return (
    (data[y0 * width + x0] * (1 - tx) + data[y0 * width + x1] * tx) * (1 - ty) +
    (data[y1 * width + x0] * (1 - tx) + data[y1 * width + x1] * tx) * ty
  );
}
