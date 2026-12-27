import { describe, expect, it } from 'vitest';
import { analyzeExposure } from '../exposure';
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

describe('analyzeExposure', () => {
  it('detects severely underexposed dark frames and suggests adding light', () => {
    const img = makeImageData(120, 90, () => [10, 12, 14]);
    const result = analyzeExposure(prepareFrameBuffers(img), 'auto');

    expect(result.metric.score).toBeLessThan(4.5);
    expect(result.metric.status).toBe('bad');
    expect(result.tips.some((t) => t.id === 'exp-dark')).toBe(true);
  });

  it('detects blown-out overexposed frames', () => {
    const img = makeImageData(120, 90, () => [250, 250, 248]);
    const result = analyzeExposure(prepareFrameBuffers(img), 'auto');

    expect(result.metric.score).toBeLessThan(4.5);
    expect(result.tips.some((t) => t.id === 'exp-bright')).toBe(true);
  });

  it('detects backlit subject (dark center against very bright background)', () => {
    const img = makeImageData(120, 90, (x, y) => {
      const inCenter = x >= 35 && x <= 85 && y >= 22 && y <= 68;
      return inCenter ? [42, 42, 44] : [225, 225, 228];
    });
    const result = analyzeExposure(prepareFrameBuffers(img), 'portrait');

    expect(result.isBacklit).toBe(true);
    expect(result.tips.some((t) => t.id === 'exp-backlight')).toBe(true);
  });

  it('rewards well-balanced exposure with healthy tonal range and 32-bin histogram', () => {
    const img = makeImageData(120, 90, (x, y) => {
      // Smooth gradient spanning shadows (40) through highlights (215)
      const val = Math.round(40 + ((x / 119) * 0.7 + (y / 89) * 0.3) * 175);
      return [val, val, val];
    });
    const result = analyzeExposure(prepareFrameBuffers(img), 'auto');

    expect(result.histogram).toHaveLength(32);
    expect(result.metric.score).toBeGreaterThanOrEqual(8.0);
    expect(result.metric.status).toBe('good');
    expect(result.tips).toHaveLength(0);
    expect(result.strength).toBeTruthy();
  });
});
