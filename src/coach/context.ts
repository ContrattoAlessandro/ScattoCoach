import type { Face } from '../ai/faces';
import type { SceneKind } from '../ai/sceneEncoder';
import type { SceneReading } from '../scene/types';

/** Campo visivo verticale tipico della fotocamera principale tenuta in verticale (26 mm equivalenti). */
const PORTRAIT_FOV = 67;
/** Oltre questi limiti il "terreno" e' quasi sempre un oggetto inclinato scambiato per pavimento. */
const PLAUSIBLE_HORIZON = { min: -0.4, max: 0.95 };

/** Fatti ricavati dalla lettura della scena, gia' pronti per essere usati dalle tecniche. */
export interface CoachContext {
  scene: SceneReading;
  kind: SceneKind;
  /** Probabilita' delle famiglie di scena. */
  open: number; // paesaggi, mare, tramonti
  built: number; // edifici, strade, interni
  people: boolean;
  face: Face | null;
  /** Al chiuso, all'aperto, o null se non si capisce. */
  inside: boolean | null;
  /** Gradi verso il basso; null se ne' sensori ne' terreno lo dicono. */
  pitch: number | null;
  pitchSource: 'sensor' | 'ground' | null;
}

export function buildContext(scene: SceneReading): CoachContext {
  const p = scene.guess.scene;
  const { indoors } = scene.guess.has;
  const main = scene.faces[0] ?? null;
  const people = main !== null && main.height >= 0.055 && scene.subject?.source !== 'gaze';
  let kind = scene.guess.topScene;
  if (people) {
    const crowd = scene.faces.filter((f) => f.height > main.height * 0.55).length;
    kind = crowd >= 3 ? 'group' : p.child > p.person && p.child > 0.3 ? 'child' : 'person';
  } else if (kind === 'document' && p.document < 0.6) {
    kind = 'object';
  }
  let pitch = scene.pose?.pitch ?? null;
  let pitchSource: CoachContext['pitchSource'] = pitch === null ? null : 'sensor';
  const { ground } = scene.planes;
  if (pitch === null && ground && ground.share > 0.24 && ground.horizon > PLAUSIBLE_HORIZON.min && ground.horizon < PLAUSIBLE_HORIZON.max) {
    // L'orizzonte ricavato dal terreno dice quanto l'obiettivo guarda in basso.
    const fov = scene.aspect <= 1 ? PORTRAIT_FOV : 2 * Math.atan(Math.tan((PORTRAIT_FOV * Math.PI) / 360) / scene.aspect) * (180 / Math.PI);
    pitch = (Math.atan((0.5 - ground.horizon) * 2 * Math.tan((fov * Math.PI) / 360)) * 180) / Math.PI;
    pitchSource = 'ground';
  }
  return {
    scene,
    kind,
    open: people ? 0 : p.landscape + p.sea + p.sunset,
    built: people ? 0 : p.architecture + p.street + p.interior,
    people,
    face: people ? main : null,
    inside: indoors > 0.65 ? true : indoors < 0.35 ? false : null,
    pitch,
    pitchSource,
  };
}
