import { base64Halves } from '../half';
import { dot } from '../sceneEncoder';
import judgeData from '../data/judge.json';

export type ScoreVariant = 'live336' | 'live448' | 'capture';

export interface BeautyScore {
  /** Voto 0-10: 6 = foto media del campione, 8 = fra le migliori 10%. */
  score: number;
  /** Quota 0-100 delle foto del campione che fanno peggio. */
  percentile: number;
}

export interface JudgeReading {
  variant: ScoreVariant;
  raw: number;
  /** Voto grezzo a piena risoluzione, solo allo scatto. */
  fullRaw?: number;
  /** Caratteristiche del giudice + TinyCLIP (vedi joinFeatures). */
  features: Float32Array;
}

export const SAMPLE_SIZE = judgeData.sample;

let scoreHead: Float32Array | null = null;
let studentHead: Float32Array | null = null;

function interpolate(x: number, xs: readonly number[], ys: readonly number[]): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) {
      const span = xs[i] - xs[i - 1];
      return span > 0 ? ys[i - 1] + ((x - xs[i - 1]) / span) * (ys[i] - ys[i - 1]) : ys[i];
    }
  }
  return ys[ys.length - 1];
}

const CURVE_X = judgeData.curve.map(([percentile]) => percentile);
const CURVE_Y = judgeData.curve.map(([, points]) => points);

export function scoreFromPercentile(percentile: number): number {
  return interpolate(percentile, CURVE_X, CURVE_Y);
}

/** Valore continuo prima della taratura: utile per confrontare due versioni della stessa foto. */
export function blendedValue(reading: JudgeReading): number {
  const stats = judgeData.variants[reading.variant];
  scoreHead ??= base64Halves(judgeData.scoreHead.weights);
  let z = (reading.raw - stats.raw[0]) / stats.raw[1];
  if (reading.fullRaw !== undefined && 'full' in stats) {
    z = (z + (reading.fullRaw - stats.full[0]) / stats.full[1]) / 2;
  }
  const head = dot(scoreHead, reading.features) + judgeData.scoreHead.bias;
  return (1 - judgeData.headShare) * z + (judgeData.headShare * (head - stats.head[0])) / stats.head[1];
}

export function beautyScore(reading: JudgeReading): BeautyScore {
  const stats = judgeData.variants[reading.variant];
  const percentile = interpolate(blendedValue(reading), stats.quantiles, stats.percentiles);
  return { percentile, score: scoreFromPercentile(percentile) };
}

/** Stima leggera del voto dalla sola TinyCLIP, per i telefoni senza WebGPU. */
export function estimateScore(clip: Float32Array): BeautyScore {
  studentHead ??= base64Halves(judgeData.student.weights);
  const stats = judgeData.variants.student;
  const z = (dot(studentHead, clip) + judgeData.student.bias - stats.raw[0]) / stats.raw[1];
  const percentile = interpolate(z, stats.quantiles, stats.percentiles);
  return { percentile, score: scoreFromPercentile(percentile) };
}
