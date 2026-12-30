export interface FrameBuffers {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  gray: Float32Array;
  labL: Float32Array; // Perceptual lightness [0..100]
  labA: Float32Array; // Green (-) to Red (+) [-100..100]
  labB: Float32Array; // Blue (-) to Yellow (+) [-100..100]
  gradX: Float32Array;
  gradY: Float32Array;
  gradMag: Float32Array;
  noiseSigma: number; // Estimated sensor/grain noise std-dev in luminance units (0..40+)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function scoreToStatus(score: number): 'good' | 'warn' | 'bad' {
  if (score >= 7.2) return 'good';
  if (score >= 5.0) return 'warn';
  return 'bad';
}

// Precomputed LUTs for ultra-fast sRGB -> CIE Lab conversion (zero pow/cbrt per pixel)
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const u = i / 255;
  SRGB_TO_LINEAR[i] = u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
}

const LAB_F_LUT_SIZE = 2048;
const LAB_F_LUT_MAX = 1.05;
const LAB_F_LUT_SCALE = (LAB_F_LUT_SIZE - 1) / LAB_F_LUT_MAX;
const LAB_F_LUT = new Float32Array(LAB_F_LUT_SIZE);
for (let i = 0; i < LAB_F_LUT_SIZE; i++) {
  const t = i / LAB_F_LUT_SCALE;
  LAB_F_LUT[i] = t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

function fastLabF(t: number): number {
  const idx = t <= 0 ? 0 : t >= LAB_F_LUT_MAX ? LAB_F_LUT_SIZE - 1 : (t * LAB_F_LUT_SCALE) | 0;
  return LAB_F_LUT[idx];
}

/**
 * Estimates Gaussian sensor/grain noise standard deviation using Immerkaer's
 * 3x3 zero-mean kernel [1,-2,1; -2,4,-2; 1,-2,1] with a robust 35th-percentile
 * estimator so real image edges and textures do not inflate the noise floor.
 */
export function estimateNoiseSigma(gray: Float32Array, width: number, height: number): number {
  if (width < 6 || height < 6) return 0;

  // 512 half-unit bins cover |N| in [0..255.5]
  const hist = new Uint32Array(512);
  let total = 0;
  const stepY = height > 300 ? 2 : 1;
  const stepX = width > 300 ? 2 : 1;

  for (let y = 1; y < height - 1; y += stepY) {
    const rowUp = (y - 1) * width;
    const row = y * width;
    const rowDown = (y + 1) * width;

    for (let x = 1; x < width - 1; x += stepX) {
      const n =
        gray[rowUp + x - 1] -
        2 * gray[rowUp + x] +
        gray[rowUp + x + 1] -
        2 * gray[row + x - 1] +
        4 * gray[row + x] -
        2 * gray[row + x + 1] +
        gray[rowDown + x - 1] -
        2 * gray[rowDown + x] +
        gray[rowDown + x + 1];

      const absN = Math.abs(n);
      const bin = absN >= 255.5 ? 511 : Math.round(absN * 2);
      hist[bin]++;
      total++;
    }
  }

  if (total === 0) return 0;

  // For Z ~ N(0, 36*sigma^2), the 35th percentile of |Z| is 0.45376 * 6 * sigma = 2.7226 * sigma.
  // Using p35 ignores sharp edges & localized textures while staying accurate on noisy frames.
  const target = total * 0.35;
  let acc = 0;
  let p35 = 0;
  for (let b = 0; b < 512; b++) {
    acc += hist[b];
    if (acc >= target) {
      p35 = b * 0.5;
      break;
    }
  }

  return p35 / 2.7226;
}

/**
 * Extracts luminance, perceptual CIE Lab channels, Sobel gradients, and sensor noise floor
 * in a single reusable pass so all local metrics share intermediate buffers with minimal latency.
 */
export function prepareFrameBuffers(imageData: ImageData): FrameBuffers {
  const { width, height, data: rgba } = imageData;
  const pixelCount = width * height;
  const gray = new Float32Array(pixelCount);
  const labL = new Float32Array(pixelCount);
  const labA = new Float32Array(pixelCount);
  const labB = new Float32Array(pixelCount);

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];

    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;

    const rl = SRGB_TO_LINEAR[r];
    const gl = SRGB_TO_LINEAR[g];
    const bl = SRGB_TO_LINEAR[b];

    // Normalized D65 XYZ
    const x = 0.43395 * rl + 0.37621 * gl + 0.18984 * bl;
    const y = 0.212673 * rl + 0.715152 * gl + 0.072175 * bl;
    const z = 0.017757 * rl + 0.109468 * gl + 0.872775 * bl;

    const fx = fastLabF(x);
    const fy = fastLabF(y);
    const fz = fastLabF(z);

    labL[i] = 116 * fy - 16;
    labA[i] = 500 * (fx - fy);
    labB[i] = 200 * (fy - fz);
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

  const noiseSigma = estimateNoiseSigma(gray, width, height);

  return {
    width,
    height,
    rgba,
    gray,
    labL,
    labA,
    labB,
    gradX,
    gradY,
    gradMag,
    noiseSigma,
  };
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
