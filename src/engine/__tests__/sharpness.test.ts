import { describe, expect, it } from 'vitest';
import { computeMotionStability, prepareFrameBuffers } from '../imageUtils';
import { analyzeSharpness } from '../sharpness';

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

describe('analyzeSharpness', () => {
  it('flags blurry / smooth frames with low sharpness score', () => {
    const img = makeImageData(180, 135, (x) => {
      const v = Math.round(120 + Math.sin(x / 30) * 6);
      return [v, v, v];
    });
    const result = analyzeSharpness(prepareFrameBuffers(img), 'auto', 1);

    expect(result.metric.score).toBeLessThan(4.5);
    expect(result.tips.some((t) => t.id === 'sharp-blur')).toBe(true);
  });

  it('rewards crisp fine textures even when background is smooth (portrait bokeh)', () => {
    const img = makeImageData(180, 135, (x, y) => {
      // Sharp detailed subject in center 3x3 tile, smooth bokeh outside
      if (x >= 60 && x < 120 && y >= 45 && y < 90) {
        const checker = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 210 : 60;
        return [checker, checker, checker];
      }
      return [125, 130, 128];
    });
    const result = analyzeSharpness(prepareFrameBuffers(img), 'portrait', 1);

    expect(result.metric.score).toBeGreaterThanOrEqual(7.8);
    expect(result.metric.status).toBe('good');
  });

  it('warns about camera shake when stability score is low', () => {
    const img = makeImageData(180, 135, (x, y) => {
      const v = (x + y) % 4 === 0 ? 190 : 80;
      return [v, v, v];
    });
    const result = analyzeSharpness(prepareFrameBuffers(img), 'auto', 0.35);

    expect(result.tips.some((t) => t.id === 'sharp-shake')).toBe(true);
  });

  it('computes high stability for identical frames and low stability for shifted frames', () => {
    const a = prepareFrameBuffers(makeImageData(120, 90, (x) => [x * 2, x * 2, x * 2]));
    const b = prepareFrameBuffers(
      makeImageData(120, 90, (x) => [(255 - x * 2) & 255, (255 - x * 2) & 255, (255 - x * 2) & 255]),
    );

    expect(computeMotionStability(a.gray, a.gray)).toBe(1);
    expect(computeMotionStability(a.gray, b.gray)).toBeLessThan(0.5);
  });
});
