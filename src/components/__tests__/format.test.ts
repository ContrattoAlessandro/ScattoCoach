import { describe, expect, it } from 'vitest';
import { aimInWords, points, ranking, sceneInWords, verdict } from '../format';

describe('parole dell’interfaccia', () => {
  it('il giudizio segue il voto che si legge', () => {
    expect(points(6.96)).toBe('7,0');
    expect(verdict(6.96)).toBe(verdict(7));
    expect(verdict(6.94)).toBe('Nella media');
  });

  it('scrive i gradi solo se misurati dai sensori', () => {
    expect(aimInWords(43, true)).toBe('43° verso il basso');
    expect(aimInWords(43)).toBe('verso il basso');
    expect(aimInWords(-30)).toBe('verso l’alto');
    expect(aimInWords(9)).toBe('dritto davanti a te');
  });

  it('tace sulla luce che non riconosce', () => {
    expect(sceneInWords('object', null)).toBe('Oggetto');
    expect(sceneInWords('sea', 'golden')).toBe('Mare, luce dorata');
  });

  it('usa l’articolo giusto davanti alle percentuali', () => {
    expect(ranking(80)).toBe('Meglio dell’80% delle foto del campione');
    expect(ranking(70)).toBe('Meglio del 70% delle foto del campione');
  });
});
