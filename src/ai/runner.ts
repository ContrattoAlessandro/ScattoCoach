import type { DepthMap } from './depth';
import { depthInput, normalizeDepth } from './depth';
import { decodeFaces, faceInput, FACE_OUTPUTS, type Face } from './faces';
import { PATCH, tokenize, type JudgeTokens, type PositionTable } from './judge/charmTokenizer';
import type { Pixels } from './pixels';
import { clipInput, normalize } from './sceneEncoder';

export type ModelKey = 'judge' | 'scene' | 'faces' | 'depth';

export interface TensorInput {
  data: Float32Array | BigInt64Array;
  dims: readonly number[];
}

export interface TensorOutput {
  data: Float32Array;
  dims: readonly number[];
}

/** Chi esegue davvero i modelli: onnxruntime nel worker, oppure Node durante lo sviluppo. */
export interface Runner {
  run(model: ModelKey, feeds: Record<string, TensorInput>, fetches: readonly string[]): Promise<Record<string, TensorOutput>>;
}

export interface JudgeOutput {
  raw: number;
  features: Float32Array;
}

/** Dove guarda il giudice, tassello per tassello (solo immagini a scala singola, lato <= 448). */
export interface JudgeGaze {
  rows: number;
  cols: number;
  /** [rows * cols, dim] */
  tokens: Float32Array;
  dim: number;
  /** [rows * cols] */
  attention: Float32Array;
}

const PATCH_DIMS = [3, 14, 14] as const;

/** Le immagini devono avere le stesse dimensioni: vengono giudicate in un colpo solo. */
export async function runJudge(runner: Runner, positions: PositionTable, images: readonly Pixels[]): Promise<JudgeOutput[]> {
  const tokens = images.map((image) => tokenize(image, positions));
  const { count } = tokens[0];
  if (tokens.some((t) => t.count !== count)) throw new Error('Immagini di dimensioni diverse nello stesso gruppo');
  const join = <T extends Float32Array | BigInt64Array>(pick: (t: JudgeTokens) => T, make: (n: number) => T): T => {
    if (tokens.length === 1) return pick(tokens[0]);
    const all = make(tokens.reduce((n, t) => n + pick(t).length, 0));
    let at = 0;
    for (const t of tokens) {
      (all.set as (a: T, o: number) => void)(pick(t), at);
      at += pick(t).length;
    }
    return all;
  };
  const batch = tokens.length;
  const out = await runner.run(
    'judge',
    {
      patches: { data: join((t) => t.patches, (n) => new Float32Array(n)), dims: [batch, count, ...PATCH_DIMS] },
      pos_embed: { data: join((t) => t.posEmbed, (n) => new Float32Array(n)), dims: [batch, count, positions.dim] },
      scale_ids: { data: join((t) => t.scaleIds, (n) => new BigInt64Array(n)), dims: [batch, count] },
    },
    ['score', 'features'],
  );
  const size = out.features.data.length / batch;
  return tokens.map((_, i) => ({
    raw: out.score.data[i],
    features: out.features.data.slice(i * size, (i + 1) * size),
  }));
}

/** Come runJudge su una sola immagine, ma restituisce anche dove il giudice ha guardato. */
export async function runJudgeWithGaze(
  runner: Runner,
  positions: PositionTable,
  image: Pixels,
): Promise<JudgeOutput & { gaze: JudgeGaze }> {
  const tokens = tokenize(image, positions);
  const rows = Math.ceil(image.height / PATCH);
  const cols = Math.ceil(image.width / PATCH);
  if (tokens.count !== rows * cols + 1) throw new Error('Immagine troppo grande per la mappa di attenzione');
  const out = await runner.run(
    'judge',
    {
      patches: { data: tokens.patches, dims: [1, tokens.count, ...PATCH_DIMS] },
      pos_embed: { data: tokens.posEmbed, dims: [1, tokens.count, positions.dim] },
      scale_ids: { data: tokens.scaleIds, dims: [1, tokens.count] },
    },
    ['score', 'features', 'tokens', 'attention'],
  );
  const dim = out.tokens.data.length / tokens.count;
  return {
    raw: out.score.data[0],
    features: out.features.data,
    gaze: { rows, cols, dim, tokens: out.tokens.data.subarray(dim), attention: out.attention.data.subarray(1) },
  };
}

/** Descrizione TinyCLIP della foto, gia' normalizzata. */
export async function runScene(runner: Runner, image: Pixels): Promise<Float32Array> {
  const out = await runner.run('scene', { pixel_values: { data: clipInput(image), dims: [1, 3, 224, 224] } }, ['image_embeds']);
  return normalize(out.image_embeds.data);
}

export async function runFaces(runner: Runner, image: Pixels, side: number): Promise<Face[]> {
  const input = faceInput(image, side);
  const out = await runner.run('faces', { input: { data: input.data, dims: [1, 3, input.height, input.width] } }, FACE_OUTPUTS);
  return decodeFaces(Object.fromEntries(FACE_OUTPUTS.map((name) => [name, out[name].data])), input);
}

export async function runDepth(runner: Runner, image: Pixels, side: number): Promise<DepthMap> {
  const input = depthInput(image, side);
  const out = await runner.run(
    'depth',
    { pixel_values: { data: input.data, dims: [1, 3, input.height, input.width] } },
    ['predicted_depth'],
  );
  const { data, dims } = out.predicted_depth;
  return normalizeDepth(data, dims[dims.length - 1], dims[dims.length - 2]);
}
