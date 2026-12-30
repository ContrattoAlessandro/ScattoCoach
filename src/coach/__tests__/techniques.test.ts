import { describe, expect, it } from 'vitest';
import type { Face } from '../../ai/faces';
import { LIGHT_KINDS, SCENE_KINDS, type LightKind, type SceneKind } from '../../ai/sceneEncoder';
import type { SceneReading, Subject } from '../../scene/types';
import { findStrengths, rankAdvice, reviewAdvice } from '../advise';
import { buildContext } from '../context';
import { ideasFor } from '../ideas';

type Deep<T> = { [K in keyof T]?: T[K] extends object | null ? Deep<T[K]> | null : T[K] };

function table<K extends string>(keys: readonly K[], top: K): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, k === top ? 0.9 : 0.1 / (keys.length - 1)])) as Record<K, number>;
}

const subjectAt = (x: number, y: number, extra: Partial<Subject> = {}): Subject => ({
  source: 'gaze', box: { x: x - 0.12, y: y - 0.15, width: 0.24, height: 0.3 }, focus: { x, y }, area: 0.07, clarity: 0.8,
  mask: new Uint8Array(4), rows: 2, cols: 2, near: 0.9, surroundNear: 0.3, separation: 0.66, ...extra,
});

/** Una scena qualunque, senza difetti: i test cambiano solo cio' che li riguarda. */
function scene(kind: SceneKind, light: LightKind, change: Deep<SceneReading> = {}): SceneReading {
  const base: SceneReading = {
    aspect: 0.75,
    subject: null,
    planes: { near: 0.3, middle: 0.4, far: 0.3, sky: 0.1, spread: 0.8, frontalWall: false, ground: { horizon: 0.4, share: 0.3 }, foreground: { x: 0.3, y: 0.7, width: 0.3, height: 0.2 }, recession: 0 },
    light: { direction: { x: 0.6, y: -0.4, z: 0.7 }, modelling: 0.5, face: null, subjectL: 55, surroundL: 50, meanL: 52, clippedHigh: 0, clippedLow: 0, contrast: 70, hotspot: null, warmth: 4, sky: null },
    lines: { segments: [], vanishing: null, horizon: null, headPole: null, keystone: 0, symmetry: { axis: 0.5, strength: 0.3 } },
    color: { subjectContrast: 30, chroma: 20, distraction: null },
    faces: [],
    guess: { scene: table(SCENE_KINDS, kind), light: table(LIGHT_KINDS, light), topScene: kind, topLight: light, has: { people: 0, path: 0, reflection: 0, indoors: 0 } },
    attributes: { light: 0.6, harmony: 0.6, vivid: 0.5, subject: 0.6, content: 0.6, depth: 0.6 },
    pose: { pitch: 0, roll: 0 },
    depth: { width: 1, height: 1, data: new Float32Array(1) },
  };
  const merge = (a: unknown, b: unknown): unknown =>
    b === undefined ? a
    : a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(b) && !ArrayBuffer.isView(b)
      ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, merge((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])]))
      : b;
  return merge(base, change) as SceneReading;
}

const face = (extra: Partial<Face> = {}): Face => ({
  x: 0.4, y: 0.25, width: 0.18, height: 0.2, score: 0.95, yaw: 0,
  eyes: { left: { x: 0.45, y: 0.33 }, right: { x: 0.53, y: 0.33 } }, nose: { x: 0.49, y: 0.37 },
  mouth: { left: { x: 0.46, y: 0.41 }, right: { x: 0.52, y: 0.41 } }, ...extra,
} as Face);

const flatLandscape = scene('landscape', 'overcast', { planes: { near: 0.05, far: 0.6, foreground: null } });

describe('coach', () => {
  it('a un paesaggio tutto lontano propone un primo piano', () => {
    const [first] = rankAdvice(flatLandscape);
    expect(first.id).toBe('add-foreground');
    expect(first.group).toBe('profondita');
  });

  it('ogni consiglio poggia su almeno due indizi', () => {
    for (const kind of SCENE_KINDS) {
      for (const light of LIGHT_KINDS) {
        const poor = scene(kind, light, {
          subject: subjectAt(0.2, 0.5, { separation: 0.1, near: 0.4 }), planes: { near: 0.1, far: 0.6, foreground: null, spread: 0.3, sky: 0.5 },
          light: { modelling: 0.05, contrast: 30, surroundL: 92, subjectL: 40, clippedHigh: 0.1 }, color: { subjectContrast: 5 },
          attributes: { light: 0.1, subject: 0.1, content: 0.1, depth: 0.1 }, pose: { pitch: 40 },
        });
        for (const advice of rankAdvice(poor)) expect(advice.seen.length, advice.id).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('manda vicino a una finestra solo chi e’ al chiuso', () => {
    const flat = (kind: SceneKind, indoors: number) => rankAdvice(scene(kind, 'overcast', {
      subject: subjectAt(0.5, 0.5), light: { modelling: 0.05, contrast: 34 }, attributes: { light: 0.1 },
      guess: { has: { people: 0, path: 0, reflection: 0, indoors } },
    })).find((a) => a.id === 'side-light-object')!;
    expect(flat('object', 0.9).how).toContain('finestra');
    for (const unsure of [0.05, 0.5]) expect(flat('object', unsure).how).not.toContain('finestra');
    expect(ideasFor(buildContext(scene('food', 'overcast'))).map((a) => a.id)).not.toContain('back-light-food');
    expect(ideasFor(buildContext(scene('group', 'indoor', { guess: { has: { people: 0, path: 0, reflection: 0, indoors: 0.9 } } }))).map((a) => a.id)).not.toContain('walk-toward');
  });

  it('l’inclinazione del telefono non diventa mai un consiglio', () => {
    for (const kind of SCENE_KINDS) {
      const straight = scene(kind, 'golden');
      const tilted = scene(kind, 'golden', { pose: { roll: 14 }, lines: { horizon: { y: 0.42, angle: 9, length: 0.8 } } });
      const upright = scene(kind, 'golden', { lines: { horizon: { y: 0.42, angle: 0, length: 0.8 } } });
      expect(rankAdvice(tilted).map((a) => a.id)).toEqual(rankAdvice(upright).map((a) => a.id));
      const text = JSON.stringify([...reviewAdvice(tilted), ...reviewAdvice(straight)]);
      expect(text).not.toMatch(/raddrizza|storto|tieni fermo|livella/i);
    }
  });

  it('un viso illuminato in modo uniforme va girato verso la luce', () => {
    const portrait = scene('person', 'indoor', {
      faces: [face()], subject: subjectAt(0.49, 0.33, { source: 'face' }),
      light: { modelling: 0, face: { brightSide: 'left', ratio: 1.03, darkEyes: false, level: 62 } }, attributes: { light: 0.2 },
    });
    expect(rankAdvice(portrait).map((a) => a.id)).toContain('side-light-face');
  });

  it('non consiglia di staccare dallo sfondo chi e’ gia’ staccato', () => {
    const near = { faces: [face()], light: { face: { brightSide: 'left', ratio: 1.8, darkEyes: false, level: 62 } } } as const;
    const stuck = scene('person', 'window', { ...near, faces: [face()], subject: subjectAt(0.49, 0.33, { source: 'face', separation: 0.08 }), planes: { spread: 0.3 }, attributes: { depth: 0.2 } });
    const free = scene('person', 'window', { ...near, faces: [face()], subject: subjectAt(0.49, 0.33, { source: 'face', separation: 0.7 }) });
    expect(rankAdvice(stuck).map((a) => a.id)).toContain('detach-background');
    expect(rankAdvice(free).map((a) => a.id)).not.toContain('detach-background');
  });

  it('un cielo blu non viene chiamato spento', () => {
    const sky = (chroma: number, texture: number) => scene('landscape', 'overcast', { planes: { sky: 0.5 }, light: { sky: { L: 80, chroma, texture } } });
    expect(rankAdvice(sky(4, 2)).map((a) => a.id)).toContain('less-sky');
    expect(rankAdvice(sky(30, 2)).map((a) => a.id)).not.toContain('less-sky');
    expect(rankAdvice(sky(4, 15)).map((a) => a.id)).not.toContain('less-sky');
  });

  it('non propone di aggiungere cio’ che c’e’ gia’', () => {
    const wide = (people: number) => ideasFor(buildContext(scene('landscape', 'golden', { planes: { far: 0.5 }, guess: { has: { people } } }))).map((a) => a.id);
    expect(wide(0)).toContain('human-scale');
    expect(wide(0.6)).not.toContain('human-scale');
  });

  it('dopo lo scatto da’ al massimo tre consigli, senza doppioni', () => {
    for (const kind of SCENE_KINDS) {
      const advice = reviewAdvice(scene(kind, 'harsh', { planes: { near: 0.05, far: 0.6, foreground: null } }));
      expect(advice.length).toBeLessThanOrEqual(3);
      expect(new Set(advice.map((a) => a.id)).size).toBe(advice.length);
    }
    expect(reviewAdvice(flatLandscape).length).toBeGreaterThan(0);
  });

  it('un documento non riceve consigli artistici', () => {
    expect(rankAdvice(scene('document', 'indoor'))).toEqual([]);
  });

  it('dice anche cosa funziona', () => {
    const good = scene('landscape', 'golden', { attributes: { light: 0.95, harmony: 0.9 } });
    expect(findStrengths(good).length).toBeGreaterThan(0);
  });
});
