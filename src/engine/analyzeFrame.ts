import type {
  CoachingTip,
  LocalAnalysisResult,
  LocalDiagnostics,
  MetricKey,
  PhotoMode,
} from '../types/analysis';
import { analyzeColor } from './color';
import { analyzeComposition } from './composition';
import { analyzeExposure } from './exposure';
import { analyzeHorizon } from './horizon';
import { clamp, prepareFrameBuffers, round1, type FrameBuffers } from './imageUtils';
import { extractSaliencyAndSubject } from './saliency';
import { analyzeSharpness } from './sharpness';

const MODE_WEIGHTS: Record<PhotoMode, Record<MetricKey, number>> = {
  auto: {
    composition: 0.34,
    exposure: 0.25,
    sharpness: 0.2,
    color: 0.13,
    horizon: 0.08,
  },
  portrait: {
    composition: 0.3,
    exposure: 0.28,
    sharpness: 0.24,
    color: 0.12,
    horizon: 0.06,
  },
  landscape: {
    composition: 0.28,
    exposure: 0.25,
    sharpness: 0.16,
    color: 0.13,
    horizon: 0.18,
  },
  food: {
    composition: 0.31,
    exposure: 0.24,
    sharpness: 0.2,
    color: 0.2,
    horizon: 0.05,
  },
  architecture: {
    composition: 0.32,
    exposure: 0.18,
    sharpness: 0.16,
    color: 0.1,
    horizon: 0.24,
  },
};

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export function getVerdictFromScore(score: number): string {
  if (score >= 8.3) return 'Ottima tecnica e composizione';
  if (score >= 7.3) return 'Buona base tecnica';
  if (score >= 6.0) return 'Discreta, migliorabile prima di scattare';
  if (score >= 4.6) return 'Diversi difetti da correggere';
  return 'Scatto debole — conviene rifarla';
}

export interface AnalyzeFrameOptions {
  mode?: PhotoMode;
  gyroTiltDegrees?: number | null;
  stabilityScore?: number;
  /** Optional precomputed frame buffers (avoids duplicate work in live viewfinder loop) */
  buffers?: FrameBuffers;
  /** Optional native/display resolution ImageData (e.g. 1280px) for accurate capture sharpness */
  highResImageData?: ImageData;
}

export function analyzeFrame(
  imageData: ImageData,
  options: AnalyzeFrameOptions = {},
): LocalAnalysisResult {
  const mode = options.mode ?? 'auto';
  const gyroTiltDegrees = options.gyroTiltDegrees ?? null;
  const stabilityScore = options.stabilityScore ?? 1;

  const buffers = options.buffers ?? prepareFrameBuffers(imageData);
  const subjectMap = extractSaliencyAndSubject(buffers);

  const exposure = analyzeExposure(buffers, mode, subjectMap);
  const sharpness = analyzeSharpness(
    buffers,
    mode,
    stabilityScore,
    subjectMap,
    options.highResImageData,
  );
  const composition = analyzeComposition(buffers, mode, subjectMap);
  const color = analyzeColor(buffers, mode, subjectMap);
  const horizon = analyzeHorizon(buffers, mode, gyroTiltDegrees);

  const metrics = {
    composition: composition.metric,
    exposure: exposure.metric,
    sharpness: sharpness.metric,
    color: color.metric,
    horizon: horizon.metric,
  };

  // Redistribute horizon weight proportionally when horizon is unverified (no gyro + no strong lines)
  const baseWeights = MODE_WEIGHTS[mode];
  const effectiveWeights: Record<MetricKey, number> = { ...baseWeights };
  if (!horizon.verified) {
    const nonHorizonSum = Math.max(0.01, 1 - baseWeights.horizon);
    effectiveWeights.horizon = 0;
    effectiveWeights.composition = baseWeights.composition / nonHorizonSum;
    effectiveWeights.exposure = baseWeights.exposure / nonHorizonSum;
    effectiveWeights.sharpness = baseWeights.sharpness / nonHorizonSum;
    effectiveWeights.color = baseWeights.color / nonHorizonSum;
  }

  const keys: MetricKey[] = ['composition', 'exposure', 'sharpness', 'color', 'horizon'];

  // Non-linear weakest-link blend: 65% weighted arithmetic mean + 35% generalized power mean (p = -1.5)
  let arithmetic = 0;
  let invPowerSum = 0;
  for (const k of keys) {
    const w = effectiveWeights[k];
    if (w <= 0) continue;
    const s = Math.max(1, metrics[k].score);
    arithmetic += w * s;
    invPowerSum += w * Math.pow(s, -1.5);
  }
  const powerMean = invPowerSum > 0 ? Math.pow(invPowerSum, -1 / 1.5) : arithmetic;
  let combined = arithmetic * 0.65 + powerMean * 0.35;

  // Strict bottleneck cap: one critical flaw cannot be rescued by the remaining metrics
  const criticalScores = [
    metrics.composition.score,
    metrics.exposure.score,
    metrics.sharpness.score,
  ];
  if (horizon.verified && metrics.horizon.score < 5.5) {
    criticalScores.push(metrics.horizon.score);
  }
  if (metrics.color.score < 4.6) {
    criticalScores.push(metrics.color.score);
  }

  const worstCore = Math.min(...criticalScores);
  if (worstCore < 5.5) {
    combined = Math.min(combined, worstCore + 1.3);
  }

  const tips: CoachingTip[] = [
    ...sharpness.tips,
    ...exposure.tips,
    ...horizon.tips,
    ...composition.tips,
    ...color.tips,
  ].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);

  // Multi-defect compound penalty when multiple categories fail together
  let weakCount = 0;
  for (const k of keys) {
    if (k === 'horizon' && !horizon.verified) continue;
    if (metrics[k].score < 5.8) weakCount++;
  }
  if (weakCount >= 2) {
    combined -= (weakCount - 1) * 0.35;
  }

  const highPriorityCount = tips.filter((t) => t.priority === 'high').length;
  if (highPriorityCount >= 2) {
    combined -= 0.4;
  }

  const overallScore = round1(clamp(combined, 1, 9.2));

  const strengths = [
    composition.strength,
    exposure.strength,
    sharpness.strength,
    color.strength,
    horizon.strength,
  ].filter((item): item is string => Boolean(item));

  const hasBlockingTip = tips.some((t) => t.priority === 'high' || t.priority === 'medium');
  const minCore = Math.min(
    metrics.composition.score,
    metrics.exposure.score,
    metrics.sharpness.score,
  );
  const isSweetSpot =
    overallScore >= 7.6 &&
    stabilityScore >= 0.75 &&
    minCore >= 6.8 &&
    !hasBlockingTip;

  const effectiveNoise = Math.max(buffers.noiseSigma, sharpness.noiseSigma);
  const diagnostics: LocalDiagnostics = {
    clutterLevel: composition.clutterLevel,
    subjectDetected: composition.hasClearSubject,
    noiseLevel: effectiveNoise > 8.5 ? 'high' : effectiveNoise > 4.8 ? 'medium' : 'low',
    lightingQuality: exposure.lightingQuality,
    perspectiveSkewDegrees: horizon.perspectiveSkewDegrees,
  };

  return {
    overallScore,
    verdict: getVerdictFromScore(overallScore),
    mode,
    metrics,
    histogram: exposure.histogram,
    focalPoint: composition.focalPoint,
    subjectBox: composition.hasClearSubject ? composition.subjectBox : undefined,
    tiltDegrees: horizon.tiltDegrees,
    tiltSource: horizon.source,
    horizonVerified: horizon.verified,
    stabilityScore: round1(stabilityScore * 100) / 100,
    isSweetSpot,
    strengths,
    tips,
    diagnostics,
  };
}
