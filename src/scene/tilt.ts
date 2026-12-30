import type { LineReading } from './types';

/**
 * Inclinazione della foto ricavata da orizzontali e verticali: positiva = la scena pende in senso
 * orario (il lato destro scende), quindi per raddrizzarla va ruotata in senso antiorario.
 */
export function visualTilt(lines: LineReading): { degrees: number; confidence: number } {
  const none = { degrees: 0, confidence: 0 };
  const votes: { angle: number; weight: number; upright: boolean }[] = [];
  for (const s of lines.segments) {
    if (Math.abs(s.angle) < 11) votes.push({ angle: s.angle, weight: s.length, upright: false });
    else if (Math.abs(s.angle) > 79) votes.push({ angle: s.angle > 0 ? s.angle - 90 : s.angle + 90, weight: s.length * 0.9, upright: true });
  }
  if (lines.horizon && Math.abs(lines.horizon.angle) < 11) votes.push({ angle: lines.horizon.angle, weight: lines.horizon.length * 1.4, upright: false });
  const total = votes.reduce((sum, v) => sum + v.weight, 0);
  if (total < 0.75 || votes.length < 4) return none;
  let best = { angle: 0, mass: 0 };
  for (let angle = -10; angle <= 10; angle += 0.2) {
    let mass = 0;
    for (const v of votes) mass += v.weight * Math.exp(-(((v.angle - angle) / 0.7) ** 2));
    if (mass > best.mass) best = { angle, mass };
  }
  let sum = 0;
  let weight = 0;
  for (const v of votes) {
    if (Math.abs(v.angle - best.angle) > 1.4) continue;
    sum += v.angle * v.weight;
    weight += v.weight;
  }
  if (weight === 0) return none;
  // Con le verticali convergenti i due lati pendono in versi opposti: il picco sarebbe ambiguo.
  const opposite = votes.filter((v) => v.upright && Math.sign(v.angle) === -Math.sign(best.angle) && Math.abs(v.angle) > 1.5).reduce((s, v) => s + v.weight, 0);
  const share = weight / total;
  return { degrees: sum / weight, confidence: Math.max(0, Math.min(1, (share - 0.25) / 0.45) - opposite / total) };
}
