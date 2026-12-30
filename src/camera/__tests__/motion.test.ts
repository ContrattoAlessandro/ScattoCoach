import { describe, expect, it } from 'vitest';
import { createPixels, type Pixels } from '../../ai/pixels';
import { measureShift, motionFrame, MotionGate } from '../motion';

/** Trama non ripetitiva, spostabile di qualche pixel e schiaribile. */
function scene(shiftX = 0, light = 0): Pixels {
  const image = createPixels(240, 320);
  for (let y = 0; y < 320; y++) {
    for (let x = 0; x < 240; x++) {
      const u = x + shiftX;
      const v = 120 + 50 * Math.sin(u / 17) + 40 * Math.sin((u + y * 1.7) / 29) + 25 * Math.cos(y / 11) + light;
      const p = (y * 240 + x) * 4;
      image.data[p] = image.data[p + 1] = image.data[p + 2] = v;
      image.data[p + 3] = 255;
    }
  }
  return image;
}

describe('movimento', () => {
  it('misura lo spostamento', () => {
    const shift = measureShift(motionFrame(scene(0), 0), motionFrame(scene(15), 100));
    expect(Math.abs(shift.dx)).toBeCloseTo(15 / 240, 2);
    expect(Math.abs(shift.dy)).toBeLessThan(0.01);
  });

  it('un cambio di esposizione non e’ movimento', () => {
    const shift = measureShift(motionFrame(scene(0), 0), motionFrame(scene(0, 25), 100));
    expect(Math.hypot(shift.dx, shift.dy)).toBeLessThan(0.005);
    expect(shift.change).toBeLessThan(0.05);
  });

  it('il tremolio della mano non conta, la ricomposizione si’', () => {
    const gate = new MotionGate();
    let at = 0;
    const step = (x: number, spin: number | null = null) => gate.update(motionFrame(scene(x), (at += 200)), spin);
    step(0);
    expect(step(0.6)).toEqual({ moving: false, settled: true });
    for (const x of [0, 1, 0.4, -0.6, 0.3]) expect(step(x).moving).toBe(false);
    for (const x of [12, 26, 40]) expect(step(x).moving).toBe(true);
    expect(step(40.5)).toEqual({ moving: false, settled: true });
  });

  it('il giroscopio segnala una rotazione veloce anche su un muro bianco', () => {
    const gate = new MotionGate();
    const blank = createPixels(240, 320);
    gate.update(motionFrame(blank, 0), 0);
    expect(gate.update(motionFrame(blank, 200), 0).moving).toBe(false);
    expect(gate.update(motionFrame(blank, 400), 20).moving).toBe(true);
  });
});
