/** Percentuali con l'articolo giusto: "il 45%", "l'8%", "dell'81%". `share` va da 0 a 1. */
const elided = (n: number) => n === 1 || n === 8 || n === 11 || (n >= 80 && n < 90);

export function thePercent(share: number): string {
  const n = Math.round(share * 100);
  return elided(n) ? `l’${n}%` : `il ${n}%`;
}

export function ofPercent(share: number): string {
  const n = Math.round(share * 100);
  return elided(n) ? `dell’${n}%` : `del ${n}%`;
}

export const capital = (text: string) => text.replace(/^./, (c) => c.toUpperCase());
