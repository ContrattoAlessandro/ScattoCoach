import { describe, expect, it } from 'vitest';
import { createPixels, type Pixels } from '../pixels';
import { edgeWidth, findFlaws } from '../technical';

/** Riquadri a contrasto alto su un fondo, sfocati di `radius` pixel. */
function blocks(radius: number, size = 960): Pixels {
  const image = createPixels(size, size);
  const line = new Float32Array(size);
  for (let i = 0; i < size; i++) line[i] = Math.floor(i / 37) % 2 ? 1 : 0;
  const soft = line.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k++) if (i + k >= 0 && i + k < size) { sum += line[i + k]; count++; }
    return sum / count;
  });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = 60 + 130 * (soft[x] * (1 - soft[y]) + soft[y] * (1 - soft[x]));
      image.data.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  return image;
}

describe('difetti tecnici', () => {
  it('distingue una foto nitida da una mossa', () => {
    const sharp = edgeWidth(blocks(0), null)!;
    const soft = edgeWidth(blocks(6), null)!;
    expect(sharp).toBeLessThan(0.003);
    expect(soft).toBeGreaterThan(sharp * 3);
  });

  it('una foto pulita non perde punti', () => {
    expect(findFlaws({ image: blocks(0), subject: null, face: null })).toEqual([]);
  });

  it('una foto mossa li perde, con spiegazione', () => {
    const [flaw] = findFlaws({ image: blocks(7), subject: null, face: null });
    expect(flaw.id).toBe('blur');
    expect(flaw.detail.length).toBeGreaterThan(20);
    expect(flaw.penalty).toBeGreaterThan(0.3);
  });

  it('le penalita’ insieme non superano mai 1,5 punti', () => {
    const image = blocks(12);
    // Meta' foto bruciata.
    for (let i = 0; i < image.data.length * 0.5; i += 4) image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
    const flaws = findFlaws({ image, subject: { x: 0, y: 0.5, width: 1, height: 0.5 }, face: { x: 0.2, y: 0.1, width: 0.3, height: 0.3 } });
    expect(flaws.length).toBeGreaterThanOrEqual(2);
    expect(flaws.reduce((sum, f) => sum + f.penalty, 0)).toBeLessThanOrEqual(1.5 + 1e-9);
  });

  it('una zona senza contrasti non viene giudicata sfocata', () => {
    const flat = createPixels(600, 600);
    flat.data.fill(128);
    expect(edgeWidth(flat, null)).toBeNull();
    expect(findFlaws({ image: flat, subject: null, face: null })).toEqual([]);
  });
});
