export interface FrameBuffers {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  gray: Float32Array;
  gradX: Float32Array;
  gradY: Float32Array;
  gradMag: Float32Array;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function scoreToStatus(score: number): 'good' | 'warn' | 'bad' {
  if (score >= 7.2) return 'good';
  if (score >= 4.8) return 'warn';
  return 'bad';
}

/**
 * Extracts luminance and Sobel gradients in a single reusable pass
 * so all local metrics share intermediate buffers with minimal latency.
 */
export function prepareFrameBuffers(imageData: ImageData): FrameBuffers {
  const { width, height, data: rgba } = imageData;
  const pixelCount = width * height;
  const gray = new Float32Array(pixelCount);

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  const gradX = new Float32Array(pixelCount);
  const gradY = new Float32Array(pixelCount);
  const gradMag = new Float32Array(pixelCount);

  for (let y = 1; y < height - 1; y++) {
    const rowUp = (y - 1) * width;
    const row = y * width;
    const rowDown = (y + 1) * width;

    for (let x = 1; x < width - 1; x++) {
      const tl = gray[rowUp + x - 1];
      const tc = gray[rowUp + x];
      const tr = gray[rowUp + x + 1];
      const ml = gray[row + x - 1];
      const mr = gray[row + x + 1];
      const bl = gray[rowDown + x - 1];
      const bc = gray[rowDown + x];
      const br = gray[rowDown + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const idx = row + x;

      gradX[idx] = gx;
      gradY[idx] = gy;
      gradMag[idx] = Math.hypot(gx, gy);
    }
  }

  return { width, height, rgba, gray, gradX, gradY, gradMag };
}

/**
 * Estimates frame-to-frame camera stability (1 = steady, 0 = rapid motion).
 */
export function computeMotionStability(
  prevGray: Float32Array | null,
  currGray: Float32Array,
): number {
  if (!prevGray || prevGray.length !== currGray.length) {
    return 1;
  }

  const step = Math.max(1, Math.floor(currGray.length / 2400));
  let diffSum = 0;
  let count = 0;

  for (let i = 0; i < currGray.length; i += step) {
    diffSum += Math.abs(currGray[i] - prevGray[i]);
    count++;
  }

  const meanDiff = count > 0 ? diffSum / count : 0;
  // Mean luminance diff <= 2.5 is completely steady; >= 22 is strong motion
  return clamp(1 - (meanDiff - 2.5) / 19.5, 0, 1);
}
