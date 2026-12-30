import { describe, expect, it } from 'vitest';
import sceneData from '../data/scene.json';
import { base64Halves } from '../half';
import { createPixels } from '../pixels';
import { describeScene, LIGHT_KINDS, normalize, toneOf } from '../sceneEncoder';

/** Finge una foto identica a una delle frasi usate per riconoscere la luce. */
function looksLike(light: string): Float32Array {
  const { names, vectors } = sceneData.light;
  const all = base64Halves(vectors);
  const dim = all.length / names.length;
  const i = names.indexOf(light);
  return normalize(all.slice(i * dim, (i + 1) * dim));
}

describe('riconoscimento della luce', () => {
  it('chiama notte solo cio’ che e’ davvero scuro', () => {
    const night = looksLike('night');
    expect(describeScene(night, { mean: 20, contrast: 50 }).topLight).toBe('night');
    expect(describeScene(night, { mean: 55, contrast: 50 }).topLight).not.toBe('night');
  });

  it('non da’ un nome alla luce quando e’ incerta', () => {
    // Ugualmente lontana da tutte le frasi: nessuna luce prevale.
    const nothing = new Float32Array(looksLike('golden').length);
    expect(describeScene(nothing, { mean: 50, contrast: 60 }).topLight).toBeNull();
    expect(describeScene(looksLike('golden'), { mean: 50, contrast: 60 }).topLight).toBe('golden');
  });

  it('escludere la notte non rende piu’ sicure le altre luci', () => {
    const dark = describeScene(looksLike('night'), { mean: 20, contrast: 50 });
    const bright = describeScene(looksLike('night'), { mean: 55, contrast: 50 });
    for (const kind of LIGHT_KINDS) expect(bright.light[kind]).toBeLessThanOrEqual(dark.light[kind] + 1e-6);
    expect(bright.topLight).toBeNull();
  });

  it('misura chiarezza e contrasto', () => {
    const image = createPixels(100, 100);
    for (let i = 0; i < image.data.length; i += 4) image.data.set(i < image.data.length / 2 ? [0, 0, 0, 255] : [255, 255, 255, 255], i);
    const { mean, contrast } = toneOf(image);
    expect(mean).toBeCloseTo(50, 0);
    expect(contrast).toBeCloseTo(100, 0);
  });
});
