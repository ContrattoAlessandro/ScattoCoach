import { describe, expect, it } from 'vitest';
import { ScoreHolder, TipHolder } from '../live';
import type { Advice } from '../techniques';

const tip = (id: string, strength = 0.7, extra: Partial<Advice> = {}): Advice => ({
  id, strength, group: 'luce', hint: id, title: id, why: '', how: '', seen: ['a', 'b'], sketch: 'planes', ...extra,
});
const idea = (id: string) => tip(id, 0.3, { idea: true });

describe('consiglio dal vivo', () => {
  it('compare solo se due letture concordano', () => {
    const holder = new TipHolder();
    expect(holder.update([tip('a')], [], 0)).toBeNull();
    expect(holder.update([tip('a')], [], 1800)?.id).toBe('a');
  });

  it('una lettura isolata non lo fa comparire', () => {
    const holder = new TipHolder();
    holder.update([tip('a')], [], 0);
    holder.update([], [], 1800);
    expect(holder.update([tip('a')], [], 3600)).toBeNull();
  });

  it('non cambia piu’ di una volta ogni quattro secondi, anche con letture ballerine', () => {
    const holder = new TipHolder();
    const changes: number[] = [];
    let shown: string | null = null;
    for (let t = 0; t < 60_000; t += 700) {
      const noisy = ['a', 'b', 'c'][Math.floor(t / 700) % 3];
      const now = holder.update([tip(noisy, 0.6 + ((t / 700) % 5) * 0.06), tip('d', 0.55)], [idea('x'), idea('y')], t)?.id ?? null;
      if (now !== shown) changes.push(t);
      shown = now;
    }
    for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(4000);
  });

  it('propone uno spunto solo dopo un po’ di quiete, e poi passa al successivo', () => {
    const holder = new TipHolder();
    const ideas = [idea('x'), idea('y'), idea('z')];
    expect(holder.update([], ideas, 0)).toBeNull();
    expect(holder.update([], ideas, 3000)).toBeNull();
    expect(holder.update([], ideas, 4200)?.id).toBe('x');
    expect(holder.update([], ideas, 12_000)?.id).toBe('x');
    expect(holder.update([], ideas, 19_000)?.id).toBe('y');
  });

  it('un consiglio vero prende il posto di uno spunto', () => {
    const holder = new TipHolder();
    holder.update([], [idea('x')], 0);
    holder.update([], [idea('x')], 4500);
    holder.update([tip('a')], [idea('x')], 9000);
    expect(holder.update([tip('a')], [idea('x')], 10_800)?.id).toBe('a');
  });
});

describe('voto dal vivo', () => {
  it('resta fermo con letture che tremano di un decimo', () => {
    const holder = new ScoreHolder();
    const shown = [7.02, 7.1, 6.95, 7.08, 7.0, 6.97, 7.11, 7.03].map((s) => holder.add(s));
    expect(new Set(shown).size).toBe(1);
    expect(shown[0]).toBe(7);
  });

  it('una lettura sballata non si vede', () => {
    const holder = new ScoreHolder();
    for (const s of [6, 6.05, 5.98]) holder.add(s);
    expect(holder.add(8.5)).toBe(6);
  });

  it('dopo una nuova inquadratura segue subito il nuovo voto', () => {
    const holder = new ScoreHolder();
    for (const s of [5, 5, 5, 5]) holder.add(s);
    holder.recompose();
    expect(holder.value).toBe(5);
    expect(holder.add(7.5)).toBe(7.5);
  });
});
