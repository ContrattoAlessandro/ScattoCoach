import type { PhonePose } from '../scene/types';

const RAD = Math.PI / 180;

export interface Attitude extends PhonePose {
  /** Come e' tenuto il telefono: 0 verticale, 90 ruotato in senso orario, -90 antiorario, 180 capovolto. */
  quarter: 0 | 90 | -90 | 180;
  /** Obiettivo quasi a piombo: il rollio non ha significato, conta quanto si e' perpendicolari. */
  overhead: boolean;
}

/** Direzione "alto" nelle coordinate del telefono, dagli angoli di DeviceOrientationEvent. */
export function upVector(beta: number, gamma: number): { x: number; y: number; z: number } {
  const cosB = Math.cos(beta * RAD);
  return { x: -cosB * Math.sin(gamma * RAD), y: Math.sin(beta * RAD), z: cosB * Math.cos(gamma * RAD) };
}

const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** L'ultimo quarto di giro resta valido finche' non se ne supera uno nuovo con margine. */
export function quarterOf(roll: number, previous: Attitude['quarter']): Attitude['quarter'] {
  if (Math.abs(wrap(roll - previous)) < 56) return previous;
  const nearest = Math.round(roll / 90) * 90;
  return (nearest === -180 ? 180 : nearest) as Attitude['quarter'];
}

/**
 * Assetto del telefono dal vettore gravita'. `roll` e' lo scarto dal quarto di giro piu' vicino:
 * positivo = telefono ruotato in senso orario, quindi va riportato verso sinistra.
 * `pitch` positivo = l'obiettivo posteriore guarda in basso (90 = pavimento).
 */
export function attitudeFrom(beta: number, gamma: number, previous: Attitude['quarter'] = 0): Attitude {
  const up = upVector(beta, gamma);
  const pitch = Math.asin(Math.min(1, Math.max(-1, up.z))) / RAD;
  const upright = Math.hypot(up.x, up.y);
  const overhead = upright < 0.42; // oltre circa 65 gradi verso il basso o l'alto
  const raw = Math.atan2(-up.x, up.y) / RAD;
  const quarter = overhead ? previous : quarterOf(raw, previous);
  return { pitch, roll: overhead ? 0 : wrap(raw - quarter), quarter, overhead };
}

/** Media mobile sugli angoli, resistente ai salti di segno. */
export function blendAttitude(previous: Attitude | null, next: Attitude, share: number): Attitude {
  if (!previous || previous.quarter !== next.quarter || previous.overhead !== next.overhead) return next;
  return {
    ...next,
    pitch: previous.pitch + (next.pitch - previous.pitch) * share,
    roll: previous.roll + wrap(next.roll - previous.roll) * share,
  };
}

/**
 * La fotocamera frontale guarda dalla parte opposta, quindi il beccheggio si inverte. Il rollio no:
 * l'immagine viene specchiata come nel mirino e pende dallo stesso lato di quella posteriore.
 */
export function facingPose(attitude: Attitude, front: boolean): PhonePose {
  return { roll: attitude.roll, pitch: front ? -attitude.pitch : attitude.pitch };
}

/**
 * Quarto di giro rispetto allo schermo. Se il browser ha gia' ruotato la pagina (angolo 90 = telefono
 * girato in senso antiorario) il video e' gia' dritto e non resta nulla da compensare.
 */
export function screenQuarter(quarter: Attitude['quarter'], screenAngle: number): Attitude['quarter'] {
  const left = Math.round(wrap(quarter + screenAngle) / 90) * 90;
  return (left === -180 ? 180 : left === 0 ? 0 : left) as Attitude['quarter'];
}
