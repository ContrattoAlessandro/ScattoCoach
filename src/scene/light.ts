import { sampleDepth, type DepthMap } from '../ai/depth';
import type { Face, Point } from '../ai/faces';
import type { Pixels } from '../ai/pixels';
import { toLab, type LabGrid } from './raster';
import { boxOfCells, components, depthOnGrid, quantile, surroundCells } from './subject';
import type { ColorReading, FaceLight, LightReading, Subject } from './types';

interface Patch {
  L: number;
  a: number;
  b: number;
}

/** Colore mediano di un dischetto, in frazioni della foto. */
function patchAt(image: Pixels, center: Point, radius: number): Patch | null {
  const cx = center.x * image.width;
  const cy = center.y * image.height;
  const L: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  for (let y = Math.ceil(cy - radius); y <= cy + radius; y++) {
    for (let x = Math.ceil(cx - radius); x <= cx + radius; x++) {
      if (x < 0 || y < 0 || x >= image.width || y >= image.height || Math.hypot(x - cx, y - cy) > radius) continue;
      const p = (y * image.width + x) * 4;
      const lab = toLab(image.data[p], image.data[p + 1], image.data[p + 2]);
      L.push(lab[0]);
      a.push(lab[1]);
      b.push(lab[2]);
    }
  }
  if (L.length < 6) return null;
  return { L: quantile(L, 0.5), a: quantile(a, 0.5), b: quantile(b, 0.5) };
}

const luminance = (L: number) => (L > 8 ? ((L + 16) / 116) ** 3 : L / 903.3);

/** Come cade la luce sul volto: confronta le guance, la fronte e le orbite. */
export function readFaceLight(image: Pixels, face: Face): FaceLight | null {
  const toPixels = (p: Point): Point => ({ x: p.x * image.width, y: p.y * image.height });
  const left = toPixels(face.eyes.left);
  const right = toPixels(face.eyes.right);
  const span = Math.hypot(right.x - left.x, right.y - left.y);
  if (span < 11 || Math.abs(face.yaw) > 0.62) return null;
  const radius = span * 0.15;
  const spot = (p: Point): Point => ({ x: p.x / image.width, y: p.y / image.height });
  const mouth = { left: toPixels(face.mouth.left), right: toPixels(face.mouth.right) };
  // Il lato piu' lontano di un viso girato e' schiacciato: ci si allarga di meno.
  const outward = (side: 'left' | 'right') => span * (0.13 - (side === 'left' ? -face.yaw : face.yaw) * 0.12);
  const leftCheek = patchAt(image, spot({ x: (left.x + mouth.left.x) / 2 - outward('left'), y: (left.y * 0.45 + mouth.left.y * 0.55) }), radius);
  const rightCheek = patchAt(image, spot({ x: (right.x + mouth.right.x) / 2 + outward('right'), y: (right.y * 0.45 + mouth.right.y * 0.55) }), radius);
  if (!leftCheek || !rightCheek) return null;
  const isSkin = ({ a, b, L }: Patch) => L > 12 && a > 1.5 && b > 1 && Math.hypot(a, b) > 6 && b < a * 6;
  if (!isSkin(leftCheek) || !isSkin(rightCheek)) return null;
  const middle = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
  const nose = toPixels(face.nose);
  const forehead = patchAt(image, spot({ x: middle.x - (nose.x - middle.x) * 0.75, y: middle.y - (nose.y - middle.y) * 0.95 }), radius);
  const sockets = [left, right].map((eye) => patchAt(image, spot({ x: eye.x, y: eye.y - span * 0.17 }), radius * 0.8));
  const cheeks = (luminance(leftCheek.L) + luminance(rightCheek.L)) / 2;
  const socket = sockets.reduce((sum, s) => sum + (s ? luminance(s.L) : cheeks), 0) / 2;
  const lumaLeft = luminance(leftCheek.L);
  const lumaRight = luminance(rightCheek.L);
  return {
    brightSide: lumaLeft >= lumaRight ? 'left' : 'right',
    ratio: Math.max(lumaLeft, lumaRight) / Math.max(1e-4, Math.min(lumaLeft, lumaRight)),
    darkEyes: socket < cheeks * 0.42 && (!forehead || luminance(forehead.L) > cheeks * 0.95),
    level: (leftCheek.L + rightCheek.L) / 2,
  };
}

/**
 * Direzione della luce sui volumi: se la luminosita' segue l'orientamento della superficie
 * (ricavato dalla profondita'), la foto ha un modellato e ne conosciamo il verso.
 */
export function readShading(depth: DepthMap, grid: LabGrid, subject: Subject): { direction: LightReading['direction']; fit: number; amount: number } {
  const { rows, cols, mask } = subject;
  const none = { direction: null, fit: 0, amount: 0 };
  const step = 0.55 / Math.max(rows, cols);
  const samples: [number, number, number][] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const r = Math.floor(i / cols);
    const c = i % cols;
    if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1) continue;
    if (!mask[i - 1] || !mask[i + 1] || !mask[i - cols] || !mask[i + cols]) continue; // via i contorni
    const x = (c + 0.5) / cols;
    const y = (r + 0.5) / rows;
    const d = sampleDepth(depth, x, y);
    const dx = (sampleDepth(depth, x + step, y) - sampleDepth(depth, x - step, y)) / (2 * step);
    const dy = (sampleDepth(depth, x, y + step) - sampleDepth(depth, x, y - step)) / (2 * step);
    const k = 0.55 / Math.max(0.05, d);
    // Dove la vicinanza cala verso destra, la superficie guarda a destra.
    const nx = -dx * k;
    const ny = -dy * k;
    const size = Math.hypot(nx, ny, 1);
    samples.push([nx / size, ny / size, luminance(grid.L[i])]);
  }
  if (samples.length < 12) return none;
  const n = samples.length;
  const mean = [0, 0, 0];
  for (const s of samples) for (let k = 0; k < 3; k++) mean[k] += s[k] / n;
  let xx = 0, yy = 0, xy = 0, xl = 0, yl = 0, ll = 0;
  for (const s of samples) {
    const x = s[0] - mean[0];
    const y = s[1] - mean[1];
    const l = s[2] - mean[2];
    xx += x * x; yy += y * y; xy += x * y; xl += x * l; yl += y * l; ll += l * l;
  }
  xx += n * 1e-4;
  yy += n * 1e-4;
  const det = xx * yy - xy * xy;
  if (det <= 0 || ll <= 0) return none;
  const gx = (xl * yy - yl * xy) / det;
  const gy = (yl * xx - xl * xy) / det;
  const explained = Math.max(0, (gx * xl + gy * yl) / ll);
  const fit = Math.sqrt(Math.min(1, explained));
  const amount = Math.hypot(gx * Math.sqrt(xx / n), gy * Math.sqrt(yy / n)) / Math.max(0.01, mean[2]);
  if (fit < 0.3) return { direction: null, fit, amount };
  const size = Math.hypot(gx, gy, mean[2]);
  return { direction: { x: gx / size, y: gy / size, z: mean[2] / size }, fit, amount };
}

/** Il cielo: zone lontanissime attaccate al bordo alto. */
function readSky(depth: DepthMap, { rows, cols, L, a, b }: LabGrid): LightReading['sky'] {
  const distant = depthOnGrid(depth, rows, cols).map((d) => (d < 0.05 ? 1 : 0));
  const cells = components(distant, rows, cols).filter((group) => group.some((i) => i < cols)).flat();
  if (cells.length < rows * cols * 0.06) return null;
  const mean = cells.reduce((sum, i) => sum + L[i], 0) / cells.length;
  return {
    L: mean,
    chroma: cells.reduce((sum, i) => sum + Math.hypot(a[i], b[i]), 0) / cells.length,
    texture: Math.sqrt(cells.reduce((sum, i) => sum + (L[i] - mean) ** 2, 0) / cells.length),
  };
}

export function readLight(image: Pixels, depth: DepthMap, grid: LabGrid, subject: Subject | null, face: Face | undefined): LightReading {
  const { rows, cols, L } = grid;
  let high = 0;
  let low = 0;
  const count = image.width * image.height;
  for (let p = 0; p < count * 4; p += 4) {
    const { data } = image;
    if (data[p] >= 252 && data[p + 1] >= 252 && data[p + 2] >= 252) high++;
    else if (data[p] <= 5 && data[p + 1] <= 5 && data[p + 2] <= 5) low++;
  }
  let meanL = 0;
  for (const v of L) meanL += v / L.length;
  const inside: number[] = [];
  if (subject) for (let i = 0; i < subject.mask.length; i++) if (subject.mask[i]) inside.push(L[i]);
  const ring = subject ? surroundCells(subject.mask, rows, cols).map((i) => L[i]) : [];
  const average = (values: number[], fallback: number) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : fallback);
  const faceLight = face ? readFaceLight(image, face) : null;
  const subjectL = faceLight ? faceLight.level : average(inside, meanL);
  const surroundL = average(ring, meanL);

  const bright = Array.from(L, (v, i) => (v > 86 && v > subjectL + 16 && !(subject?.mask[i]) ? 1 : 0));
  const spot = components(bright, rows, cols).sort((a, b) => b.length - a.length)[0];
  let hotspot: LightReading['hotspot'] = null;
  if (spot && spot.length >= L.length * 0.008) {
    const box = boxOfCells(spot, rows, cols);
    hotspot = {
      center: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      area: spot.length / L.length,
      L: average(spot.map((i) => L[i]), 0),
    };
  }

  const shading = subject ? readShading(depth, grid, subject) : { direction: null, fit: 0, amount: 0 };
  let modelling = Math.min(1, shading.fit * Math.min(1, shading.amount / 0.35));
  let { direction } = shading;
  if (faceLight) {
    modelling = Math.min(1, Math.max(0, (faceLight.ratio - 1.12) / 1.1));
    if (faceLight.ratio >= 1.2) {
      const side = (faceLight.brightSide === 'right' ? 1 : -1) * Math.min(0.9, (faceLight.ratio - 1) * 0.7);
      direction = { x: side, y: direction?.y ?? -0.2, z: Math.sqrt(Math.max(0.05, 1 - side * side)) };
    } else direction = { x: 0, y: direction?.y ?? 0, z: 1 };
  }

  const brightLevel = quantile(L, 0.8);
  let warmth = 0;
  let warmCount = 0;
  for (let i = 0; i < L.length; i++) {
    if (L[i] < brightLevel || L[i] > 97) continue;
    warmth += grid.b[i];
    warmCount++;
  }
  return {
    direction,
    modelling,
    face: faceLight,
    subjectL,
    surroundL,
    meanL,
    clippedHigh: high / count,
    clippedLow: low / count,
    contrast: quantile(L, 0.95) - quantile(L, 0.05),
    hotspot,
    warmth: warmCount ? warmth / warmCount : 0,
    sky: readSky(depth, grid),
  };
}

function hueName(a: number, b: number): 'rosso' | 'giallo' | 'verde' | 'blu' {
  const degrees = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  if (degrees < 55 || degrees >= 330) return 'rosso';
  if (degrees < 110) return 'giallo';
  if (degrees < 200) return 'verde';
  return 'blu';
}

export function readColor(grid: LabGrid, subject: Subject | null): ColorReading {
  const { rows, cols, L, a, b } = grid;
  const chroma = Float32Array.from(a, (v, i) => Math.hypot(v, b[i]));
  let mean = 0;
  for (const v of chroma) mean += v / chroma.length;
  if (!subject) return { subjectContrast: 0, chroma: mean, distraction: null };
  const average = (cells: number[]) => {
    const sum = [0, 0, 0];
    for (const i of cells) {
      sum[0] += L[i] / cells.length;
      sum[1] += a[i] / cells.length;
      sum[2] += b[i] / cells.length;
    }
    return sum;
  };
  const inside: number[] = [];
  for (let i = 0; i < subject.mask.length; i++) if (subject.mask[i]) inside.push(i);
  const ring = surroundCells(subject.mask, rows, cols);
  let subjectContrast = 0;
  if (inside.length && ring.length) {
    const p = average(inside);
    const q = average(ring);
    subjectContrast = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }
  const own = inside.length ? quantile(inside.map((i) => chroma[i]), 0.7) : mean;
  // Solo i colori caldi e pieni rubano davvero l'occhio: rosso, arancio, giallo.
  const loud = Array.from(chroma, (v, i) => {
    const hue = (Math.atan2(b[i], a[i]) * 180) / Math.PI;
    return v > 52 && v > own * 1.7 && v > mean * 2.6 && hue > -20 && hue < 92 && !subject.mask[i] ? 1 : 0;
  });
  const blob = components(loud, rows, cols)
    .filter((cells) => cells.length >= 3 && cells.length < L.length * 0.07)
    .sort((x, y) => y.length - x.length)[0];
  let distraction: ColorReading['distraction'] = null;
  if (blob) {
    const box = boxOfCells(blob, rows, cols);
    const [, da, db] = average(blob);
    distraction = {
      center: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      area: blob.length / L.length,
      hue: hueName(da, db),
    };
  }
  return { subjectContrast, chroma: mean, distraction };
}
