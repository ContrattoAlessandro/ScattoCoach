import type { Face, Point } from '../ai/faces';
import type { LineReading, Segment } from './types';

const TOLERANCE = (22.5 * Math.PI) / 180;

const angleGap = (a: number, b: number) => {
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
};

/**
 * Segmenti rettilinei, versione compatta dell'idea di LSD (von Gioi et al.): si raggruppano i
 * pixel vicini con la stessa direzione del bordo e si adatta un rettangolo sottile.
 */
export function findSegments(gray: Float32Array, width: number, height: number): Segment[] {
  const count = width * height;
  const strength = new Float32Array(count);
  const direction = new Float32Array(count);
  let total = 0;
  for (let y = 1; y < height - 2; y++) {
    for (let x = 1; x < width - 2; x++) {
      const i = y * width + x;
      const a = gray[i];
      const b = gray[i + 1];
      const c = gray[i + width];
      const d = gray[i + width + 1];
      const gx = (b + d - a - c) / 2;
      const gy = (c + d - a - b) / 2;
      strength[i] = Math.hypot(gx, gy);
      direction[i] = Math.atan2(gx, -gy); // direzione del bordo, non del gradiente
      total += strength[i];
    }
  }
  const floor = Math.max(6, (total / count) * 1.1);
  const buckets: number[][] = Array.from({ length: 64 }, () => []);
  for (let i = 0; i < count; i++) if (strength[i] > floor) buckets[Math.min(63, Math.floor(strength[i] / 3))].push(i);

  const used = new Uint8Array(count);
  const diagonal = Math.hypot(width, height);
  const segments: Segment[] = [];
  for (let level = 63; level >= 0; level--) {
    for (const seed of buckets[level]) {
      if (used[seed]) continue;
      const region = [seed];
      used[seed] = 1;
      let sin = Math.sin(direction[seed]);
      let cos = Math.cos(direction[seed]);
      let angle = direction[seed];
      for (let k = 0; k < region.length; k++) {
        const at = region[k];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const next = at + dy * width + dx;
            if (used[next] || strength[next] <= floor || angleGap(direction[next], angle) > TOLERANCE) continue;
            used[next] = 1;
            region.push(next);
            sin += Math.sin(direction[next]);
            cos += Math.cos(direction[next]);
            angle = Math.atan2(sin, cos);
          }
        }
      }
      if (region.length < 14) continue;
      let sum = 0;
      let cx = 0;
      let cy = 0;
      for (const i of region) {
        sum += strength[i];
        cx += (i % width) * strength[i];
        cy += Math.floor(i / width) * strength[i];
      }
      cx /= sum;
      cy /= sum;
      let ixx = 0;
      let iyy = 0;
      let ixy = 0;
      for (const i of region) {
        const dx = (i % width) - cx;
        const dy = Math.floor(i / width) - cy;
        ixx += dx * dx * strength[i];
        iyy += dy * dy * strength[i];
        ixy += dx * dy * strength[i];
      }
      const theta = 0.5 * Math.atan2(2 * ixy, ixx - iyy);
      const ux = Math.cos(theta);
      const uy = Math.sin(theta);
      let from = Infinity;
      let to = -Infinity;
      let side = 0;
      for (const i of region) {
        const dx = (i % width) - cx;
        const dy = Math.floor(i / width) - cy;
        const along = dx * ux + dy * uy;
        from = Math.min(from, along);
        to = Math.max(to, along);
        side = Math.max(side, Math.abs(dy * ux - dx * uy));
      }
      const length = to - from;
      const thickness = 2 * side + 1;
      if (length < diagonal * 0.045 || thickness > length * 0.28 || region.length < length * thickness * 0.38) continue;
      const point = (t: number): Point => ({ x: (cx + ux * t + 0.5) / width, y: (cy + uy * t + 0.5) / height });
      const [a, b] = ux >= 0 ? [point(from), point(to)] : [point(to), point(from)];
      const angleDegrees = (Math.atan2((b.y - a.y) * height, (b.x - a.x) * width) * 180) / Math.PI;
      segments.push({ a, b, length: length / diagonal, angle: angleDegrees });
    }
  }
  return segments.sort((p, q) => q.length - p.length).slice(0, 160);
}

/** Punto di fuga: quello verso cui puntano piu' linee oblique da direzioni diverse. */
function findVanishing(segments: readonly Segment[], aspect: number): LineReading['vanishing'] {
  // Coordinate con lo stesso passo sui due assi, cosi' gli angoli sono veri.
  const lines = segments
    .filter((s) => Math.abs(s.angle) > 7 && Math.abs(s.angle) < 83 && s.length > 0.055)
    .slice(0, 46)
    .map((s) => ({ ax: s.a.x * aspect, ay: s.a.y, bx: s.b.x * aspect, by: s.b.y, length: s.length, angle: s.angle }));
  if (lines.length < 5) return null;
  const total = lines.reduce((sum, l) => sum + l.length, 0);
  let best: { x: number; y: number; support: number; count: number } | null = null;
  const strongest = lines.slice(0, 26);
  for (let i = 0; i < strongest.length; i++) {
    for (let j = i + 1; j < strongest.length; j++) {
      const p = strongest[i];
      const q = strongest[j];
      const rx = p.bx - p.ax;
      const ry = p.by - p.ay;
      const sx = q.bx - q.ax;
      const sy = q.by - q.ay;
      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) < Math.hypot(rx, ry) * Math.hypot(sx, sy) * 0.14) continue;
      const t = ((q.ax - p.ax) * sy - (q.ay - p.ay) * sx) / cross;
      const x = p.ax + rx * t;
      const y = p.ay + ry * t;
      if (x < -0.15 * aspect || x > 1.15 * aspect || y < -0.15 || y > 1.15) continue;
      let support = 0;
      let count = 0;
      let rising = 0;
      let falling = 0;
      let left = 0;
      let right = 0;
      for (const line of lines) {
        const mx = (line.ax + line.bx) / 2;
        const my = (line.ay + line.by) / 2;
        const dx = x - mx;
        const dy = y - my;
        const distance = Math.hypot(dx, dy);
        const lx = line.bx - line.ax;
        const ly = line.by - line.ay;
        const size = Math.hypot(lx, ly);
        if (distance < size * 0.55) continue; // la linea attraversa il punto: non vi converge
        const off = Math.abs(lx * dy - ly * dx) / (size * distance);
        if (off > 0.06) continue;
        support += line.length;
        count++;
        if (line.angle > 0) falling += line.length;
        else rising += line.length;
        if (mx < x) left++;
        else right++;
      }
      const balanced = Math.min(rising, falling) > support * 0.14 && Math.min(left, right) >= 1;
      if (count >= 5 && balanced && (!best || support > best.support)) best = { x, y, support, count };
    }
  }
  if (!best || best.support < total * 0.34 || best.support < 0.5) return null;
  return { point: { x: best.x / aspect, y: best.y }, support: Math.min(1, best.support / total), count: best.count };
}

/** Linea orizzontale lunga, sommando i tratti allineati. */
function findHorizon(segments: readonly Segment[], aspect: number): LineReading['horizon'] {
  const flat = segments.filter((s) => Math.abs(s.angle) < 14);
  let best: LineReading['horizon'] = null;
  for (const base of flat.slice(0, 24)) {
    const slope = Math.tan((base.angle * Math.PI) / 180) * aspect; // in unita' di altezza per larghezza intera
    const at = (x: number) => (base.a.y + base.b.y) / 2 + slope * (x - (base.a.x + base.b.x) / 2);
    const covered = new Uint8Array(100);
    let weighted = 0;
    let weight = 0;
    for (const s of flat) {
      const my = (s.a.y + s.b.y) / 2;
      const mx = (s.a.x + s.b.x) / 2;
      if (Math.abs(my - at(mx)) > 0.014 || Math.abs(s.angle - base.angle) > 4) continue;
      for (let x = Math.max(0, Math.floor(s.a.x * 100)); x < Math.min(100, Math.ceil(s.b.x * 100)); x++) covered[x] = 1;
      weighted += s.angle * s.length;
      weight += s.length;
    }
    let length = 0;
    for (const v of covered) length += v / 100;
    if (length > 0.42 && (!best || length > best.length)) best = { y: at(0.5), angle: weighted / weight, length };
  }
  return best;
}

function findKeystone(segments: readonly Segment[]): number {
  const upright = segments.filter((s) => Math.abs(s.angle) > 68 && s.length > 0.06);
  if (upright.length < 5) return 0;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let leftSide = 0;
  let rightSide = 0;
  for (const s of upright) {
    const x = (s.a.x + s.b.x) / 2 - 0.5;
    // Inclinazione rispetto alla verticale: positiva se la cima pende verso destra.
    const lean = s.angle > 0 ? s.angle - 90 : s.angle + 90;
    const tilt = -lean;
    n += s.length;
    sx += x * s.length;
    sy += tilt * s.length;
    sxx += x * x * s.length;
    sxy += x * tilt * s.length;
    if (x < -0.08) leftSide++;
    if (x > 0.08) rightSide++;
  }
  const spread = sxx - (sx * sx) / n;
  if (leftSide < 2 || rightSide < 2 || spread < 1e-4) return 0;
  return ((sxy - (sx * sy) / n) / spread) * -1;
}

/** Verticale che sembra uscire dalla testa: restituisce la sua x, o null. */
function findHeadPole(segments: readonly Segment[], face: Face | undefined): number | null {
  if (!face || face.height < 0.05) return null;
  const top = face.y - face.height * 0.22;
  for (const s of segments) {
    if (Math.abs(s.angle) < 72) continue;
    const upper = Math.min(s.a.y, s.b.y);
    const lower = Math.max(s.a.y, s.b.y);
    const x = s.a.y > s.b.y ? s.a.x : s.b.x;
    const near = x > face.x + face.width * 0.08 && x < face.x + face.width * 0.92;
    const touches = lower > top - face.height * 0.7 && lower < face.y + face.height * 0.25;
    if (near && touches && lower - upper > Math.max(0.09, face.height * 0.55)) return x;
  }
  return null;
}

/** Correlazione fra meta' sinistra e meta' destra specchiata, senza contare le sfumature verticali. */
function findSymmetry(gray: Float32Array, width: number, height: number): LineReading['symmetry'] {
  const cols = 64;
  const rows = Math.max(16, Math.round((cols * height) / width));
  const cells = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * height) / rows));
    let rowMean = 0;
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * width) / cols));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += gray[y * width + x];
      cells[r * cols + c] = sum / ((y1 - y0) * (x1 - x0));
      rowMean += cells[r * cols + c] / cols;
    }
    for (let c = 0; c < cols; c++) cells[r * cols + c] -= rowMean;
  }
  let best = { axis: 0.5, strength: 0 };
  for (let twice = Math.round(cols * 0.68); twice <= Math.round(cols * 1.32); twice++) {
    let dot = 0;
    let left = 0;
    let right = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const mirror = twice - 1 - c;
        if (mirror <= c || mirror >= cols) continue;
        const u = cells[r * cols + c];
        const v = cells[r * cols + mirror];
        dot += u * v;
        left += u * u;
        right += v * v;
      }
    }
    const strength = dot / Math.max(1, Math.sqrt(left * right));
    if (strength > best.strength) best = { axis: twice / 2 / cols, strength };
  }
  return best;
}

export function readLines(gray: Float32Array, width: number, height: number, face?: Face): LineReading {
  const segments = findSegments(gray, width, height);
  const aspect = width / height;
  return {
    segments,
    vanishing: findVanishing(segments, aspect),
    horizon: findHorizon(segments, aspect),
    headPole: findHeadPole(segments, face),
    keystone: findKeystone(segments),
    symmetry: findSymmetry(gray, width, height),
  };
}
