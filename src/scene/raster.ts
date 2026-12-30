import type { Pixels } from '../ai/pixels';

/** Valori medi per cella in spazio CIE Lab, sulla stessa griglia del soggetto. */
export interface LabGrid {
  rows: number;
  cols: number;
  L: Float32Array;
  a: Float32Array;
  b: Float32Array;
}

const LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const u = i / 255;
  LINEAR[i] = u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4;
}

const curve = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export function toLab(r: number, g: number, b: number): [number, number, number] {
  return linearToLab(LINEAR[r], LINEAR[g], LINEAR[b]);
}

function linearToLab(r: number, g: number, b: number): [number, number, number] {
  const x = curve(0.43395 * r + 0.37621 * g + 0.18984 * b);
  const y = curve(0.212673 * r + 0.715152 * g + 0.072175 * b);
  const z = curve(0.017757 * r + 0.109468 * g + 0.872775 * b);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export function labGrid(image: Pixels, rows: number, cols: number): LabGrid {
  const grid = { rows, cols, L: new Float32Array(rows * cols), a: new Float32Array(rows * cols), b: new Float32Array(rows * cols) };
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * image.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * image.height) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * image.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * image.width) / cols));
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0, p = (y * image.width + x0) * 4; x < x1; x++, p += 4) {
          red += LINEAR[image.data[p]];
          green += LINEAR[image.data[p + 1]];
          blue += LINEAR[image.data[p + 2]];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const [L, a, b] = linearToLab(red / n, green / n, blue / n);
      const i = r * cols + c;
      grid.L[i] = L;
      grid.a[i] = a;
      grid.b[i] = b;
    }
  }
  return grid;
}

export function grayscale(image: Pixels): Float32Array {
  const gray = new Float32Array(image.width * image.height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2];
  }
  return gray;
}
