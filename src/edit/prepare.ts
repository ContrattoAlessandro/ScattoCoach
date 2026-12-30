import type { Pixels } from '../ai/pixels';
import { personDepth } from '../scene/subject';
import type { SceneReading } from '../scene/types';
import { buildMaps, type EditMaps } from './render';

/**
 * Vicinanza oltre la quale qualcosa conta come soggetto. Con piu' persone vale la piu' lontana:
 * nessun volto deve finire nello sfondo, dove verrebbe scurito o sfocato.
 */
export function keepNear(scene: SceneReading): number | null {
  const { subject, faces, depth } = scene;
  const people = faces.filter((f) => f.height > 0.035 && f.height > (faces[0]?.height ?? 0) * 0.3).map((f) => personDepth(depth, f));
  const own = subject && subject.clarity > 0.45 ? [subject.near] : [];
  const all = [...own, ...people];
  return all.length ? Math.min(...all) : null;
}

export function editMapsFor(image: Pixels, scene: SceneReading): EditMaps {
  const direction = scene.light.direction;
  return buildMaps({
    image,
    depth: scene.depth,
    subjectNear: keepNear(scene),
    focus: scene.subject?.focus ?? { x: 0.5, y: 0.5 },
    light: direction && Math.hypot(direction.x, direction.y) > 0.15 ? direction : null,
  });
}
