import type { SceneReading } from '../scene/types';
import { buildContext } from './context';
import { BETTER_THAN_NOTHING, ideasFor } from './ideas';
import { TECHNIQUES, type Advice } from './techniques';

/** Forza minima per comparire sul mirino e nella scheda dopo lo scatto. */
export const LIVE_THRESHOLD = 0.52;
export const REVIEW_THRESHOLD = 0.4;

/** Profondita' e luce vengono prima: sono cio' che cambia di piu' una foto. */
const GROUP_WEIGHT = { profondita: 1.08, luce: 1.06, composizione: 1 } as const;

export function rankAdvice(scene: SceneReading): Advice[] {
  const context = buildContext(scene);
  if (context.kind === 'document') return [];
  return TECHNIQUES.flatMap((technique) => {
    const advice = technique(context);
    return advice ? [{ ...advice, strength: Math.min(1, advice.strength * GROUP_WEIGHT[advice.group]) }] : [];
  }).sort((a, b) => b.strength - a.strength);
}

/**
 * Tre consigli per rifare lo scatto: prima cio' che l'app ha trovato (possibilmente di famiglie
 * diverse), poi spunti adatti al tipo di scena se i problemi sono pochi.
 */
export function reviewAdvice(scene: SceneReading, limit = 3): Advice[] {
  const ranked = rankAdvice(scene).filter((a) => a.strength >= REVIEW_THRESHOLD);
  const chosen: Advice[] = [];
  for (const advice of ranked) {
    if (chosen.length < limit && !chosen.some((c) => c.group === advice.group)) chosen.push(advice);
  }
  for (const advice of ranked) {
    if (chosen.length < limit && !chosen.includes(advice)) chosen.push(advice);
  }
  chosen.sort((a, b) => b.strength - a.strength);
  const context = buildContext(scene);
  for (const idea of ideasFor(context)) {
    if (chosen.length < limit && !chosen.some((c) => c.sketch === idea.sketch)) chosen.push(idea);
  }
  return chosen.length > 0 ? chosen : ideasFor(context, BETTER_THAN_NOTHING).slice(0, 1);
}

/** Cosa funziona gia': serve a dire "tieni questo" insieme ai consigli. */
export function findStrengths(scene: SceneReading): string[] {
  const { planes, light, subject, lines, attributes, color, guess } = scene;
  const found: [number, string][] = [];
  const place = guess.scene.landscape + guess.scene.sea + guess.scene.sunset + guess.scene.architecture + guess.scene.street > 0.55;
  if (place && planes.near > 0.1 && planes.middle > 0.18 && planes.far > 0.2 && planes.foreground) {
    found.push([0.9, 'Tre piani leggibili: vicino, medio e lontano danno profondità.']);
  }
  if (subject && subject.clarity > 0.6 && subject.separation > 0.55) {
    found.push([0.85, 'Il soggetto è ben staccato dallo sfondo.']);
  }
  if (light.face && light.face.ratio > 1.3 && light.face.ratio < 2.6 && !light.face.darkEyes) {
    found.push([0.88, `Luce laterale da ${light.face.brightSide === 'left' ? 'sinistra' : 'destra'}: modella bene il viso.`]);
  } else if (!light.face && light.modelling > 0.45) {
    found.push([0.7, 'La luce disegna i volumi con ombre visibili.']);
  }
  if (subject && lines.vanishing && lines.vanishing.support > 0.45 && Math.hypot(subject.focus.x - lines.vanishing.point.x, subject.focus.y - lines.vanishing.point.y) < 0.2) {
    found.push([0.8, 'Le linee portano dritte al soggetto.']);
  }
  if (attributes.harmony > 0.78) found.push([attributes.harmony * 0.8, 'Colori in armonia fra loro.']);
  if (attributes.light > 0.78) found.push([attributes.light * 0.85, 'La luce è uno dei punti forti della foto.']);
  if (attributes.content > 0.82) found.push([attributes.content * 0.75, 'Il soggetto è interessante di per sé.']);
  if (subject && subject.clarity > 0.7 && color.subjectContrast > 34) found.push([0.66, 'Il soggetto spicca per contrasto di tono.']);
  return found.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, text]) => text);
}
