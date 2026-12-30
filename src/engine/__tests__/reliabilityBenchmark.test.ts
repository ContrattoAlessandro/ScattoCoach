import { describe, expect, it } from 'vitest';
import { analyzeFrame } from '../analyzeFrame';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function makeImage(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const p = (y * width + x) * 4;
      data[p] = Math.max(0, Math.min(255, Math.round(r)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[p + 3] = 255;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

/** Fast separable box blur (2 passes approximates Gaussian blur) for testing real optical defocus. */
function blurImageData(src: ImageData, radius: number): ImageData {
  const { width, height } = src;
  const pass = (input: Uint8ClampedArray): Uint8ClampedArray => {
    const tmp = new Uint8ClampedArray(input.length);
    const out = new Uint8ClampedArray(input.length);
    const win = radius * 2 + 1;

    // Horizontal pass
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = Math.max(0, Math.min(width - 1, x + k));
          const p = (y * width + sx) * 4;
          r += input[p];
          g += input[p + 1];
          b += input[p + 2];
        }
        const dp = (y * width + x) * 4;
        tmp[dp] = Math.round(r / win);
        tmp[dp + 1] = Math.round(g / win);
        tmp[dp + 2] = Math.round(b / win);
        tmp[dp + 3] = 255;
      }
    }

    // Vertical pass
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = Math.max(0, Math.min(height - 1, y + k));
          const p = (sy * width + x) * 4;
          r += tmp[p];
          g += tmp[p + 1];
          b += tmp[p + 2];
        }
        const dp = (y * width + x) * 4;
        out[dp] = Math.round(r / win);
        out[dp + 1] = Math.round(g / win);
        out[dp + 2] = Math.round(b / win);
        out[dp + 3] = 255;
      }
    }
    return out;
  };

  const blurred = pass(pass(src.data));
  return { width, height, data: blurred, colorSpace: 'srgb' } as ImageData;
}

/** Simple area-averaging downsample to simulate Canvas drawImage downscaling to 420px. */
function downsampleImageData(src: ImageData, dstW: number, dstH: number): ImageData {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * scaleY));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * scaleX));
      let r = 0;
      let g = 0;
      let b = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1 && sy < src.height; sy++) {
        for (let sx = sx0; sx < sx1 && sx < src.width; sx++) {
          const p = (sy * src.width + sx) * 4;
          r += src.data[p];
          g += src.data[p + 1];
          b += src.data[p + 2];
          cnt++;
        }
      }
      const dp = (y * dstW + x) * 4;
      out[dp] = Math.round(r / cnt);
      out[dp + 1] = Math.round(g / cnt);
      out[dp + 2] = Math.round(b / cnt);
      out[dp + 3] = 255;
    }
  }
  return { width: dstW, height: dstH, data: out, colorSpace: 'srgb' } as ImageData;
}

function breakdown(res: ReturnType<typeof analyzeFrame>): string {
  const m = res.metrics;
  return `overall=${res.overallScore} [comp=${m.composition.score}, exp=${m.exposure.score}, sharp=${m.sharpness.score}, col=${m.color.score}, hor=${m.horizon.score}(ver=${res.horizonVerified})] diag=${JSON.stringify(res.diagnostics)} tips=${res.tips.map((t) => `${t.id}(${t.priority})`).join(',')}`;
}

describe('Local CV reliability benchmark: realistic flawed vs great photos', () => {
  // ---------------------------------------------------------------------------
  // PART A: BAD / AMATEUR PHOTOS THAT PREVIOUSLY FOOLED THE LOCAL ENGINE
  // ---------------------------------------------------------------------------

  it('rejects a messy cluttered room/desk with normal auto-exposure (previously scored ~8.8)', () => {
    const w = 320;
    const h = 240;
    const rng = createRng(42);
    const data = new Uint8ClampedArray(w * h * 4);

    // Base neutral indoor midtone
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      data[p] = 128;
      data[p + 1] = 126;
      data[p + 2] = 122;
      data[p + 3] = 255;
    }

    // Scatter 85 overlapping cluttered multicolored items, wires & boxes across entire frame
    const palette: Array<[number, number, number]> = [
      [215, 55, 50],
      [45, 165, 65],
      [45, 90, 210],
      [225, 195, 45],
      [185, 55, 195],
      [45, 185, 195],
      [230, 120, 40],
      [55, 50, 48],
      [215, 212, 205],
    ];

    for (let n = 0; n < 85; n++) {
      const rx = Math.floor(rng() * (w - 10));
      const ry = Math.floor(rng() * (h - 10));
      const rw = 10 + Math.floor(rng() * 38);
      const rh = 8 + Math.floor(rng() * 34);
      const col = palette[n % palette.length];
      const diag = rng() > 0.5;
      for (let y = ry; y < Math.min(h, ry + rh); y++) {
        for (let x = rx; x < Math.min(w, rx + rw); x++) {
          const p = (y * w + x) * 4;
          const stripe = diag ? ((x + y) % 5 === 0 ? 0.6 : 1) : 1;
          data[p] = Math.round(col[0] * stripe);
          data[p + 1] = Math.round(col[1] * stripe);
          data[p + 2] = Math.round(col[2] * stripe);
        }
      }
    }

    const messyImg = { width: w, height: h, data, colorSpace: 'srgb' } as ImageData;
    const res = analyzeFrame(messyImg, { mode: 'auto' });

    expect(res.overallScore, breakdown(res)).toBeLessThanOrEqual(5.4);
    expect(res.isSweetSpot).toBe(false);
    expect(res.horizonVerified).toBe(false);
    expect(res.diagnostics?.clutterLevel).toBe('high');
    expect(res.tips.some((t) => t.id === 'comp-clutter' || t.id === 'color-clutter')).toBe(true);
  });

  it('penalizes dim high-ISO noisy indoor photo instead of giving 10/10 sharpness to grain', () => {
    const w = 280;
    const h = 210;
    const rng = createRng(1337);

    // Gaussian-like noise (sum of 3 uniforms) with sigma ~ 15 on a dim muddy indoor wall + soft table
    const noisyImg = makeImage(w, h, (x, y) => {
      const gNoise = (rng() + rng() + rng() - 1.5) * 28;
      const base = y < 140 ? 78 + (x / w) * 14 : 58;
      const obj = Math.hypot(x - 140, y - 125) < 28 ? 22 : 0;
      const v = base + obj + gNoise;
      return [v + 3, v, v - 4];
    });

    const res = analyzeFrame(noisyImg, { mode: 'auto' });

    expect(res.metrics.sharpness.score).toBeLessThanOrEqual(5.6);
    expect(res.metrics.exposure.score).toBeLessThanOrEqual(5.4);
    expect(res.overallScore).toBeLessThanOrEqual(4.8);
    expect(res.isSweetSpot).toBe(false);
    expect(res.diagnostics?.noiseLevel).toBe('high');
    expect(res.tips.some((t) => t.id === 'exp-lowlight-noise' || t.id === 'sharp-noise')).toBe(true);
  });

  it('catches missed autofocus (blurry foreground subject against sharp textured background)', () => {
    const w = 280;
    const h = 210;

    // Sharp vertical/checker brick background + smooth out-of-focus warm subject at (1/3, 1/2)
    const img = makeImage(w, h, (x, y) => {
      const d = Math.hypot(x - 95, y - 105);
      if (d < 38) {
        // Soft blurry subject with smooth Gaussian-like radial shading (no crisp edges)
        const falloff = Math.exp(-(d * d) / (2 * 22 * 22));
        return [185 + falloff * 28, 72 + falloff * 18, 62 + falloff * 15];
      }
      // Very crisp sharp patterned background
      const brick = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 158 : 88;
      return [brick, brick + 3, brick + 6];
    });

    const res = analyzeFrame(img, { mode: 'portrait' });

    expect(res.metrics.sharpness.score).toBeLessThanOrEqual(5.4);
    expect(res.overallScore).toBeLessThanOrEqual(5.7);
    expect(res.isSweetSpot).toBe(false);
    expect(res.tips.some((t) => t.id === 'sharp-missed-focus' || t.id === 'sharp-blur')).toBe(true);
  });

  it('catches moderate blur hidden by 420px downsampling via native high-res sharpness probe', () => {
    // Build a 960x720 scene with clear crisp subject at (2/3, 1/2), then blur it optically
    const hiW = 960;
    const hiH = 720;
    const crispHi = makeImage(hiW, hiH, (x, y) => {
      const dist = Math.hypot(x - 640, y - 360);
      if (dist < 130) {
        // Detailed subject stripes + fine grid
        const fine = (Math.floor(x / 6) + Math.floor(y / 6)) % 2 === 0 ? 225 : 45;
        return [fine, 85, 65];
      }
      // Clean gradient background
      const sky = Math.round(80 + (y / hiH) * 90);
      return [sky - 10, sky, sky + 18];
    });

    const blurredHi = blurImageData(crispHi, 6); // Strong defocus blur at native resolution
    const blurredDown420 = downsampleImageData(blurredHi, 420, 315);
    const crispDown420 = downsampleImageData(crispHi, 420, 315);

    const crispRes = analyzeFrame(crispDown420, { mode: 'auto', highResImageData: crispHi });
    const blurRes = analyzeFrame(blurredDown420, { mode: 'auto', highResImageData: blurredHi });

    expect(crispRes.metrics.sharpness.score).toBeGreaterThanOrEqual(7.4);
    expect(blurRes.metrics.sharpness.score).toBeLessThanOrEqual(5.2);
    expect(blurRes.overallScore).toBeLessThan(crispRes.overallScore - 1.5);
    expect(blurRes.isSweetSpot).toBe(false);
  });

  it('flags subject cut off at top/side margin and bright corner distractor', () => {
    const w = 280;
    const h = 210;

    const img = makeImage(w, h, (x, y) => {
      // Bright blown lamp sticking into top-left corner
      if (x < 32 && y < 32) return [252, 250, 245];
      // Salient subject awkwardly sliced in half at right edge
      const d = Math.hypot(x - (w - 8), y - 95);
      if (d < 36) {
        const tex = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 220 : 45;
        return [tex, 65, 55];
      }
      return [95, 102, 112];
    });

    const res = analyzeFrame(img, { mode: 'auto' });

    expect(res.metrics.composition.score).toBeLessThanOrEqual(5.2);
    expect(res.overallScore).toBeLessThanOrEqual(5.6);
    expect(res.tips.some((t) => t.id === 'comp-edges')).toBe(true);
  });

  it('flags flat hazy veiled lighting (dirty lens / washed-out blacks) and dull colors', () => {
    const w = 240;
    const h = 180;

    // Washed-out gray blacks (floor at 85) and dull ceiling at 150
    const hazyImg = makeImage(w, h, (x, y) => {
      const dist = Math.hypot(x - 80, y - 90);
      if (dist < 30) {
        const detail = (x + y) % 4 === 0 ? 148 : 112;
        return [detail + 4, detail, detail - 3];
      }
      const bg = Math.round(92 + (y / h) * 38);
      return [bg + 2, bg, bg - 2];
    });

    const res = analyzeFrame(hazyImg, { mode: 'auto' });

    expect(res.metrics.exposure.score).toBeLessThanOrEqual(5.5);
    expect(res.metrics.color.score).toBeLessThanOrEqual(5.8);
    expect(res.overallScore, breakdown(res)).toBeLessThanOrEqual(5.4);
    expect(res.tips.some((t) => t.id === 'exp-flat')).toBe(true);
  });

  it('flags local blown window hotspot + backlit dark subject', () => {
    const w = 240;
    const h = 180;

    const img = makeImage(w, h, (x, y) => {
      // Bright blown window occupying ~8% on upper right
      if (x >= 165 && x <= 232 && y >= 10 && y <= 65) {
        return [254, 254, 253];
      }
      // Dark silhouetted subject near center-left
      if (Math.hypot(x - 90, y - 105) < 34) {
        const tex = (x + y) % 3 === 0 ? 52 : 34;
        return [tex, tex + 2, tex + 4];
      }
      // Bright-ish indoor wall behind subject
      return [165, 168, 172];
    });

    const res = analyzeFrame(img, { mode: 'portrait' });

    expect(res.metrics.exposure.score).toBeLessThanOrEqual(5.2);
    expect(res.overallScore).toBeLessThanOrEqual(5.6);
    expect(res.tips.some((t) => t.id === 'exp-backlight' || t.id === 'exp-bright')).toBe(true);
  });

  it('detects mixed artificial indoor lighting (warm tungsten left + greenish-cool neon right)', () => {
    const w = 240;
    const h = 180;

    const mixedImg = makeImage(w, h, (x, y) => {
      const grad = Math.round(135 + Math.sin(y / 25) * 18);
      if (x < w * 0.48) {
        // Warm yellow tungsten lamp cast
        return [Math.min(255, grad + 36), Math.min(255, grad + 18), Math.max(0, grad - 32)];
      }
      // Sickly greenish-blue fluorescent neon cast
      return [Math.max(0, grad - 26), Math.min(255, grad + 22), Math.min(255, grad + 16)];
    });

    const res = analyzeFrame(mixedImg, { mode: 'auto' });

    expect(res.metrics.color.score).toBeLessThanOrEqual(5.8);
    expect(res.tips.some((t) => t.id === 'color-mixed-light')).toBe(true);
  });

  it('detects converging architectural verticals (perspective keystoning) instead of cancelling to 0 deg', () => {
    const w = 260;
    const h = 200;
    const rad = (7.5 * Math.PI) / 180;

    // Left facade edges lean right (+7.5°), right facade edges lean left (-7.5°)
    const keystoneImg = makeImage(w, h, (x, y) => {
      const dy = y - h / 2;
      const leftEdge1 = 55 - dy * Math.tan(rad);
      const leftEdge2 = 88 - dy * Math.tan(rad);
      const rightEdge1 = 172 + dy * Math.tan(rad);
      const rightEdge2 = 205 + dy * Math.tan(rad);

      const onLine =
        Math.abs(x - leftEdge1) < 2.2 ||
        Math.abs(x - leftEdge2) < 2.2 ||
        Math.abs(x - rightEdge1) < 2.2 ||
        Math.abs(x - rightEdge2) < 2.2;

      if (onLine) return [28, 32, 38];
      return x > leftEdge1 && x < rightEdge2 ? [192, 195, 200] : [115, 145, 185];
    });

    const res = analyzeFrame(keystoneImg, { mode: 'architecture' });

    expect(res.horizonVerified).toBe(true);
    expect(res.diagnostics?.perspectiveSkewDegrees ?? 0).toBeGreaterThanOrEqual(4.5);
    expect(res.metrics.horizon.score).toBeLessThanOrEqual(6.4);
    expect(res.tips.some((t) => t.id === 'horizon-perspective')).toBe(true);
  });

  it('flags empty boring wall and does not award free 9.8 horizon when unverified', () => {
    const blankWall = makeImage(240, 180, (x, y) => {
      const v = Math.round(132 + (x / 240) * 6 + (y / 180) * 4);
      return [v, v, v - 2];
    });

    const res = analyzeFrame(blankWall, { mode: 'auto' });

    expect(res.horizonVerified).toBe(false);
    expect(res.metrics.horizon.score).toBe(6.5);
    expect(res.metrics.composition.score).toBeLessThanOrEqual(4.0);
    expect(res.overallScore).toBeLessThanOrEqual(4.5);
    expect(res.tips.some((t) => t.id === 'comp-empty')).toBe(true);
  });

  it('flags harsh bimodal direct lighting (crushed shadows + blown highlights + scarce midtones)', () => {
    const w = 240;
    const h = 180;

    // Harsh direct midday sun / flash: deep crushed blacks + blown white patches + scarce midtones
    const harshImg = makeImage(w, h, (x, y) => {
      if (x < 95 && y < 120) return [6, 7, 8]; // Crushed deep shadow (~26%)
      if (x > 165 && y < 110) return [252, 251, 248]; // Blown harsh highlight (~19%)
      if (Math.hypot(x - 125, y - 95) < 28) return x < 125 ? [12, 12, 14] : [248, 246, 240];
      return y > 130 ? [28, 30, 32] : [228, 226, 222];
    });

    const res = analyzeFrame(harshImg, { mode: 'auto' });

    expect(res.metrics.exposure.score, breakdown(res)).toBeLessThanOrEqual(5.2);
    expect(res.overallScore, breakdown(res)).toBeLessThanOrEqual(5.8);
    expect(res.tips.some((t) => t.id === 'exp-harsh' || t.id === 'exp-bright' || t.id === 'exp-dark')).toBe(true);
  });

  it('flags excessive headroom in portrait mode (subject pushed into lower half with huge empty wall above)', () => {
    const w = 240;
    const h = 320;

    const badHeadroom = makeImage(w, h, (x, y) => {
      // Head/subject sitting low at y = 175..275 (top 54% of frame is empty wall!)
      const d = Math.hypot((x - 120) / 34, (y - 215) / 42);
      if (d <= 1) {
        const tex = (x + y) % 2 === 0 ? 12 : 0;
        return [215 - tex, 165 - tex, 140 - tex];
      }
      if (y > 250 && Math.abs(x - 120) < 50) return [42, 52, 68];
      return [145, 148, 152];
    });

    const res = analyzeFrame(badHeadroom, { mode: 'portrait', gyroTiltDegrees: 0.2 });

    expect(res.tips.some((t) => t.id === 'comp-headroom'), breakdown(res)).toBe(true);
    expect(res.metrics.composition.score, breakdown(res)).toBeLessThanOrEqual(7.0);
  });

  // ---------------------------------------------------------------------------
  // PART B: GENUINELY GOOD PHOTOS (MUST SCORE WELL WITH ZERO FALSE ALARMS)
  // ---------------------------------------------------------------------------

  it('rewards a clean golden-hour landscape without false warm-cast or clutter penalties', () => {
    const w = 320;
    const h = 240;
    const horizonY = Math.round(h * 0.67);

    const landscape = makeImage(w, h, (x, y) => {
      // Crisp lighthouse subject on right third (x ~ 2/3, y ~ 0.45..0.67)
      const lx = Math.round(w * 0.67);
      if (y >= horizonY - 82 && y <= horizonY && Math.abs(x - lx) <= 13) {
        const stripe = Math.floor((horizonY - y) / 14) % 2 === 0;
        const fineEdge = Math.abs(x - lx) >= 11 ? 30 : 0;
        return stripe ? [242 - fineEdge, 240 - fineEdge, 236 - fineEdge] : [205 - fineEdge, 44, 42];
      }
      // Rocky dark base beneath lighthouse
      if (y >= horizonY - 12 && y <= horizonY + 4 && Math.abs(x - lx) <= 34) {
        return [34, 42, 52];
      }
      // Smooth golden-hour sky above horizon
      if (y < horizonY) {
        const t = y / horizonY;
        const r = Math.round(45 + t * 195);
        const g = Math.round(85 + t * 110);
        const b = Math.round(165 - t * 65);
        return [r, g, b];
      }
      // Clean deep teal sea below horizon
      const tSea = (y - horizonY) / (h - horizonY);
      const r = Math.round(24 - tSea * 8);
      const g = Math.round(108 - tSea * 52);
      const b = Math.round(118 - tSea * 50);
      return [r, g, b];
    });

    const res = analyzeFrame(landscape, { mode: 'landscape', gyroTiltDegrees: 0.3 });

    expect(res.overallScore, breakdown(res)).toBeGreaterThanOrEqual(7.5);
    expect(res.horizonVerified).toBe(true);
    expect(res.diagnostics?.clutterLevel).toBe('low');
    expect(res.tips.some((t) => t.id === 'color-warm-cast' || t.id === 'color-mixed-light')).toBe(false);
    expect(res.tips.some((t) => t.id === 'comp-clutter')).toBe(false);
  });

  it('rewards a clean portrait with bokeh and natural shoulders touching bottom edge', () => {
    const w = 270;
    const h = 360;

    const portrait = makeImage(w, h, (x, y) => {
      // Crisp head/face centered near upper third (x=135, y=125)
      const headDist = Math.hypot((x - 135) / 38, (y - 128) / 48);
      if (headDist <= 1) {
        // Crisp eyes / eyebrows / skin texture
        const leftEye = Math.hypot(x - 120, y - 122) < 5;
        const rightEye = Math.hypot(x - 150, y - 122) < 5;
        const hair = y < 102;
        if (leftEye || rightEye) return [32, 26, 24];
        if (hair) {
          const strand = (x + y) % 2 === 0 ? 48 : 30;
          return [strand + 14, strand + 4, strand];
        }
        const tex = (x + y) % 3 === 0 ? 6 : 0;
        return [218 - tex, 168 - tex, 142 - tex];
      }

      // Shoulders / dark jacket naturally extending to bottom border
      if (y > 172 && Math.abs(x - 135) < 54 + (y - 172) * 0.25) {
        const weave = (x + y) % 2 === 0 ? 10 : 0;
        return [38 + weave, 56 + weave, 78 + weave];
      }

      // Smooth soft bokeh background (pleasant warm-cool gradient, zero harsh edges)
      const bgL = Math.round(92 + (y / h) * 42);
      return [bgL - 6, bgL + 8, bgL + 2];
    });

    const res = analyzeFrame(portrait, { mode: 'portrait', gyroTiltDegrees: 0.4 });

    expect(res.overallScore, breakdown(res)).toBeGreaterThanOrEqual(7.4);
    expect(res.diagnostics?.subjectDetected).toBe(true);
    expect(res.tips.some((t) => t.id === 'comp-edges')).toBe(false);
    expect(res.tips.some((t) => t.id === 'sharp-missed-focus')).toBe(false);
  });

  it('rewards clean symmetrical architecture without false clutter warnings', () => {
    const w = 280;
    const h = 210;

    const arch = makeImage(w, h, (x, y) => {
      // Straight vertical symmetrical columns + horizontal cornice + clean sky above
      if (y < 42) return [85, 138, 198];
      if (y >= 42 && y <= 50) return [225, 222, 214]; // Crisp horizontal cornice

      // Symmetrical dark doorways / windows centered around x = 140
      const mirrorDist = Math.abs(x - w / 2);
      const isCenterArch = mirrorDist < 24 && y > 72 && y < 185;
      const isSideWindow = mirrorDist > 54 && mirrorDist < 78 && y > 78 && y < 165;
      if (isCenterArch || isSideWindow) {
        const mullion = Math.abs(y - 125) < 2 || Math.abs(mirrorDist - 66) < 2;
        return mullion ? [200, 196, 188] : [36, 44, 58];
      }

      // Clean warm stone facade
      const stone = Math.round(188 + Math.sin(y / 14) * 6);
      return [stone + 8, stone + 2, stone - 8];
    });

    const res = analyzeFrame(arch, { mode: 'architecture' });

    expect(res.overallScore, breakdown(res)).toBeGreaterThanOrEqual(7.4);
    expect(res.horizonVerified).toBe(true);
    expect(res.diagnostics?.perspectiveSkewDegrees ?? 0).toBeLessThan(3);
    expect(res.tips.some((t) => t.id === 'comp-clutter' || t.id === 'horizon-perspective')).toBe(false);
  });

  it('rewards a vibrant crisp food dish isolated on a clean neutral table', () => {
    const w = 280;
    const h = 210;

    const food = makeImage(w, h, (x, y) => {
      const dist = Math.hypot(x - 105, y - 102);
      // Clean white plate rim
      if (dist <= 56 && dist > 44) {
        return [232, 230, 224];
      }
      // Crisp colorful food inside plate (pasta + tomato + basil)
      if (dist <= 44) {
        const tex = (Math.floor(x / 3) + Math.floor(y / 3)) % 3;
        if (tex === 0) return [215, 58, 42]; // tomato red
        if (tex === 1) return [236, 188, 72]; // golden pasta
        return [62, 148, 58]; // fresh basil
      }
      // Calm clean dark slate table
      const table = Math.round(58 + (x / w) * 18);
      return [table, table + 2, table + 4];
    });

    const res = analyzeFrame(food, { mode: 'food' });

    expect(res.overallScore, breakdown(res)).toBeGreaterThanOrEqual(7.4);
    expect(res.diagnostics?.subjectDetected).toBe(true);
    expect(res.diagnostics?.clutterLevel).toBe('low');
  });

  // ---------------------------------------------------------------------------
  // PART C: LIVE VIEWFINDER LATENCY BUDGET
  // ---------------------------------------------------------------------------

  it('runs real-time 240x180 viewfinder analysis smoothly within live latency budget', () => {
    const liveFrame = makeImage(240, 180, (x, y) => {
      if (Math.hypot(x - 80, y - 70) < 28) {
        const t = (x + y) % 2 === 0 ? 220 : 50;
        return [t, 80, 60];
      }
      return [90 + Math.round((y / 180) * 60), 110, 130];
    });

    // Warm up JIT
    analyzeFrame(liveFrame, { mode: 'auto', gyroTiltDegrees: 0.5 });

    const runs = 10;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) {
      analyzeFrame(liveFrame, { mode: 'auto', gyroTiltDegrees: 0.5 });
    }
    const avgMs = (performance.now() - t0) / runs;

    expect(avgMs).toBeLessThan(35);
  });
});
