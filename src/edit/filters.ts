import type { Plane } from './geometry';

/** Media su finestra quadrata in tempo costante, con bordi rinormalizzati. */
export function boxBlur(source: Plane, radius: number): Plane {
  const { width, height, data } = source;
  const r = Math.max(1, Math.round(radius));
  const middle = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) {
      sum += data[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      middle[row + x] = sum / count;
      const enter = x + r + 1;
      const leave = x - r;
      if (enter < width) {
        sum += data[row + enter];
        count++;
      }
      if (leave >= 0) {
        sum -= data[row + leave];
        count--;
      }
    }
  }
  const out = new Float32Array(data.length);
  const sums = new Float64Array(width);
  let count = 0;
  for (let y = 0; y <= Math.min(r, height - 1); y++) {
    for (let x = 0; x < width; x++) sums[x] += middle[y * width + x];
    count++;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out[y * width + x] = sums[x] / count;
    const enter = y + r + 1;
    const leave = y - r;
    if (enter < height) {
      for (let x = 0; x < width; x++) sums[x] += middle[enter * width + x];
      count++;
    }
    if (leave >= 0) {
      for (let x = 0; x < width; x++) sums[x] -= middle[leave * width + x];
      count--;
    }
  }
  return { width, height, data: out };
}

/** Quasi gaussiana: due passate di media. */
export const softBlur = (source: Plane, radius: number) => boxBlur(boxBlur(source, radius * 0.6), radius * 0.6);

/**
 * Filtro guidato (He, Sun, Tang): liscia `source` ma ne riporta i bordi su quelli di `guide`.
 * Serve ad appoggiare la mappa di profondita' ai contorni veri della foto.
 */
export function guidedFilter(guide: Plane, source: Plane, radius: number, epsilon: number): Plane {
  const { width, height } = guide;
  const multiply = (a: Float32Array, b: Float32Array): Plane => ({ width, height, data: a.map((v, i) => v * b[i]) });
  const meanI = boxBlur(guide, radius).data;
  const meanP = boxBlur(source, radius).data;
  const meanIP = boxBlur(multiply(guide.data, source.data), radius).data;
  const meanII = boxBlur(multiply(guide.data, guide.data), radius).data;
  const a = new Float32Array(meanI.length);
  const b = new Float32Array(meanI.length);
  for (let i = 0; i < a.length; i++) {
    a[i] = (meanIP[i] - meanI[i] * meanP[i]) / (meanII[i] - meanI[i] * meanI[i] + epsilon);
    b[i] = meanP[i] - a[i] * meanI[i];
  }
  const smoothA = boxBlur({ width, height, data: a }, radius).data;
  const smoothB = boxBlur({ width, height, data: b }, radius).data;
  return { width, height, data: guide.data.map((v, i) => smoothA[i] * v + smoothB[i]) };
}
