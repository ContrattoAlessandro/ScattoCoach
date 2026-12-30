import { base64Halves } from './half';
import { toLab } from '../scene/raster';
import { resizePixels, toPlanes, type Pixels } from './pixels';
import sceneData from './data/scene.json';

export const SCENE_KINDS = [
  'person', 'child', 'group', 'animal', 'food', 'flower', 'landscape', 'sea', 'sunset',
  'architecture', 'street', 'interior', 'object', 'document',
] as const;
export const LIGHT_KINDS = ['golden', 'harsh', 'overcast', 'backlit', 'night', 'indoor', 'window', 'fog'] as const;
export const ATTRIBUTE_KEYS = ['light', 'harmony', 'vivid', 'subject', 'content', 'depth'] as const;

/** Domande si'/no sulla foto: cosa c'e' gia' (il coach non propone di aggiungerlo) e se si e' al chiuso. */
export const CONCEPTS = ['people', 'path', 'reflection', 'indoors'] as const;

export type SceneKind = (typeof SCENE_KINDS)[number];
export type LightKind = (typeof LIGHT_KINDS)[number];
export type AttributeKey = (typeof ATTRIBUTE_KEYS)[number];
export type Concept = (typeof CONCEPTS)[number];

export interface SceneGuess {
  scene: Record<SceneKind, number>;
  light: Record<LightKind, number>;
  topScene: SceneKind;
  /** Assente quando nessuna luce e' abbastanza riconoscibile da darle un nome. */
  topLight: LightKind | null;
  /** Probabilita' (0..1) che la risposta sia si'. */
  has: Record<Concept, number>;
}

const CLIP_SIDE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073] as const;
const STD = [0.26862954, 0.26130258, 0.27577711] as const;
const SHARPNESS = 100;

/** La foto intera viene schiacciata a 224x224, come nelle foto usate per l'addestramento. */
export function clipInput(image: Pixels): Float32Array {
  return toPlanes(resizePixels(image, CLIP_SIDE, CLIP_SIDE), MEAN, STD);
}

export function normalize(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const v of vector) sum += v * v;
  const scale = 1 / Math.max(1e-9, Math.sqrt(sum));
  return vector.map((v) => v * scale);
}

interface PromptSet {
  names: string[];
  vectors: Float32Array;
}

let prompts: { scene: PromptSet; light: PromptSet; concept: PromptSet } | null = null;

function classify<K extends string>(embedding: Float32Array, set: PromptSet, kinds: readonly K[]): Record<K, number> {
  const dim = embedding.length;
  const sums = new Map<string, { total: number; count: number }>();
  let top = -Infinity;
  const similarity = set.names.map((_, i) => {
    let dot = 0;
    for (let d = 0; d < dim; d++) dot += embedding[d] * set.vectors[i * dim + d];
    top = Math.max(top, dot);
    return dot;
  });
  set.names.forEach((name, i) => {
    const entry = sums.get(name) ?? { total: 0, count: 0 };
    entry.total += Math.exp(SHARPNESS * (similarity[i] - top));
    entry.count++;
    sums.set(name, entry);
  });
  const mean = (kind: K) => {
    const entry = sums.get(kind);
    return entry ? entry.total / entry.count : 0;
  };
  const total = kinds.reduce((sum, kind) => sum + mean(kind), 0) || 1;
  return Object.fromEntries(kinds.map((kind) => [kind, mean(kind) / total])) as Record<K, number>;
}

export interface Tone {
  /** Chiarezza media L* (0..100) e distanza fra zone chiare e scure. */
  mean: number;
  contrast: number;
}

/** Chiarezza e contrasto da un campione di pixel: bastano per smentire "notte" in pieno giorno. */
export function toneOf(image: Pixels): Tone {
  const levels: number[] = [];
  const step = Math.max(1, Math.round(Math.sqrt((image.width * image.height) / 2500)));
  for (let y = step >> 1; y < image.height; y += step) {
    for (let x = step >> 1; x < image.width; x += step) {
      const p = (y * image.width + x) * 4;
      levels.push(toLab(image.data[p], image.data[p + 1], image.data[p + 2])[0]);
    }
  }
  levels.sort((a, b) => a - b);
  const at = (share: number) => levels[Math.min(levels.length - 1, Math.floor(share * levels.length))];
  return { mean: levels.reduce((sum, v) => sum + v, 0) / levels.length, contrast: at(0.95) - at(0.05) };
}

const fade = (value: number, from: number, to: number) => 1 - Math.min(1, Math.max(0, (value - from) / (to - from)));

/**
 * Il riconoscimento guarda il significato, non la misura: qui i due devono andare d'accordo.
 * La probabilita' tolta non passa alle altre luci: sapere che non e' notte non dice che luce sia.
 */
const settleLight = (light: Record<LightKind, number>, tone: Tone): Record<LightKind, number> => ({
  ...light,
  night: light.night * fade(tone.mean, 28, 40),
  fog: light.fog * (0.2 + 0.8 * fade(tone.contrast, 62, 80)),
});

function best<K extends string>(table: Record<K, number>): K {
  return (Object.keys(table) as K[]).reduce((a, b) => (table[b] > table[a] ? b : a));
}

/** Sotto questa probabilita' la luce resta senza nome: meglio tacere che scrivere "notte" a mezzogiorno. */
const NAMED_LIGHT = 0.4;

/** `embedding` deve essere gia' normalizzato. */
export function describeScene(embedding: Float32Array, tone: Tone): SceneGuess {
  prompts ??= {
    scene: { names: sceneData.scene.names, vectors: base64Halves(sceneData.scene.vectors) },
    light: { names: sceneData.light.names, vectors: base64Halves(sceneData.light.vectors) },
    concept: { names: sceneData.concept.names, vectors: base64Halves(sceneData.concept.vectors) },
  };
  const scene = classify(embedding, prompts.scene, SCENE_KINDS);
  const light = settleLight(classify(embedding, prompts.light, LIGHT_KINDS), tone);
  const { concept } = prompts;
  const has = Object.fromEntries(CONCEPTS.map((name) => [name, classify(embedding, concept, [name, `-${name}`])[name]])) as Record<Concept, number>;
  const topLight = best(light);
  return { scene, light, topScene: best(scene), topLight: light[topLight] >= NAMED_LIGHT ? topLight : null, has };
}

interface Head {
  weights: Float32Array;
  bias: number;
  quantiles: number[];
}

let heads: Record<AttributeKey, Head> | null = null;

/** Unisce le caratteristiche del giudice (768) e di TinyCLIP (512) nell'ordine usato in addestramento. */
export function joinFeatures(judge: Float32Array, clip: Float32Array): Float32Array {
  const joined = new Float32Array(judge.length + clip.length);
  joined.set(judge);
  joined.set(clip, judge.length);
  return joined;
}

export function dot(weights: Float32Array, values: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i] * values[i];
  return sum;
}

/** Posizione (0..1) di un valore fra i quantili equidistanti di un campione. */
export function rankWithin(quantiles: readonly number[], value: number): number {
  const last = quantiles.length - 1;
  if (value <= quantiles[0]) return 0;
  if (value >= quantiles[last]) return 1;
  let i = 0;
  while (quantiles[i + 1] < value) i++;
  const span = quantiles[i + 1] - quantiles[i];
  return (i + (span > 0 ? (value - quantiles[i]) / span : 0)) / last;
}

/** Pagella: per ogni voce, che quota (0..1) delle foto del campione fa peggio di questa. */
export function rateAttributes(features: Float32Array): Record<AttributeKey, number> {
  heads ??= Object.fromEntries(
    ATTRIBUTE_KEYS.map((key) => {
      const { weights, bias, quantiles } = sceneData.heads[key];
      return [key, { weights: base64Halves(weights), bias, quantiles }];
    }),
  ) as Record<AttributeKey, Head>;
  const table = heads;
  return Object.fromEntries(
    ATTRIBUTE_KEYS.map((key) => [key, rankWithin(table[key].quantiles, dot(table[key].weights, features) + table[key].bias)]),
  ) as Record<AttributeKey, number>;
}
