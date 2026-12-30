import { describe, expect, it } from 'vitest';
import { visualTilt } from '../tilt';
import type { LineReading, Segment } from '../types';

const lines = (angles: number[], horizon: LineReading['horizon'] = null): LineReading => ({
  segments: angles.map((angle): Segment => ({ a: { x: 0.1, y: 0.5 }, b: { x: 0.4, y: 0.5 }, length: 0.22, angle })),
  vanishing: null, horizon, headPole: null, keystone: 0, symmetry: { axis: 0.5, strength: 0 },
});

describe('inclinazione della foto', () => {
  it('concorda fra orizzontali e verticali', () => {
    // Scena ruotata di 3 gradi in senso orario: le orizzontali scendono a destra, le verticali seguono.
    const { degrees, confidence } = visualTilt(lines([3, 3.1, 2.9, -87, -86.9], { y: 0.5, angle: 3, length: 0.7 }));
    expect(degrees).toBeCloseTo(3, 0);
    expect(confidence).toBeGreaterThan(0.6);
  });

  it('non si pronuncia senza linee', () => {
    expect(visualTilt(lines([]))).toEqual({ degrees: 0, confidence: 0 });
    expect(visualTilt(lines([30, 45, -50, 60])).confidence).toBe(0);
  });

  it('non scambia le linee cadenti di un palazzo per una foto storta', () => {
    expect(visualTilt(lines([85, 84, 86, -85, -84, -86])).confidence).toBeLessThan(0.35);
  });
});
