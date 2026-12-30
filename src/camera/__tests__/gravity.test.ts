import { describe, expect, it } from 'vitest';
import { attitudeFrom, blendAttitude, facingPose, quarterOf, screenQuarter } from '../gravity';

const RAD = Math.PI / 180;

/** Angoli che il browser riporta per un telefono con rollio e beccheggio noti. */
function reported(roll: number, pitch: number): [number, number] {
  const up = {
    x: -Math.cos(pitch * RAD) * Math.sin(roll * RAD),
    y: Math.cos(pitch * RAD) * Math.cos(roll * RAD),
    z: Math.sin(pitch * RAD),
  };
  const beta = Math.asin(up.y) / RAD;
  // gamma va da -90 a 90: dietro la verticale il browser ribalta beta.
  const gamma = Math.atan2(-up.x, up.z) / RAD;
  if (gamma > 90) return [180 - beta, gamma - 180];
  if (gamma < -90) return [180 - beta, gamma + 180];
  return [beta, gamma];
}

describe('assetto del telefono', () => {
  it('legge mezzo grado come mezzo grado anche a telefono dritto', () => {
    const [beta, gamma] = reported(0.5, 1);
    expect(gamma).toBeCloseTo(26.6, 0); // il vecchio codice usava questo numero come inclinazione
    expect(attitudeFrom(beta, gamma).roll).toBeCloseTo(0.5, 3);
  });

  it.each([-40, -12, -2, 0, 3, 17, 44])('ritrova un rollio di %i gradi a ogni beccheggio', (roll) => {
    for (const pitch of [-50, -20, -0.5, 0.5, 10, 35, 60]) {
      const attitude = attitudeFrom(...reported(roll, pitch));
      expect(attitude.roll).toBeCloseTo(roll, 4);
      expect(attitude.pitch).toBeCloseTo(pitch, 4);
    }
  });

  it('riconosce il telefono in orizzontale e continua a misurare lo scarto', () => {
    const right = attitudeFrom(...reported(93, 5));
    expect(right.quarter).toBe(90);
    expect(right.roll).toBeCloseTo(3, 4);
    const left = attitudeFrom(...reported(-88, 5));
    expect(left.quarter).toBe(-90);
    expect(left.roll).toBeCloseTo(2, 4);
  });

  it('non salta da un orientamento all’altro vicino ai 45 gradi', () => {
    expect(quarterOf(50, 0)).toBe(0);
    expect(quarterOf(50, 90)).toBe(90);
    expect(quarterOf(60, 0)).toBe(90);
    expect(Math.abs(quarterOf(178, 90))).toBe(180);
  });

  it('a piombo sul tavolo non inventa un rollio', () => {
    const flat = attitudeFrom(3, 4);
    expect(flat.overhead).toBe(true);
    expect(flat.roll).toBe(0);
    expect(flat.pitch).toBeGreaterThan(80);
  });

  it('la fotocamera frontale inverte il beccheggio ma non il rollio', () => {
    const attitude = attitudeFrom(...reported(4, 12));
    expect(facingPose(attitude, false).pitch).toBeCloseTo(12, 4);
    expect(facingPose(attitude, true).pitch).toBeCloseTo(-12, 4);
    expect(facingPose(attitude, true).roll).toBeCloseTo(4, 4);
  });

  it('se il browser ha gia’ girato la pagina non ruota due volte', () => {
    expect(screenQuarter(-90, 90)).toBe(0);
    expect(screenQuarter(90, -90)).toBe(0);
    expect(screenQuarter(90, 0)).toBe(90);
    expect(screenQuarter(180, 0)).toBe(180);
  });

  it('smorza il tremolio senza ritardi sui cambi di orientamento', () => {
    const a = attitudeFrom(...reported(2, 0.5));
    const b = attitudeFrom(...reported(4, 0.5));
    expect(blendAttitude(a, b, 0.5).roll).toBeCloseTo(3, 4);
    const turned = attitudeFrom(...reported(90, 0.5));
    expect(blendAttitude(a, turned, 0.5)).toEqual(turned);
  });
});
