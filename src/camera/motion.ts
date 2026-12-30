import type { Pixels } from '../ai/pixels';

const COLS = 48;

export interface MotionFrame {
  cols: number;
  rows: number;
  values: Float32Array;
  at: number;
}

/** Miniatura in grigio con media zero: insensibile ai cambi di esposizione automatica. */
export function motionFrame(image: Pixels, at: number): MotionFrame {
  const cols = COLS;
  const rows = Math.max(16, Math.round((cols * image.height) / image.width));
  const values = new Float32Array(cols * rows);
  let mean = 0;
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * image.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * image.height) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * image.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * image.width) / cols));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const p = (y * image.width + x) * 4;
          sum += image.data[p] * 0.3 + image.data[p + 1] * 0.59 + image.data[p + 2] * 0.11;
          count++;
        }
      }
      values[r * cols + c] = sum / count;
      mean += values[r * cols + c] / (rows * cols);
    }
  }
  for (let i = 0; i < values.length; i++) values[i] -= mean;
  return { cols, rows, values, at };
}

export interface Shift {
  /** Spostamento in frazioni della larghezza. */
  dx: number;
  dy: number;
  /** Quanto resta diverso dopo aver allineato (0 = identico, 1 = altra scena). */
  change: number;
}

/** Spostamento globale fra due miniature: cerca l'allineamento con meno differenze. */
export function measureShift(a: MotionFrame, b: MotionFrame): Shift {
  if (a.cols !== b.cols || a.rows !== b.rows) return { dx: 0, dy: 0, change: 1 };
  const { cols, rows } = a;
  const reach = 7;
  const cost = (sx: number, sy: number) => {
    let sum = 0;
    let count = 0;
    for (let r = Math.max(0, -sy); r < Math.min(rows, rows - sy); r++) {
      for (let c = Math.max(0, -sx); c < Math.min(cols, cols - sx); c++) {
        sum += Math.abs(a.values[r * cols + c] - b.values[(r + sy) * cols + c + sx]);
        count++;
      }
    }
    return sum / count;
  };
  let best = { sx: 0, sy: 0, value: cost(0, 0) };
  for (let sy = -reach; sy <= reach; sy++) {
    for (let sx = -reach; sx <= reach; sx++) {
      const value = cost(sx, sy) * (1 + 0.004 * (Math.abs(sx) + Math.abs(sy)));
      if (value < best.value) best = { sx, sy, value };
    }
  }
  // Affina sotto la cella con una parabola su ciascun asse.
  const refine = (before: number, at: number, after: number) => {
    const bend = before - 2 * at + after;
    return bend > 1e-6 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * bend))) : 0;
  };
  const centre = cost(best.sx, best.sy);
  const fx = refine(cost(best.sx - 1, best.sy), centre, cost(best.sx + 1, best.sy));
  const fy = refine(cost(best.sx, best.sy - 1), centre, cost(best.sx, best.sy + 1));
  let energy = 0;
  for (const v of a.values) energy += Math.abs(v) / a.values.length;
  return { dx: (best.sx + fx) / cols, dy: (best.sy + fy) / cols, change: Math.min(1, centre / Math.max(4, energy)) };
}

/** Fermo o in movimento, con isteresi: soglie diverse per partire e per fermarsi. */
export class MotionGate {
  private last: MotionFrame | null = null;
  private moving = true;
  private calm = 0;

  reset(): void {
    this.last = null;
    this.moving = true;
    this.calm = 0;
  }

  /** `spin`: velocita' di rotazione dal giroscopio in gradi al secondo, se disponibile. */
  update(frame: MotionFrame, spin: number | null): { moving: boolean; settled: boolean } {
    const previous = this.last;
    this.last = frame;
    if (!previous) return { moving: this.moving, settled: false };
    const seconds = Math.max(0.05, (frame.at - previous.at) / 1000);
    const shift = measureShift(previous, frame);
    const speed = Math.hypot(shift.dx, shift.dy) / seconds;
    const wasMoving = this.moving;
    const fast = speed > 0.075 || shift.change > 0.62 || (spin !== null && spin > 9);
    const slow = speed < 0.045 && shift.change < 0.5 && (spin === null || spin < 5);
    if (fast) {
      this.moving = true;
      this.calm = 0;
    } else if (slow) {
      this.calm++;
      if (this.calm >= 1) this.moving = false;
    }
    return { moving: this.moving, settled: wasMoving && !this.moving };
  }
}
