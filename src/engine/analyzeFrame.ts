import type {
  CoachingTip,
  LocalAnalysisResult,
  MetricKey,
  PhotoMode,
} from '../types/analysis';
import { analyzeColor } from './color';
import { analyzeComposition } from './composition';
import { analyzeExposure } from './exposure';
import { analyzeHorizon } from './horizon';
import { clamp, prepareFrameBuffers, round1 } from './imageUtils';
import { analyzeSharpness } from './sharpness';

const MODE_WEIGHTS: Record<PhotoMode, Record<MetricKey, number>> = {
  auto: {
    composition: 0.28,
    exposure: 0.25,
    sharpness: 0.22,
    color: 0.13,
    horizon: 0.12,
  },
  portrait: {
    composition: 0.26,
    exposure: 0.28,
    sharpness: 0.26,
    color: 0.12,
    horizon: 0.08,
  },
  landscape: {
    composition: 0.25,
    exposure: 0.24,
    sharpness: 0.18,
    color: 0.13,
    horizon: 0.2,
  },
  food: {
    composition: 0.28,
    exposure: 0.25,
    sharpness: 0.22,
    color: 0.19,
    horizon: 0.06,
  },
  architecture: {
    composition: 0.3,
    exposure: 0.19,
    sharpness: 0.19,
    color: 0.1,
    horizon: 0.22,
  },
};

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export function getVerdictFromScore(score: number): string {
  if (score >= 8.5) return 'Scatto eccellente!';
  if (score >= 7.5) return 'Bella foto, ben bilanciata';
  if (score >= 6.2) return 'Buona base, facilmente migliorabile';
  if (score >= 4.8) return 'Qualche difetto da correggere';
  return 'Inquadratura da rifare';
}

export interface AnalyzeFrameOptions {
  mode?: PhotoMode;
  gyroTiltDegrees?: number | null;
  stabilityScore?: number;
}

export function analyzeFrame(
  imageData: ImageData,
  options: AnalyzeFrameOptions = {},
): LocalAnalysisResult {
  const mode = options.mode ?? 'auto';
  const gyroTiltDegrees = options.gyroTiltDegrees ?? null;
  const stabilityScore = options.stabilityScore ?? 1;

  const buffers = prepareFrameBuffers(imageData);

  const exposure = analyzeExposure(buffers, mode);
  const sharpness = analyzeSharpness(buffers, mode, stabilityScore);
  const composition = analyzeComposition(buffers, mode);
  const color = analyzeColor(buffers, mode);
  const horizon = analyzeHorizon(buffers, mode, gyroTiltDegrees);

  const metrics = {
    composition: composition.metric,
    exposure: exposure.metric,
    sharpness: sharpness.metric,
    color: color.metric,
    horizon: horizon.metric,
  };

  const weights = MODE_WEIGHTS[mode];
  let weighted =
    metrics.composition.score * weights.composition +
    metrics.exposure.score * weights.exposure +
    metrics.sharpness.score * weights.sharpness +
    metrics.color.score * weights.color +
    metrics.horizon.score * weights.horizon;

  // Guardrail: a severe failure (e.g. pitch black or completely blurry) caps overall score
  const minCritical = Math.min(metrics.exposure.score, metrics.sharpness.score);
  if (minCritical < 3.5) {
    weighted = Math.min(weighted, minCritical + 2.2);
  }

  const overallScore = round1(clamp(weighted, 1, 10));

  const tips: CoachingTip[] = [
    ...sharpness.tips,
    ...exposure.tips,
    ...horizon.tips,
    ...composition.tips,
    ...color.tips,
  ].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);

  const strengths = [
    composition.strength,
    exposure.strength,
    sharpness.strength,
    color.strength,
    horizon.strength,
  ].filter((item): item is string => Boolean(item));

  const hasHighPriorityTip = tips.some((t) => t.priority === 'high');
  const isSweetSpot = overallScore >= 7.7 && stabilityScore >= 0.72 && !hasHighPriorityTip;

  return {
    overallScore,
    verdict: getVerdictFromScore(overallScore),
    mode,
    metrics,
    histogram: exposure.histogram,
    focalPoint: composition.focalPoint,
    tiltDegrees: horizon.tiltDegrees,
    tiltSource: horizon.source,
    stabilityScore: round1(stabilityScore * 100) / 100,
    isSweetSpot,
    strengths,
    tips,
  };
}
