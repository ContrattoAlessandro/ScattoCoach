import { LIVE_THRESHOLD } from './advise';
import type { Advice } from './techniques';

const HOLD_MS = 4000;
const CONFIRMATIONS = 2;
const IDEA_AFTER_MS = 4000;
/** Uno spunto letto e non seguito lascia il posto al successivo. */
const IDEA_TURN_MS = 14000;
const REMEMBERED_IDEAS = 4;

/**
 * Un consiglio alla volta, leggibile: resta almeno quattro secondi, e cambia solo se la nuova
 * lettura lo conferma due volte. Quando non c'e' nulla da correggere propone uno spunto creativo,
 * a turno, senza ripetere sempre lo stesso.
 */
export class TipHolder {
  private active: Advice | null = null;
  private since = 0;
  private challenger: string | null = null;
  private confirmations = 0;
  private missing = 0;
  private quietSince: number | null = null;
  private recentIdeas: string[] = [];
  private newFraming = false;

  reset(): void {
    this.active = null;
    this.challenger = null;
    this.confirmations = 0;
    this.missing = 0;
    this.quietSince = null;
    this.newFraming = false;
  }

  /** Inquadratura cambiata: un eventuale spunto puo' passare al successivo. */
  recompose(): void {
    this.newFraming = true;
  }

  get current(): Advice | null {
    return this.active;
  }

  /** `ranked`: consigli della lettura piu' recente; `ideas`: spunti per il tipo di scena. */
  update(ranked: readonly Advice[], ideas: readonly Advice[], now: number): Advice | null {
    const same = this.active ? [...ranked, ...ideas].find((a) => a.id === this.active!.id) : undefined;
    const top = ranked.find((a) => a.strength >= LIVE_THRESHOLD);
    if (top) this.quietSince = null;
    else this.quietSince ??= now;

    let next: Advice | null = top ?? null;
    if (!next && ideas.length > 0 && now - (this.quietSince ?? now) >= IDEA_AFTER_MS) next = this.freshIdea(ideas);

    if (!this.active) {
      if (!next) return this.clearChallenger();
      return this.challenge(next, now, next.idea ? 1 : CONFIRMATIONS);
    }

    const age = now - this.since;
    // Il consiglio attuale vale ancora: aggiorna il testo (es. la direzione) senza cambiarlo.
    if (same && age < HOLD_MS) return this.keep(same);
    if (same) {
      const tired = same.idea && next?.idea && next.id !== same.id && (this.newFraming || age >= IDEA_TURN_MS);
      if (tired) return this.challenge(next!, now, 1);
      const better = next && !next.idea && next.id !== same.id && (same.idea || next.strength > same.strength + 0.08);
      return better ? this.challenge(next!, now, CONFIRMATIONS) : this.keep(same);
    }

    this.missing++;
    if (age < HOLD_MS || this.missing < CONFIRMATIONS) return this.active;
    if (next) return this.challenge(next, now, 1);
    this.active = null;
    return this.clearChallenger();
  }

  /** Il piu' adatto fra quelli non mostrati di recente; se sono finiti, il meno recente. */
  private freshIdea(ideas: readonly Advice[]): Advice {
    const unseen = ideas.find((idea) => !this.recentIdeas.includes(idea.id));
    if (unseen) return unseen;
    return ideas.reduce((a, b) => (this.recentIdeas.indexOf(b.id) < this.recentIdeas.indexOf(a.id) ? b : a));
  }

  private keep(advice: Advice): Advice {
    this.active = advice;
    this.missing = 0;
    this.clearChallenger();
    return advice;
  }

  private clearChallenger(): Advice | null {
    this.challenger = null;
    this.confirmations = 0;
    return this.active;
  }

  private challenge(advice: Advice, now: number, needed: number): Advice | null {
    this.confirmations = this.challenger === advice.id ? this.confirmations + 1 : 1;
    this.challenger = advice.id;
    if (this.confirmations >= needed) {
      this.active = advice;
      this.since = now;
      this.missing = 0;
      this.newFraming = false;
      if (advice.idea) this.recentIdeas = [...this.recentIdeas.filter((id) => id !== advice.id), advice.id].slice(-REMEMBERED_IDEAS);
      this.clearChallenger();
    }
    return this.active;
  }
}

/** Voto dal vivo: fermo mentre si ricompone, stabile al decimo quando l'inquadratura e' ferma. */
export class ScoreHolder {
  private readings: number[] = [];
  private shown: number | null = null;

  reset(): void {
    this.readings = [];
    this.shown = null;
  }

  /** Nuova inquadratura: le letture precedenti non valgono piu', ma il numero resta visibile. */
  recompose(): void {
    this.readings = [];
  }

  get value(): number | null {
    return this.shown;
  }

  add(score: number): number {
    this.readings.push(score);
    if (this.readings.length > 5) this.readings.shift();
    const sorted = [...this.readings].sort((a, b) => a - b);
    const middle = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    if (this.shown === null || Math.abs(middle - this.shown) >= 0.15) this.shown = Math.round(middle * 10) / 10;
    return this.shown;
  }
}
