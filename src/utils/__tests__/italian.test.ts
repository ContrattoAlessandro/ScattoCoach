import { describe, expect, it } from 'vitest';
import { capital, ofPercent, thePercent } from '../italian';

describe('percentuali in italiano', () => {
  it('mette l’apostrofo davanti a uno, otto, undici e ottanta', () => {
    expect([0.01, 0.08, 0.11, 0.8, 0.89].map(thePercent)).toEqual(['l’1%', 'l’8%', 'l’11%', 'l’80%', 'l’89%']);
    expect([0.02, 0.18, 0.45, 0.79, 0.9].map(thePercent)).toEqual(['il 2%', 'il 18%', 'il 45%', 'il 79%', 'il 90%']);
    expect([0.81, 0.76].map(ofPercent)).toEqual(['dell’81%', 'del 76%']);
    expect(capital(thePercent(0.08))).toBe('L’8%');
  });
});
