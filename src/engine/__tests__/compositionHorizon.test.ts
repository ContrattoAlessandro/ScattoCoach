import { describe, expect, it } from 'vitest';
import { analyzeFrame } from '../analyzeFrame';
import { analyzeComposition } from '../composition';
import { analyzeHorizon } from '../horizon';
import { prepareFrameBuffers } from '../imageUtils';

function makeImageData(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

describe('analyzeComposition & analyzeHorizon', () => {
  it('scores a subject placed at a rule-of-thirds power point higher than one pushed to the edge', () => {
    const w = 180;
    const h = 120;

    // Subject centered at (1/3, 1/3) = (60, 40)
    const thirdsImg = makeImageData(w, h, (x, y) => {
      const dist = Math.hypot(x - 60, y - 40);
      if (dist < 18) {
        const tex = (x + y) % 2 === 0 ? 235 : 40;
        return [tex, 60, 50];
      }
      return [110, 125, 138];
    });

    // Same subject cut off at the far right margin (x = 175)
    const edgeImg = makeImageData(w, h, (x, y) => {
      const dist = Math.hypot(x - 174, y - 60);
      if (dist < 18) {
        const tex = (x + y) % 2 === 0 ? 235 : 40;
        return [tex, 60, 50];
      }
      return [110, 125, 138];
    });

    const thirdsRes = analyzeComposition(prepareFrameBuffers(thirdsImg), 'auto');
    const edgeRes = analyzeComposition(prepareFrameBuffers(edgeImg), 'auto');

    expect(thirdsRes.metric.score).toBeGreaterThan(edgeRes.metric.score);
    expect(edgeRes.tips.some((t) => t.id === 'comp-edges')).toBe(true);
  });

  it('detects tilted horizon visually when gyroscope is unavailable', () => {
    const w = 200;
    const h = 150;
    const rad = (10 * Math.PI) / 180; // 10 degree slope

    const tiltedImg = makeImageData(w, h, (x, y) => {
      const lineY = h / 2 + (x - w / 2) * Math.tan(rad);
      return y < lineY ? [190, 210, 235] : [35, 50, 45];
    });

    const res = analyzeHorizon(prepareFrameBuffers(tiltedImg), 'landscape', null);

    expect(res.source).toBe('visual');
    expect(Math.abs(res.tiltDegrees)).toBeGreaterThanOrEqual(7);
    expect(res.metric.score).toBeLessThan(6.5);
    expect(res.tips.some((t) => t.id === 'horizon-tilt')).toBe(true);
  });

  it('uses gyroscope tilt directly when provided and penalizes tilted landscape shots', () => {
    const flatImg = makeImageData(120, 90, () => [128, 128, 128]);
    const tilted = analyzeHorizon(prepareFrameBuffers(flatImg), 'landscape', 9.2);
    const straight = analyzeHorizon(prepareFrameBuffers(flatImg), 'landscape', 0.6);

    expect(tilted.source).toBe('gyro');
    expect(straight.verified).toBe(true);
    expect(straight.metric.score).toBeGreaterThanOrEqual(8.4);
    expect(tilted.metric.score).toBeLessThan(6);
  });

  it('runs full analyzeFrame pipeline and produces valid score, metrics, and verdict', () => {
    const img = makeImageData(180, 120, (x, y) => {
      // Straight sky/sea horizon at 2/3 height + sharp colorful subject near (120, 60)
      if (Math.hypot(x - 120, y - 56) < 20) {
        const stripe = Math.floor(y / 3) % 2 === 0 ? 235 : 40;
        return [stripe, 70, 55];
      }
      if (y < 80) {
        const sky = Math.round(135 + (y / 80) * 65);
        return [sky - 25, sky, Math.min(255, sky + 25)];
      }
      return [40, 105, 115];
    });

    const result = analyzeFrame(img, { mode: 'landscape', gyroTiltDegrees: 0.4 });
    expect(result.overallScore).toBeGreaterThanOrEqual(7.0);
    expect(result.verdict.length).toBeGreaterThan(3);
    expect(Object.keys(result.metrics)).toEqual([
      'composition',
      'exposure',
      'sharpness',
      'color',
      'horizon',
    ]);
  });
});
