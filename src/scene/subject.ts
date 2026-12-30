import { sampleDepth, type DepthMap } from '../ai/depth';
import type { Face, Point } from '../ai/faces';
import type { JudgeGaze } from '../ai/runner';
import type { Box, Subject } from './types';

/** Media di una mappa di profondita' su ogni cella della griglia. */
export function depthOnGrid(depth: DepthMap, rows: number, cols: number): Float32Array {
  const out = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * depth.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * depth.height) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * depth.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * depth.width) / cols));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += depth.data[y * depth.width + x];
      out[r * cols + c] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Per ogni cella, la quota di pixel a una distanza vicina a `target`: segue bene anche corpi sottili. */
function shareAtDepth(depth: DepthMap, rows: number, cols: number, target: number, tolerance: number): Float32Array {
  const same = new Float32Array(depth.data.length);
  for (let i = 0; i < same.length; i++) same[i] = Math.abs(depth.data[i] - target) < tolerance ? 1 : 0;
  return depthOnGrid({ width: depth.width, height: depth.height, data: same }, rows, cols);
}

/**
 * Vicinanza della persona. Le teste piccole e scure a volte spariscono dalla mappa: se il busto
 * risulta nettamente piu' vicino del viso, e' il busto ad avere ragione.
 */
export function personDepth(depth: DepthMap, face: Face): number {
  const own = faceDepth(depth, face);
  const x = face.x + face.width / 2;
  const rows = [1.25, 1.5, 1.8, 2.1].map((k) => face.y + face.height * k).filter((y) => y < 0.98);
  if (rows.length < 2) return own;
  const chest = quantile(rows.map((y) => sampleDepth(depth, x, y)), 0.5);
  return chest > own * 1.3 + 0.03 ? chest : own;
}

/** Vicinanza del volto, misurata solo sui lineamenti per non prendere lo sfondo. */
function faceDepth(depth: DepthMap, face: Face): number {
  const middle = { x: (face.eyes.left.x + face.eyes.right.x) / 2, y: (face.eyes.left.y + face.eyes.right.y) / 2 };
  const points = [face.nose, middle, face.mouth.left, face.mouth.right, { x: (middle.x + face.nose.x) / 2, y: (middle.y + face.nose.y) / 2 }];
  return quantile(points.map((p) => sampleDepth(depth, p.x, p.y)), 0.5);
}

export function quantile(values: ArrayLike<number>, q: number): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

function smooth(values: Float32Array, rows: number, cols: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let weight = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const y = r + dr;
          const x = c + dc;
          if (y < 0 || x < 0 || y >= rows || x >= cols) continue;
          const w = dr === 0 && dc === 0 ? 2 : 1;
          sum += values[y * cols + x] * w;
          weight += w;
        }
      }
      out[r * cols + c] = sum / weight;
    }
  }
  return out;
}

/** Attenzione senza i tasselli isolati "impazziti", normalizzata a somma 1. */
export function cleanAttention(gaze: JudgeGaze): Float32Array {
  const { rows, cols, attention } = gaze;
  const limit = quantile(attention, 0.985);
  const clipped = attention.map((v) => Math.min(v, limit));
  // Un tassello molto piu' alto di tutti i vicini e' rumore della rete, non un soggetto.
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let highest = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((dr === 0 && dc === 0) || r + dr < 0 || c + dc < 0 || r + dr >= rows || c + dc >= cols) continue;
          highest = Math.max(highest, Math.min(attention[(r + dr) * cols + c + dc], limit));
        }
      }
      const i = r * cols + c;
      if (clipped[i] > highest * 1.8) clipped[i] = highest;
    }
  }
  const soft = smooth(clipped, rows, cols);
  let total = 0;
  for (const v of soft) total += v;
  return soft.map((v) => v / (total || 1));
}

/** Prima componente principale dei tasselli, orientata verso cio' che il giudice guarda. */
export function principalMap(gaze: JudgeGaze, attention: Float32Array): Float32Array {
  const { tokens, dim, rows, cols } = gaze;
  const count = rows * cols;
  const mean = new Float64Array(dim);
  for (let i = 0; i < count; i++) for (let d = 0; d < dim; d++) mean[d] += tokens[i * dim + d] / count;
  let axis = new Float64Array(dim);
  for (let i = 0; i < count; i++) {
    const w = attention[i] - 1 / count;
    for (let d = 0; d < dim; d++) axis[d] += w * (tokens[i * dim + d] - mean[d]);
  }
  const projection = new Float32Array(count);
  for (let step = 0; step < 9; step++) {
    const norm = Math.hypot(...axis) || 1;
    for (let d = 0; d < dim; d++) axis[d] /= norm;
    const next = new Float64Array(dim);
    for (let i = 0; i < count; i++) {
      let dot = 0;
      for (let d = 0, p = i * dim; d < dim; d++, p++) dot += (tokens[p] - mean[d]) * axis[d];
      projection[i] = dot;
      for (let d = 0, p = i * dim; d < dim; d++, p++) next[d] += dot * (tokens[p] - mean[d]);
    }
    axis = next;
  }
  const low = quantile(projection, 0.03);
  const span = quantile(projection, 0.97) - low || 1;
  return projection.map((v) => Math.min(1, Math.max(0, (v - low) / span)));
}

function otsu(values: Float32Array): number {
  const bins = new Float32Array(64);
  for (const v of values) bins[Math.min(63, Math.max(0, Math.floor(v * 64)))]++;
  let total = 0;
  for (let i = 0; i < 64; i++) total += i * bins[i];
  let below = 0;
  let sum = 0;
  let best = 0;
  let cut = 32;
  for (let i = 0; i < 63; i++) {
    below += bins[i];
    sum += i * bins[i];
    const above = values.length - below;
    if (below === 0 || above === 0) continue;
    const gap = sum / below - (total - sum) / above;
    const between = below * above * gap * gap;
    if (between > best) {
      best = between;
      cut = i + 1;
    }
  }
  return cut / 64;
}

/** Zone connesse (8 vicini) di una maschera, ciascuna come elenco di celle. */
export function components(mask: ArrayLike<number | boolean>, rows: number, cols: number): number[][] {
  const seen = new Uint8Array(rows * cols);
  const found: number[][] = [];
  for (let start = 0; start < seen.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k++) {
      const r = Math.floor(cells[k] / cols);
      const c = cells[k] % cols;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const y = r + dr;
          const x = c + dc;
          if (y < 0 || x < 0 || y >= rows || x >= cols) continue;
          const i = y * cols + x;
          if (mask[i] && !seen[i]) {
            seen[i] = 1;
            cells.push(i);
          }
        }
      }
    }
    found.push(cells);
  }
  return found;
}

export function boxOfCells(cells: readonly number[], rows: number, cols: number): Box {
  let top = rows;
  let left = cols;
  let bottom = 0;
  let right = 0;
  for (const i of cells) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    top = Math.min(top, r);
    bottom = Math.max(bottom, r + 1);
    left = Math.min(left, c);
    right = Math.max(right, c + 1);
  }
  return { x: left / cols, y: top / rows, width: (right - left) / cols, height: (bottom - top) / rows };
}

function dilate(mask: Uint8Array, rows: number, cols: number, reach: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!mask[r * cols + c]) continue;
      for (let y = Math.max(0, r - reach); y <= Math.min(rows - 1, r + reach); y++) {
        for (let x = Math.max(0, c - reach); x <= Math.min(cols - 1, c + reach); x++) out[y * cols + x] = 1;
      }
    }
  }
  return out;
}

export interface SubjectInput {
  gaze: JudgeGaze;
  depth: DepthMap;
  faces: readonly Face[];
  /** Probabilita' (0..1) che la foto parli di persone. */
  people: number;
  tap: Point | null;
}

/** Celle attorno al soggetto (non sotto: li' di solito c'e' il terreno su cui poggia). */
export function surroundCells(mask: Uint8Array, rows: number, cols: number): number[] {
  const ring = dilate(mask, rows, cols, Math.max(2, Math.round(Math.max(rows, cols) * 0.09)));
  const tight = dilate(mask, rows, cols, 1);
  let bottom = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) bottom = Math.max(bottom, Math.floor(i / cols));
  const cells: number[] = [];
  for (let i = 0; i < mask.length; i++) if (ring[i] && !tight[i] && Math.floor(i / cols) <= bottom - 1) cells.push(i);
  return cells;
}

/** Un volto piccolo sullo sfondo non e' il soggetto, se la foto parla d'altro o lo sguardo va altrove. */
function outshone(face: Face, people: number, candidates: readonly { cells: number[]; lift: number }[], cellOf: (p: Point) => number): boolean {
  if (face.height >= 0.1 || candidates.length === 0) return false;
  const best = candidates.reduce((a, b) => (b.lift > a.lift ? b : a));
  const at = (down: number) => cellOf({ x: face.x + face.width / 2, y: face.y + face.height * down });
  if (best.cells.includes(at(0.5))) return false;
  // Lo sguardo puo' cadere sui vestiti invece che sul volto: vale solo se la foto e' di persone.
  return people < 0.2 || (best.lift > 0.16 && ![1.5, 3].some((down) => best.cells.includes(at(down))));
}

export function findSubject({ gaze, depth, faces, people, tap }: SubjectInput): Subject | null {
  const { rows, cols } = gaze;
  const count = rows * cols;
  const attention = cleanAttention(gaze);
  const principal = principalMap(gaze, attention);
  const near = depthOnGrid(depth, rows, cols);
  const cellOf = (p: Point) =>
    Math.min(rows - 1, Math.max(0, Math.floor(p.y * rows))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(p.x * cols)));

  // Ogni candidato vale quanta attenzione raccoglie in piu' rispetto alla superficie che occupa.
  const candidates: { cells: number[]; lift: number }[] = [];
  const consider = (mask: ArrayLike<number | boolean>) => {
    for (const cells of components(mask, rows, cols)) {
      if (cells.length < Math.max(3, count * 0.004) || cells.length > count * 0.72) continue;
      let mass = 0;
      for (const i of cells) mass += attention[i];
      candidates.push({ cells, lift: mass - cells.length / count });
    }
  };
  const cut = otsu(principal);
  for (const level of [cut, Math.min(0.92, cut + 0.18)]) consider(principal.map((v) => (v > level ? 1 : 0)));
  const peak = quantile(attention, 0.995);
  for (const share of [0.35, 0.55]) consider(attention.map((v) => (v > peak * share ? 1 : 0)));
  for (const level of [0.8, 0.6, 0.45, 0.3, 0.18]) {
    consider(near.map((v, i) => (v > level && principal[i] > cut * 0.7 ? 1 : 0)));
  }

  const mainFace = faces[0];
  const portrait = mainFace !== undefined && mainFace.height >= 0.045 && !outshone(mainFace, people, candidates, cellOf);
  let source: Subject['source'] = 'gaze';
  let chosen: number[] | null = null;

  if (tap) {
    const target = near[cellOf(tap)];
    const alike = near.map((v) => (Math.abs(v - target) < Math.max(0.05, target * 0.16) ? 1 : 0));
    const inside = [...candidates.filter((c) => c.cells.length < count * 0.5), ...components(alike, rows, cols).map((cells) => ({ cells, lift: 0 }))].filter(
      (c) => c.cells.includes(cellOf(tap)) && c.cells.length < count * 0.5,
    );
    source = 'tap';
    chosen = inside.sort((a, b) => b.lift - a.lift)[0]?.cells ?? null;
    if (!chosen) {
      chosen = [];
      const reach = Math.max(1, Math.round(Math.min(rows, cols) * 0.07));
      const at = cellOf(tap);
      for (let dr = -reach; dr <= reach; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
          const y = Math.floor(at / cols) + dr;
          const x = (at % cols) + dc;
          if (y >= 0 && x >= 0 && y < rows && x < cols) chosen.push(y * cols + x);
        }
      }
    }
  } else if (portrait) {
    source = 'face';
    const middle = { x: mainFace.x + mainFace.width / 2, y: mainFace.y + mainFace.height / 2 };
    const at = cellOf(middle);
    // La persona: zona alla stessa distanza del volto, sotto e attorno a esso.
    const target = personDepth(depth, mainFace);
    const close = shareAtDepth(depth, rows, cols, target, Math.max(0.06, target * 0.24));
    const reachX = mainFace.width * 2.1;
    const mask = close.map((share, i) => {
      const x = ((i % cols) + 0.5) / cols;
      const y = (Math.floor(i / cols) + 0.5) / rows;
      const inReach = Math.abs(x - middle.x) < reachX && y > mainFace.y - mainFace.height * 0.35 && y < mainFace.y + mainFace.height * 8;
      return share > 0.4 && inReach ? 1 : 0;
    });
    // Il viso fa sempre parte della persona, anche dove la mappa lo perde.
    for (let y = mainFace.y; y <= mainFace.y + mainFace.height * 1.15; y += 0.5 / rows) {
      for (let x = mainFace.x + mainFace.width * 0.15; x <= mainFace.x + mainFace.width * 0.85; x += 0.5 / cols) mask[cellOf({ x, y })] = 1;
    }
    mask[at] = 1;
    chosen = components(mask, rows, cols).find((cells) => cells.includes(at)) ?? [at];
  } else {
    chosen = candidates.sort((a, b) => b.lift - a.lift)[0]?.cells ?? null;
  }
  if (!chosen || chosen.length === 0) return null;

  const mask = new Uint8Array(count);
  let mass = 0;
  let strongest = chosen[0];
  for (const i of chosen) {
    mask[i] = 1;
    mass += attention[i];
    if (attention[i] > attention[strongest]) strongest = i;
  }
  const area = chosen.length / count;
  const lift = mass - area;
  const ring = surroundCells(mask, rows, cols);
  const own = source === 'face' ? personDepth(depth, mainFace) : quantile(chosen.map((i) => near[i]), 0.5);
  const around = ring.length > 3 ? quantile(ring.map((i) => near[i]), 0.5) : own;
  const focus =
    source === 'face'
      ? { x: mainFace.x + mainFace.width / 2, y: (mainFace.eyes.left.y + mainFace.eyes.right.y) / 2 }
      : source === 'tap' && tap
        ? tap
        : { x: ((strongest % cols) + 0.5) / cols, y: (Math.floor(strongest / cols) + 0.5) / rows };
  const gazeClarity = Math.min(1, Math.max(0, (lift - 0.08) / 0.32));
  return {
    source,
    box: boxOfCells(chosen, rows, cols),
    focus,
    area,
    clarity: source === 'gaze' ? gazeClarity : Math.max(0.6, gazeClarity),
    mask,
    rows,
    cols,
    near: own,
    surroundNear: around,
    separation: own > 0.02 ? Math.min(1, Math.max(0, 1 - around / own)) : 0,
  };
}
