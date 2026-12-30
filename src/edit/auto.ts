import type { Pixels } from '../ai/pixels';
import { visualTilt } from '../scene/tilt';
import type { Box, SceneReading } from '../scene/types';
import { thePercent } from '../utils/italian';
import { renderEdit, type EditMaps } from './render';
import { NEUTRAL, type ColorEdit, type DepthEdit, type EditItem, type EditPlan, type EditRecipe, type LightEdit } from './types';

export interface AutoInput {
  /** Foto con lato lungo di circa 1024 px. */
  image: Pixels;
  maps: EditMaps;
  scene: SceneReading;
  /** Voto 0-10 del giudice; le immagini di un gruppo hanno le stesse dimensioni. */
  evaluate(images: Pixels[]): Promise<number[]>;
  onProgress?(done: number, total: number, label: string): void;
}

const SIDE = 448;
const CROP_SIDE = 336;
const GROUP = 4;
/** Guadagni minimi: sotto questa soglia una modifica non vale il rischio. */
const MIN_GAIN = { straighten: 0, crop: 0.18, light: 0.08, color: 0.08, depth: 0.08 } as const;

interface Candidate<T> {
  value: T;
  recipe: EditRecipe;
}

const RATIOS: { label: string; ratio: number }[] = [
  { label: '4:5', ratio: 4 / 5 },
  { label: '1:1', ratio: 1 },
  { label: '5:4', ratio: 5 / 4 },
  { label: '3:4', ratio: 3 / 4 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
];

export interface CropCandidate {
  box: Box;
  label: string;
  /** Preferenza compositiva, usata solo per scegliere quali mostrare al giudice. */
  merit: number;
}

/** Quanto deve valere un ritaglio in piu' per ogni pezzo di foto buttato: oltre un terzo costa caro. */
export function cropCost(box: Box): number {
  const removed = 1 - box.width * box.height;
  return removed * 0.35 + Math.max(0, removed - 0.3) * 0.9;
}

const inside = (box: Box, x: number, y: number) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

/** Ritagli che non tagliano volti ne' soggetto, ordinati per senso compositivo. */
export function cropCandidates(scene: SceneReading, limit = 20): CropCandidate[] {
  const { aspect, subject, faces } = scene;
  // Zone che devono restare intere: teste con capelli e mento.
  const heads = faces
    .filter((f) => f.height > 0.05)
    .map((f) => ({ x: f.x - f.width * 0.22, y: f.y - f.height * 0.34, width: f.width * 1.44, height: f.height * 1.62 }))
    .map((b) => {
      const x = Math.max(0, b.x);
      const y = Math.max(0, b.y);
      return { x, y, width: Math.min(1, b.x + b.width) - x, height: Math.min(1, b.y + b.height) - y };
    });
  const clear = subject && subject.clarity > 0.45;
  const focus = subject?.focus ?? { x: 0.5, y: 0.5 };
  const cells: [number, number][] = [];
  if (clear) {
    for (let i = 0; i < subject.mask.length; i++) {
      if (subject.mask[i]) cells.push([((i % subject.cols) + 0.5) / subject.cols, (Math.floor(i / subject.cols) + 0.5) / subject.rows]);
    }
  }
  const people = heads.length > 0;
  const minKept = !clear ? 0 : people ? 0.72 : subject.area > 0.45 ? 0.72 : 0.94;
  const yaw = people ? faces[0].yaw : 0;

  const found: CropCandidate[] = [];
  const shapes = [{ label: 'originale', ratio: aspect }, ...RATIOS.filter((r) => Math.abs(r.ratio - aspect) / aspect > 0.07 && Math.max(r.ratio, aspect) / Math.min(r.ratio, aspect) < 1.9)];
  for (const { label, ratio } of shapes) {
    const fullWidth = Math.min(1, ratio / aspect);
    const fullHeight = Math.min(1, aspect / ratio);
    for (const zoom of [1, 0.9, 0.8, 0.7, 0.62]) {
      const width = fullWidth * zoom;
      const height = fullHeight * zoom;
      if (width * height < 0.36 || (label === 'originale' && zoom === 1)) continue;
      const xs = new Set<number>();
      const ys = new Set<number>();
      for (const anchor of [1 / 3, 0.5, 2 / 3]) {
        xs.add(focus.x - width * anchor);
        ys.add(focus.y - height * anchor);
      }
      for (const anchor of [0, 0.5, 1]) {
        xs.add((1 - width) * anchor);
        ys.add((1 - height) * anchor);
      }
      for (const rawX of xs) {
        for (const rawY of ys) {
          const box = { x: Math.min(1 - width, Math.max(0, rawX)), y: Math.min(1 - height, Math.max(0, rawY)), width, height };
          if (found.some((f) => f.label === label && Math.abs(f.box.width - width) < 0.01 && Math.abs(f.box.x - box.x) < 0.035 && Math.abs(f.box.y - box.y) < 0.035)) continue;
          const whole = heads.every((h) => h.x >= box.x - 0.005 && h.y >= box.y - 0.005 && h.x + h.width <= box.x + box.width + 0.005 && h.y + h.height <= box.y + box.height + 0.005);
          if (!whole) continue;
          const kept = cells.length ? cells.filter(([x, y]) => inside(box, x, y)).length / cells.length : 1;
          if (kept < minKept) continue;
          const u = (focus.x - box.x) / width;
          const v = (focus.y - box.y) / height;
          const third = Math.min(Math.abs(u - 1 / 3), Math.abs(u - 2 / 3), Math.abs(u - 0.5) + 0.04);
          const thirdY = Math.min(Math.abs(v - 1 / 3), Math.abs(v - 2 / 3), Math.abs(v - 0.5) + 0.06);
          // Lo spazio va davanti allo sguardo.
          const look = Math.abs(yaw) > 0.25 ? Math.sign(yaw) * (0.5 - u) * 0.6 : 0;
          const merit = (clear ? 1 - (third + thirdY) * 1.6 : 0.4) + look + (width * height) * 0.55 + (label === 'originale' ? 0.12 : 0) + kept * 0.3;
          found.push({ box, label, merit });
        }
      }
    }
  }
  found.sort((a, b) => b.merit - a.merit);
  // Varieta': non piu' di quattro proposte per formato.
  const perLabel = new Map<string, number>();
  return found.filter((c) => {
    const used = perLabel.get(c.label) ?? 0;
    perLabel.set(c.label, used + 1);
    return used < (c.label === 'originale' ? 7 : 4);
  }).slice(0, limit);
}

/** Dominante di colore delle zone quasi neutre (a verde-magenta, b blu-giallo, in Lab). */
export function colorCast(image: Pixels): { a: number; b: number } {
  let a = 0;
  let b = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((image.width * image.height) / 20000)));
  for (let y = 0; y < image.height; y += step) {
    for (let x = 0; x < image.width; x += step) {
      const p = (y * image.width + x) * 4;
      const r = image.data[p] / 255;
      const g = image.data[p + 1] / 255;
      const bl = image.data[p + 2] / 255;
      const max = Math.max(r, g, bl);
      const min = Math.min(r, g, bl);
      if (max < 0.18 || max > 0.96 || (max - min) / max > 0.3) continue;
      a += r - g;
      b += (r + g) / 2 - bl;
      count++;
    }
  }
  const share = count / ((image.width * image.height) / (step * step));
  return share > 0.12 ? { a: a / count, b: b / count } : { a: 0, b: 0 };
}

function lightOptions(scene: SceneReading): LightEdit[] {
  const { meanL, clippedHigh } = scene.light;
  const lift = Math.max(-0.35, Math.min(0.55, (52 - meanL) / 42));
  const save = clippedHigh > 0.01 ? 0.55 : 0.3;
  return [
    { exposure: lift, contrast: 0.28, shadows: 0.15, highlights: save },
    { exposure: lift * 0.5, contrast: 0.5, shadows: 0.1, highlights: 0.2 },
    { exposure: 0, contrast: 0.22, shadows: 0.5, highlights: save },
    { exposure: -0.25, contrast: 0.36, shadows: 0.2, highlights: 0.15 },
    { exposure: 0.25, contrast: 0.24, shadows: 0.2, highlights: save },
    { exposure: 0, contrast: 0.4, shadows: 0.3, highlights: 0.7 },
    { exposure: 0, contrast: 0.7, shadows: 0.25, highlights: 0.25 },
    { exposure: -0.12, contrast: -0.2, shadows: 0.1, highlights: 0.2 },
  ];
}

function colorOptions(cast: { a: number; b: number }): ColorEdit[] {
  const limit = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  const neutral = { warmth: limit(-cast.b * 3.2, 0.5), tint: limit(-cast.a * 3.5, 0.5) };
  const options: ColorEdit[] = [
    { warmth: 0, tint: 0, vibrance: 0.28, split: 0 },
    { warmth: 0.22, tint: 0, vibrance: 0.15, split: 0 },
    { warmth: -0.2, tint: 0, vibrance: 0.12, split: 0 },
    { warmth: 0, tint: 0, vibrance: 0, split: 0.5 },
    { warmth: 0.08, tint: 0, vibrance: 0.22, split: 0.5 },
    { warmth: 0, tint: 0, vibrance: -0.22, split: 0.35 },
  ];
  if (Math.abs(neutral.warmth) > 0.08 || Math.abs(neutral.tint) > 0.08) {
    options.push({ ...neutral, vibrance: 0.1, split: 0 }, { warmth: neutral.warmth * 0.6, tint: neutral.tint * 0.6, vibrance: 0.2, split: 0.3 });
  }
  return options;
}

function depthOptions(scene: SceneReading): DepthEdit[] {
  const { subject } = scene;
  if (subject && subject.clarity > 0.45 && subject.area < 0.7 && subject.separation > 0.12) {
    // Sfocare ha senso solo se lo sfondo e' davvero dietro e non e' gia' morbido.
    const blur = subject.separation > 0.3 && subject.clarity > 0.55 && scene.attributes.depth < 0.62 ? 1 : 0;
    return [
      { darken: 0.32, soften: 0, cool: 0.25, crisp: 0.4, relight: 0 },
      { darken: 0.2, soften: 0.45 * blur, cool: 0.12, crisp: 0.35, relight: 0.2 },
      { darken: 0.1, soften: 0, cool: 0.1, crisp: 0.35, relight: 0.55 },
      { darken: 0.42, soften: 0.35 * blur, cool: 0.3, crisp: 0.5, relight: 0.35 },
      { darken: 0.5, soften: 0, cool: 0.12, crisp: 0.25, relight: 0.15 },
    ];
  }
  return [
    { darken: -0.1, soften: 0, cool: 0.4, crisp: 0.5, relight: 0.15 },
    { darken: 0, soften: 0, cool: 0.15, crisp: 0.7, relight: 0.2 },
    { darken: 0.12, soften: 0, cool: 0.2, crisp: 0.5, relight: 0.5 },
    { darken: 0.25, soften: 0, cool: 0.3, crisp: 0.45, relight: 0.3 },
  ];
}

const italian = (value: number, digits = 1) => value.toFixed(digits).replace('.', ',');

function describeCrop(crop: CropCandidate, scene: SceneReading): Pick<EditItem, 'title' | 'reason'> {
  const focus = scene.subject?.focus;
  let place = 'l’inquadratura è più raccolta';
  const filled = scene.subject ? scene.subject.area / (crop.box.width * crop.box.height) : 0;
  if (filled > 0.36 && scene.subject!.clarity > 0.45) place = 'il soggetto riempie l’inquadratura';
  else if (focus && scene.subject!.clarity > 0.45) {
    const u = (focus.x - crop.box.x) / crop.box.width;
    place = Math.abs(u - 0.5) < 0.09 ? 'il soggetto resta al centro e pesa di più' : `il soggetto cade verso il terzo ${u < 0.5 ? 'sinistro' : 'destro'}`;
  }
  return {
    title: crop.label === 'originale' ? 'Ritaglio più stretto' : `Ritaglio ${crop.label}`,
    reason: `Toglie ${thePercent(1 - crop.box.width * crop.box.height)} dai bordi: ${place}.`,
  };
}

function describeLight(light: LightEdit): Pick<EditItem, 'title' | 'reason'> {
  const parts: string[] = [];
  if (light.exposure > 0.08) parts.push('più luminosa');
  if (light.exposure < -0.08) parts.push('più scura');
  if (light.shadows > 0.28) parts.push('ombre aperte');
  if (light.highlights > 0.38) parts.push('luci recuperate');
  if (light.contrast > 0.32) parts.push('più contrasto');
  if (light.contrast < -0.05) parts.push('toni più morbidi');
  return { title: 'Luce', reason: `${(parts.length ? parts : ['toni riequilibrati']).join(', ')}.`.replace(/^./, (c) => c.toUpperCase()) };
}

function describeColor(color: ColorEdit): Pick<EditItem, 'title' | 'reason'> {
  const parts: string[] = [];
  if (color.warmth > 0.06) parts.push('più calda');
  if (color.warmth < -0.06) parts.push('più fredda');
  if (Math.abs(color.tint) > 0.08) parts.push('dominante corretta');
  if (color.vibrance > 0.1) parts.push('colori più vivi');
  if (color.vibrance < -0.1) parts.push('colori più sobri');
  if (color.split > 0.2) parts.push('luci calde e ombre fredde');
  return { title: 'Colore', reason: `${(parts.length ? parts : ['tinte riequilibrate']).join(', ')}.`.replace(/^./, (c) => c.toUpperCase()) };
}

function describeDepth(depth: DepthEdit): Pick<EditItem, 'title' | 'reason'> {
  const parts: string[] = [];
  if (depth.darken > 0.08) parts.push('sfondo più scuro');
  const cool = depth.cool > 0.12;
  if (depth.darken < -0.03) parts.push(cool ? 'lontananza più chiara e fredda' : 'lontananza più chiara');
  else if (cool) parts.push(parts.length ? 'e freddo' : 'sfondo più freddo');
  if (depth.soften > 0.05) parts.push('leggermente sfocato');
  if (depth.crisp > 0.2) parts.push('primo piano più inciso');
  if (depth.relight > 0.18) parts.push('volumi modellati dalla luce');
  const text = parts.join(', ').replace(', e freddo', ' e freddo');
  return { title: 'Profondità', reason: `${text}.`.replace(/^./, (c) => c.toUpperCase()) };
}

const multiply = <T extends object>(values: T, k: number): T =>
  Object.fromEntries(Object.entries(values).map(([name, v]) => [name, (v as number) * k])) as T;

/**
 * Prova le modifiche una famiglia alla volta e tiene solo quelle che il giudice preferisce.
 * L'ordine conta: prima la geometria, poi luce, colore e profondita'.
 */
export async function planEdits({ image, maps, scene, evaluate, onProgress }: AutoInput): Promise<EditPlan> {
  const crops = cropCandidates(scene);
  const lights = lightOptions(scene);
  const depths = depthOptions(scene);
  let colorCount = 8;
  const total = () => 2 + crops.length + lights.length + colorCount + depths.length + 8;
  let tried = 0;
  const items: EditItem[] = [];
  let recipe: EditRecipe = NEUTRAL;

  const judge = async (recipes: EditRecipe[], side: number, label: string): Promise<number[]> => {
    const scores = new Array<number>(recipes.length);
    const groups = new Map<string, { index: number; image: Pixels }[]>();
    recipes.forEach((r, index) => {
      const rendered = renderEdit(image, maps, r, side);
      const key = `${rendered.width}x${rendered.height}`;
      groups.set(key, [...(groups.get(key) ?? []), { index, image: rendered }]);
    });
    for (const members of groups.values()) {
      for (let i = 0; i < members.length; i += GROUP) {
        const part = members.slice(i, i + GROUP);
        const values = await evaluate(part.map((m) => m.image));
        part.forEach((m, k) => (scores[m.index] = values[k]));
        tried += part.length;
        onProgress?.(Math.min(tried, total()), total(), label);
      }
    }
    return scores;
  };
  const bestOf = (scores: number[]) => scores.reduce((best, v, i) => (v > scores[best] ? i : best), 0);

  let [score] = await judge([recipe], SIDE, 'Guardo la foto');
  const before = score;

  const tilt = visualTilt(scene.lines);
  if (tilt.confidence > 0.45 && Math.abs(tilt.degrees) >= 0.7 && Math.abs(tilt.degrees) <= 8) {
    const straight = { ...recipe, rotate: -tilt.degrees };
    const [value] = await judge([straight], SIDE, 'Controllo le linee');
    if (value - score > MIN_GAIN.straighten) {
      items.push({
        id: 'straighten', title: `Raddrizza di ${italian(Math.abs(tilt.degrees))}°`,
        reason: `Le linee pendono verso ${tilt.degrees > 0 ? 'destra' : 'sinistra'}.`, gain: value - score,
      });
      recipe = straight;
      score = value;
    }
  }

  if (crops.length) {
    const quick = await judge([recipe, ...crops.map((c) => ({ ...recipe, crop: c.box }))], CROP_SIDE, 'Provo i ritagli');
    // A parita' di voto vince chi taglia meno.
    const net = quick.slice(1).map((v, i) => v - quick[0] - cropCost(crops[i].box));
    const finalists = net.map((_, i) => i).sort((a, b) => net[b] - net[a]).slice(0, 3).filter((i) => net[i] > 0);
    if (finalists.length) {
      const fine = await judge(finalists.map((i) => ({ ...recipe, crop: crops[i].box })), SIDE, 'Confronto i ritagli migliori');
      const w = bestOf(fine.map((v, k) => v - cropCost(crops[finalists[k]].box)));
      const chosen = crops[finalists[w]];
      if (fine[w] - score >= Math.max(MIN_GAIN.crop, cropCost(chosen.box) + 0.08)) {
        items.push({ id: 'crop', ...describeCrop(chosen, scene), gain: fine[w] - score });
        recipe = { ...recipe, crop: chosen.box };
        score = fine[w];
      }
    }
  }

  /** Sceglie l'opzione migliore, poi cerca la dose giusta. */
  const improve = async <T extends object>(options: T[], apply: (value: T) => EditRecipe, minimum: number, label: string): Promise<Candidate<T> & { gain: number } | null> => {
    const scores = await judge(options.map(apply), SIDE, label);
    const i = bestOf(scores);
    if (scores[i] - score < minimum * 0.4) return null;
    const doses = [0.6, 1.3];
    const dosed = await judge(doses.map((k) => apply(multiply(options[i], k))), SIDE, label);
    const all = [{ value: options[i], score: scores[i] }, ...doses.map((k, j) => ({ value: multiply(options[i], k), score: dosed[j] }))];
    // La dose forte deve valere chiaramente di piu', altrimenti meglio la mano leggera.
    all[2].score -= 0.06;
    const top = all.reduce((a, b) => (b.score > a.score ? b : a));
    const gain = (top === all[2] ? top.score + 0.06 : top.score) - score;
    return gain >= minimum ? { value: top.value, recipe: apply(top.value), gain } : null;
  };

  const light = await improve(lights, (value) => ({ ...recipe, light: value }), MIN_GAIN.light, 'Bilancio la luce');
  if (light) {
    items.push({ id: 'light', ...describeLight(light.value), gain: light.gain });
    recipe = light.recipe;
    score += light.gain;
  }
  const colors = colorOptions(colorCast(image));
  colorCount = colors.length;
  const color = await improve(colors, (value) => ({ ...recipe, color: value }), MIN_GAIN.color, 'Provo i colori');
  if (color) {
    items.push({ id: 'color', ...describeColor(color.value), gain: color.gain });
    recipe = color.recipe;
    score += color.gain;
  }
  const depth = await improve(depths, (value) => ({ ...recipe, depth: value }), MIN_GAIN.depth, 'Costruisco la profondità');
  if (depth) {
    items.push({ id: 'depth', ...describeDepth(depth.value), gain: depth.gain });
    recipe = depth.recipe;
    score += depth.gain;
  }
  onProgress?.(total(), total(), 'Fatto');
  return { recipe, items, before, after: score, tried };
}
