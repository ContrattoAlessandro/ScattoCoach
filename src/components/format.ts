import type { AttributeKey, LightKind, SceneKind } from '../ai/sceneEncoder';
import { ofPercent } from '../utils/italian';

export const points = (value: number) => value.toFixed(1).replace('.', ',');
export const signed = (value: number) => `${value >= 0 ? '+' : '−'}${points(Math.abs(value))}`;
export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** Le parole seguono la taratura: 6 = foto media del campione, 8 = fra le migliori 10%. */
export function verdict(score: number): string {
  // Si parte dal voto che si legge: 6,96 e' scritto 7,0 e deve avere le parole del 7.
  const shown = Math.round(score * 10) / 10;
  if (shown >= 9) return 'Eccezionale';
  if (shown >= 8) return 'Tra le migliori';
  if (shown >= 7) return 'Buona, sopra la media';
  if (shown >= 5.5) return 'Nella media';
  if (shown >= 4) return 'Sotto la media';
  return 'Debole';
}

export function ranking(percentile: number): string {
  if (percentile >= 99) return 'Meglio del 99% delle foto del campione';
  if (percentile < 2) return 'Tra le più deboli del campione';
  return `Meglio ${ofPercent(percentile / 100)} delle foto del campione`;
}

export const SCENE_LABEL: Record<SceneKind, string> = {
  person: 'Ritratto', child: 'Bambino', group: 'Gruppo', animal: 'Animale', food: 'Cibo', flower: 'Natura da vicino',
  landscape: 'Paesaggio', sea: 'Mare', sunset: 'Tramonto', architecture: 'Architettura', street: 'Strada', interior: 'Interno',
  object: 'Oggetto', document: 'Documento',
};

export const LIGHT_LABEL: Record<LightKind, string> = {
  golden: 'luce dorata', harsh: 'sole forte', overcast: 'luce diffusa', backlit: 'controluce', night: 'notte', indoor: 'luce artificiale',
  window: 'luce di finestra', fog: 'foschia',
};

export const sceneInWords = (kind: SceneKind, light: LightKind | null) => (light ? `${SCENE_LABEL[kind]}, ${LIGHT_LABEL[light]}` : SCENE_LABEL[kind]);

/** Dove punta l'obiettivo. I gradi si scrivono solo se misurati dai sensori. */
export function aimInWords(pitch: number, measured = false): string {
  if (Math.abs(pitch) < (measured ? 6 : 12)) return 'dritto davanti a te';
  const where = pitch > 0 ? 'verso il basso' : 'verso l’alto';
  return measured ? `${Math.round(Math.abs(pitch))}° ${where}` : where;
}

export const ATTRIBUTE_LABEL: Record<AttributeKey, string> = {
  light: 'Luce', harmony: 'Armonia dei colori', vivid: 'Vivacità dei colori', subject: 'Forza del soggetto', content: 'Interesse della scena',
  depth: 'Stacco dallo sfondo',
};

export const GROUP_LABEL = { profondita: 'Profondità', luce: 'Luce', composizione: 'Composizione' } as const;
