import { describe, expect, it } from 'vitest';
import { createPixels, type Pixels } from '../../ai/pixels';
import { frameFor, inscribedScale } from '../geometry';
import { buildMaps, renderEdit } from '../render';
import { isNeutral, NEUTRAL, withAmounts, type EditRecipe } from '../types';

function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Pixels {
  const image = createPixels(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) image.data.set([...paint(x, y), 255], (y * width + x) * 4);
  }
  return image;
}

const recipe = (change: Partial<EditRecipe>): EditRecipe => ({ ...NEUTRAL, ...change });
const depth = { width: 8, height: 8, data: new Float32Array(64).fill(0.5) };
const mapsOf = (image: Pixels) => buildMaps({ image, depth, subjectNear: null, focus: { x: 0.5, y: 0.5 }, light: null });
const at = (image: Pixels, x: number, y: number) => Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));

const gradient = picture(160, 120, (x, y) => [40 + x, 60 + y, 90 + ((x + y) % 40)]);

describe('resa delle correzioni', () => {
  it('senza modifiche restituisce la stessa foto', () => {
    const result = renderEdit(gradient, mapsOf(gradient), NEUTRAL);
    expect([result.width, result.height]).toEqual([160, 120]);
    let worst = 0;
    for (let i = 0; i < result.data.length; i++) worst = Math.max(worst, Math.abs(result.data[i] - gradient.data[i]));
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('non tocca mai l’originale', () => {
    const copy = gradient.data.slice();
    renderEdit(gradient, mapsOf(gradient), recipe({ rotate: 3, light: { exposure: 0.5, contrast: 0.4, shadows: 0.3, highlights: 0.3 } }));
    renderEdit(gradient, mapsOf(gradient), recipe({ light: { exposure: 0.5, contrast: 0, shadows: 0, highlights: 0 } }), 40);
    expect(gradient.data).toEqual(copy);
  });

  it('il ritaglio tiene la zona giusta', () => {
    const quarters = picture(200, 200, (x, y) => [x < 100 ? 200 : 40, y < 100 ? 200 : 40, 100]);
    const result = renderEdit(quarters, mapsOf(quarters), recipe({ crop: { x: 0.5, y: 0, width: 0.5, height: 0.5 } }));
    expect([result.width, result.height]).toEqual([100, 100]);
    const [r, g] = at(result, 50, 50);
    expect(r).toBeLessThan(60);
    expect(g).toBeGreaterThan(180);
  });

  it('raddrizzando non entrano mai angoli neri', () => {
    for (const degrees of [-9, -3.5, 0.7, 4, 12]) {
      const frame = frameFor(400, 300, degrees, null);
      for (const [u, v] of [[0, 0], [frame.width, 0], [0, frame.height], [frame.width, frame.height]]) {
        const x = frame.originX + frame.stepXx * u + frame.stepYx * v;
        const y = frame.originY + frame.stepXy * u + frame.stepYy * v;
        expect(x).toBeGreaterThanOrEqual(-0.01);
        expect(y).toBeGreaterThanOrEqual(-0.01);
        expect(x).toBeLessThanOrEqual(400.01);
        expect(y).toBeLessThanOrEqual(300.01);
      }
      expect(inscribedScale(400, 300, degrees)).toBeLessThan(1);
    }
    expect(inscribedScale(400, 300, 0)).toBe(1);
  });

  it('raddrizza dalla parte giusta', () => {
    // Orizzonte che scende verso destra di 5 gradi: va ruotato in senso antiorario (negativo).
    const slope = Math.tan((5 * Math.PI) / 180);
    const tilted = picture(300, 300, (x, y) => (y > 150 + (x - 150) * slope ? [40, 40, 40] : [210, 210, 210]));
    const edge = (image: Pixels, x: number) => {
      for (let y = 1; y < image.height; y++) if (at(image, x, y)[0] < 125) return y / image.height;
      return 1;
    };
    const fixed = renderEdit(tilted, mapsOf(tilted), recipe({ rotate: -5 }));
    expect(Math.abs(edge(fixed, 5) - edge(fixed, fixed.width - 6))).toBeLessThan(0.02);
    const worse = renderEdit(tilted, mapsOf(tilted), recipe({ rotate: 5 }));
    expect(Math.abs(edge(worse, 5) - edge(worse, worse.width - 6))).toBeGreaterThan(0.12);
  });

  it('recuperando le luci il sole resta bianco', () => {
    const sun = picture(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) < 40 ? [255, 255, 255] : [225, 215, 205]));
    const result = renderEdit(sun, mapsOf(sun), recipe({ light: { exposure: 0, contrast: 0, shadows: 0, highlights: 1 } }));
    expect(Math.min(...at(result, 100, 100))).toBeGreaterThan(248);
    expect(at(result, 8, 8)[0]).toBeLessThan(215);
  });

  it('i comandi vanno nella direzione che dicono', () => {
    const flat = picture(120, 120, () => [120, 120, 120]);
    const maps = mapsOf(flat);
    const mean = (r: EditRecipe) => at(renderEdit(flat, maps, r), 60, 60);
    expect(mean(recipe({ light: { ...NEUTRAL.light, exposure: 0.5 } }))[0]).toBeGreaterThan(130);
    const [warmR, , warmB] = mean(recipe({ color: { ...NEUTRAL.color, warmth: 1 } }));
    expect(warmR).toBeGreaterThan(warmB + 10);
    const [coldR, , coldB] = mean(recipe({ color: { ...NEUTRAL.color, warmth: -1 } }));
    expect(coldB).toBeGreaterThan(coldR + 10);
  });

  it('interruttori e intensita’ agiscono sulla voce giusta', () => {
    const full = recipe({ rotate: 2, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, light: { exposure: 0.4, contrast: 0.2, shadows: 0, highlights: 0 } });
    expect(isNeutral(withAmounts(full, {}))).toBe(true);
    const half = withAmounts(full, { light: 0.5 });
    expect(half.light.exposure).toBeCloseTo(0.2, 9);
    expect(half.crop).toBeNull();
    expect(half.rotate).toBe(0);
    expect(withAmounts(full, { straighten: 1, crop: 1 }).crop).toEqual(full.crop);
  });
});
