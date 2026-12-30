import type { Box } from '../scene/types';

export interface LightEdit {
  /** Stop di esposizione. */
  exposure: number;
  /** 0..1: curva a S. */
  contrast: number;
  /** 0..1: apre le ombre. */
  shadows: number;
  /** 0..1: recupera le luci. */
  highlights: number;
}

export interface ColorEdit {
  /** -1 fredda .. +1 calda. */
  warmth: number;
  /** -1 verde .. +1 magenta. */
  tint: number;
  /** -0.5 .. +0.6: satura soprattutto i colori spenti. */
  vibrance: number;
  /** 0..1: luci calde e ombre fredde. */
  split: number;
}

export interface DepthEdit {
  /** 0..1: scurisce cio' che sta dietro. Negativo = lo schiarisce (foschia dei paesaggi). */
  darken: number;
  /** 0..1: sfoca lo sfondo. */
  soften: number;
  /** 0..1: raffredda lo sfondo. */
  cool: number;
  /** 0..1: incide il primo piano. */
  crisp: number;
  /** 0..1: rinforza la luce sui volumi. */
  relight: number;
}

export interface EditRecipe {
  /** Gradi, positivo = l'immagine ruota in senso orario. */
  rotate: number;
  /** Zona tenuta, 0..1 dentro l'immagine gia' raddrizzata e rifilata. */
  crop: Box | null;
  light: LightEdit;
  color: ColorEdit;
  depth: DepthEdit;
}

export const NEUTRAL: EditRecipe = {
  rotate: 0,
  crop: null,
  light: { exposure: 0, contrast: 0, shadows: 0, highlights: 0 },
  color: { warmth: 0, tint: 0, vibrance: 0, split: 0 },
  depth: { darken: 0, soften: 0, cool: 0, crisp: 0, relight: 0 },
};

export type EditItemId = 'straighten' | 'crop' | 'light' | 'color' | 'depth';

export interface EditItem {
  id: EditItemId;
  title: string;
  reason: string;
  /** Punti di voto guadagnati secondo il giudice, nell'ordine in cui le modifiche si applicano. */
  gain: number;
}

export interface EditPlan {
  recipe: EditRecipe;
  items: EditItem[];
  before: number;
  after: number;
  /** Versioni provate dal giudice. */
  tried: number;
}

export type EditAmounts = Partial<Record<EditItemId, number>>;

const scale = <T extends object>(values: T, amount: number): T =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, (v as number) * amount])) as T;

/** Ricetta con ogni voce spenta (0), piena (1) o a meta' strada; il ritaglio e' tutto o niente. */
export function withAmounts(recipe: EditRecipe, amounts: EditAmounts): EditRecipe {
  const of = (id: EditItemId) => amounts[id] ?? 0;
  return {
    rotate: of('straighten') > 0 ? recipe.rotate : 0,
    crop: of('crop') > 0 ? recipe.crop : null,
    light: scale(recipe.light, of('light')),
    color: scale(recipe.color, of('color')),
    depth: scale(recipe.depth, of('depth')),
  };
}

export function isNeutral(recipe: EditRecipe): boolean {
  const flat = (values: object) => Object.values(values).every((v) => Math.abs(v as number) < 1e-6);
  return Math.abs(recipe.rotate) < 1e-6 && recipe.crop === null && flat(recipe.light) && flat(recipe.color) && flat(recipe.depth);
}
