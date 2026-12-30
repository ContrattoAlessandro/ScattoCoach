import type { DepthMap } from '../ai/depth';
import { boxOfCells, components, depthOnGrid, quantile } from './subject';
import type { Planes } from './types';

/** Entro 2 volte la distanza del punto piu' vicino, e entro 6. */
export const NEAR_LIMIT = 0.5;
export const MIDDLE_LIMIT = 1 / 6;

interface Plane {
  a: number; // variazione lungo x (0..1)
  b: number; // variazione lungo y (0..1)
  c: number;
}

function solvePlane(points: readonly (readonly [number, number, number])[]): Plane | null {
  let sx = 0, sy = 0, sd = 0, sxx = 0, syy = 0, sxy = 0, sxd = 0, syd = 0;
  const n = points.length;
  for (const [x, y, d] of points) {
    sx += x; sy += y; sd += d;
    sxx += x * x; syy += y * y; sxy += x * y;
    sxd += x * d; syd += y * d;
  }
  const vxx = sxx - (sx * sx) / n;
  const vyy = syy - (sy * sy) / n;
  const vxy = sxy - (sx * sy) / n;
  const vxd = sxd - (sx * sd) / n;
  const vyd = syd - (sy * sd) / n;
  const det = vxx * vyy - vxy * vxy;
  if (Math.abs(det) < 1e-9) return null;
  const a = (vxd * vyy - vyd * vxy) / det;
  const b = (vyd * vxx - vxd * vxy) / det;
  return { a, b, c: (sd - a * sx - b * sy) / n };
}

/** Generatore pseudocasuale fisso: la stessa foto da' sempre la stessa lettura. */
function randomizer(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Il terreno e' un piano: la vicinanza cresce in modo lineare verso il basso della foto. */
function findGround(near: Float32Array, rows: number, cols: number): { plane: Plane; share: number; horizon: number } | null {
  const points: [number, number, number][] = [];
  for (let r = Math.floor(rows * 0.42); r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const d = near[r * cols + c];
      if (d > 0.03) points.push([(c + 0.5) / cols, (r + 0.5) / rows, d]);
    }
  }
  if (points.length < rows * cols * 0.2) return null;
  const random = randomizer(7);
  const fits = (plane: Plane, [x, y, d]: readonly [number, number, number]) =>
    Math.abs(plane.a * x + plane.b * y + plane.c - d) < 0.022 + d * 0.05;
  let best: { plane: Plane; inliers: number } | null = null;
  for (let trial = 0; trial < 90; trial++) {
    const pick = [0, 1, 2].map(() => points[Math.floor(random() * points.length)]);
    const plane = solvePlane(pick);
    if (!plane || plane.b < 0.35 || Math.abs(plane.a) > plane.b * 0.8) continue;
    let inliers = 0;
    for (const p of points) if (fits(plane, p)) inliers++;
    if (!best || inliers > best.inliers) best = { plane, inliers };
  }
  if (!best) return null;
  const supporters = points.filter((p) => fits(best.plane, p));
  const refined = solvePlane(supporters) ?? best.plane;
  // Deve poggiare in basso: un terreno riconosciuto solo a mezz'aria e' un errore.
  const bottom = supporters.filter(([, y]) => y > 0.8).length;
  if (refined.b < 0.35 || bottom < cols * rows * 0.05) return null;
  const share = supporters.length / (rows * cols);
  if (share < 0.16) return null;
  return { plane: refined, share, horizon: -(refined.c + refined.a * 0.5) / refined.b };
}

export function readPlanes(depth: DepthMap): Planes {
  const cols = depth.width >= depth.height ? 48 : 36;
  const rows = Math.max(12, Math.round((cols * depth.height) / depth.width));
  const near = depthOnGrid(depth, rows, cols);
  const count = rows * cols;
  let nearCells = 0;
  let farCells = 0;
  for (const d of near) {
    if (d >= NEAR_LIMIT) nearCells++;
    else if (d < MIDDLE_LIMIT) farCells++;
  }
  const high = quantile(near, 0.9);
  const low = quantile(near, 0.1);
  const spread = high > 0 ? Math.min(1, Math.max(0, 1 - low / high)) : 0;

  const distant = near.map((d) => (d < 0.05 ? 1 : 0));
  let skyCells = 0;
  for (const cells of components(distant, rows, cols)) if (cells.some((i) => i < cols)) skyCells += cells.length;

  const all: [number, number, number][] = [];
  for (let i = 0; i < count; i++) all.push([((i % cols) + 0.5) / cols, (Math.floor(i / cols) + 0.5) / rows, near[i]]);
  const whole = solvePlane(all);
  let residual = 1;
  let mean = 0;
  if (whole) {
    let sum = 0;
    for (const [x, y, d] of all) {
      sum += Math.abs(whole.a * x + whole.b * y + whole.c - d);
      mean += d / count;
    }
    residual = sum / count / Math.max(mean, 1e-6);
  }
  const slopeX = whole && mean > 0 ? whole.a / mean : 0;
  const slopeY = whole && mean > 0 ? whole.b / mean : 0;
  const flat = residual < 0.075;

  const ground = flat && Math.abs(slopeY) < 0.35 ? null : findGround(near, rows, cols);
  const above = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const x = ((i % cols) + 0.5) / cols;
    const y = (Math.floor(i / cols) + 0.5) / rows;
    if (y < 0.35 || near[i] < 0.34) continue;
    const base = ground ? ground.plane.a * x + ground.plane.b * y + ground.plane.c : 0.62;
    if (near[i] > base + (ground ? 0.09 : 0)) above[i] = 1;
  }
  const standing = components(above, rows, cols)
    .filter((cells) => cells.length > count * 0.008 && cells.length < count * 0.4)
    .sort((a, b) => b.length - a.length)[0];

  return {
    near: nearCells / count,
    middle: 1 - (nearCells + farCells) / count,
    far: farCells / count,
    sky: skyCells / count,
    spread,
    frontalWall: flat && Math.abs(slopeX) < 0.22 && Math.abs(slopeY) < 0.35 && spread < 0.35,
    ground: ground ? { horizon: ground.horizon, share: ground.share } : null,
    foreground: standing ? boxOfCells(standing, rows, cols) : null,
    recession: residual < 0.14 && Math.abs(slopeX) >= 0.22 ? -Math.sign(slopeX) : 0,
  };
}
