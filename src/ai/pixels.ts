/** Immagine RGBA a 8 bit senza dipendenze dal DOM: funziona nel worker, nei test e in Node. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function createPixels(width: number, height: number): Pixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Dimensioni con il lato lungo limitato a `maxSide`, mai ingrandite. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const ratio = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

interface AxisKernel {
  start: Int32Array;
  size: number;
  weights: Float32Array;
}

/** Filtro bicubico con antialias (stesso schema di Pillow), usato per ridurre senza seghettature. */
function bicubicKernel(input: number, output: number, from: number, span: number): AxisKernel {
  const scale = span / output;
  const filterScale = Math.max(1, scale);
  const support = 2 * filterScale;
  const size = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(output);
  const weights = new Float32Array(output * size);
  for (let i = 0; i < output; i++) {
    const center = from + (i + 0.5) * scale;
    const first = Math.max(0, Math.floor(center - support + 0.5));
    const last = Math.min(input, Math.floor(center + support + 0.5));
    start[i] = first;
    let total = 0;
    for (let x = first; x < last; x++) {
      const t = Math.abs((x + 0.5 - center) / filterScale);
      const w = t < 1 ? (1.5 * t - 2.5) * t * t + 1 : t < 2 ? ((-0.5 * t + 2.5) * t - 4) * t + 2 : 0;
      weights[i * size + x - first] = w;
      total += w;
    }
    if (total !== 0) for (let k = 0; k < size; k++) weights[i * size + k] /= total;
  }
  return { start, size, weights };
}

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Ridimensiona (facoltativamente solo una regione, in pixel anche frazionari) con antialias. */
export function resizePixels(source: Pixels, width: number, height: number, region?: Region): Pixels {
  const area = region ?? { x: 0, y: 0, width: source.width, height: source.height };
  if (!region && width === source.width && height === source.height) return source;
  const horizontal = bicubicKernel(source.width, width, area.x, area.width);
  const vertical = bicubicKernel(source.height, height, area.y, area.height);
  const firstRow = vertical.start[0];
  const lastRow = Math.min(source.height, vertical.start[height - 1] + vertical.size);
  const rows = lastRow - firstRow;
  const middle = new Float32Array(rows * width * 3);
  const { data } = source;
  for (let y = 0; y < rows; y++) {
    const sourceRow = (y + firstRow) * source.width;
    for (let x = 0; x < width; x++) {
      const begin = horizontal.start[x];
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0, p = (sourceRow + begin) * 4, w = x * horizontal.size; k < horizontal.size; k++, p += 4, w++) {
        const weight = horizontal.weights[w];
        if (weight === 0) continue;
        r += data[p] * weight;
        g += data[p + 1] * weight;
        b += data[p + 2] * weight;
      }
      const o = (y * width + x) * 3;
      middle[o] = r;
      middle[o + 1] = g;
      middle[o + 2] = b;
    }
  }
  const result = createPixels(width, height);
  const line = new Float32Array(width * 3);
  for (let y = 0; y < height; y++) {
    line.fill(0);
    const begin = vertical.start[y] - firstRow;
    for (let k = 0; k < vertical.size; k++) {
      const weight = vertical.weights[y * vertical.size + k];
      if (weight === 0) continue;
      const row = (begin + k) * width * 3;
      for (let i = 0; i < line.length; i++) line[i] += middle[row + i] * weight;
    }
    for (let x = 0, o = y * width * 4, i = 0; x < width; x++, o += 4, i += 3) {
      result.data[o] = line[i];
      result.data[o + 1] = line[i + 1];
      result.data[o + 2] = line[i + 2];
      result.data[o + 3] = 255;
    }
  }
  return result;
}

/** RGBA -> piani separati RGB normalizzati (valore/255 - media) / deviazione. */
export function toPlanes(
  image: Pixels,
  mean: readonly number[] = [0, 0, 0],
  std: readonly number[] = [1, 1, 1],
): Float32Array {
  const count = image.width * image.height;
  const planes = new Float32Array(count * 3);
  for (let c = 0; c < 3; c++) {
    const table = new Float32Array(256);
    for (let v = 0; v < 256; v++) table[v] = (v / 255 - mean[c]) / std[c];
    for (let i = 0, p = c, o = c * count; i < count; i++, p += 4, o++) planes[o] = table[image.data[p]];
  }
  return planes;
}
