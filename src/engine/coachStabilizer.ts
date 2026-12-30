import type { CoachingTip, LocalAnalysisResult, MetricKey } from '../types/analysis';
import { getVerdictFromScore } from './analyzeFrame';
import { round1, scoreToStatus } from './imageUtils';

export interface StabilizedLiveFeedback {
  analysis: LocalAnalysisResult;
  activeTip: CoachingTip | null;
  readyMessage: string | null;
}

export interface StabilizerConfig {
  scoreAlpha?: number;
  focalAlpha?: number;
  minDwellMs?: number;
  confirmFrames?: number;
}

/**
 * Smooths real-time viewfinder scores via EMA and applies hysteresis to coaching tips
 * so hints remain calm, readable, and actionable while the user moves the phone.
 */
export class LiveCoachStabilizer {
  private readonly scoreAlpha: number;
  private readonly focalAlpha: number;
  private readonly minDwellMs: number;
  private readonly confirmFrames: number;

  private smoothedOverall: number | null = null;
  private smoothedMetrics: Partial<Record<MetricKey, number>> = {};
  private smoothedFocal: { x: number; y: number } | null = null;

  private activeTip: CoachingTip | null = null;
  private activeTipSince = 0;
  private candidateTipId: string | null = null;
  private candidateStreak = 0;

  constructor(config: StabilizerConfig = {}) {
    this.scoreAlpha = config.scoreAlpha ?? 0.3;
    this.focalAlpha = config.focalAlpha ?? 0.25;
    this.minDwellMs = config.minDwellMs ?? 1300;
    this.confirmFrames = config.confirmFrames ?? 2;
  }

  reset(): void {
    this.smoothedOverall = null;
    this.smoothedMetrics = {};
    this.smoothedFocal = null;
    this.activeTip = null;
    this.activeTipSince = 0;
    this.candidateTipId = null;
    this.candidateStreak = 0;
  }

  update(raw: LocalAnalysisResult, nowMs: number = Date.now()): StabilizedLiveFeedback {
    // 1. EMA smooth overall score
    this.smoothedOverall =
      this.smoothedOverall === null
        ? raw.overallScore
        : this.smoothedOverall * (1 - this.scoreAlpha) + raw.overallScore * this.scoreAlpha;

    const overallScore = round1(this.smoothedOverall);

    // 2. EMA smooth individual metrics
    const metrics = { ...raw.metrics };
    (Object.keys(metrics) as MetricKey[]).forEach((key) => {
      const prev = this.smoothedMetrics[key];
      const next =
        prev === undefined
          ? metrics[key].score
          : prev * (1 - this.scoreAlpha) + metrics[key].score * this.scoreAlpha;
      this.smoothedMetrics[key] = next;
      const rounded = round1(next);
      metrics[key] = {
        ...metrics[key],
        score: rounded,
        status: scoreToStatus(rounded),
      };
    });

    // 3. EMA smooth focal point
    if (!this.smoothedFocal) {
      this.smoothedFocal = { ...raw.focalPoint };
    } else {
      this.smoothedFocal = {
        x: this.smoothedFocal.x * (1 - this.focalAlpha) + raw.focalPoint.x * this.focalAlpha,
        y: this.smoothedFocal.y * (1 - this.focalAlpha) + raw.focalPoint.y * this.focalAlpha,
      };
    }

    // 4. Hysteresis for active live coaching tip
    const topRawTip = raw.tips[0] ?? null;
    const elapsed = nowMs - this.activeTipSince;

    if (!topRawTip) {
      // Clear active tip once dwell time elapsed
      if (!this.activeTip || elapsed >= this.minDwellMs) {
        this.activeTip = null;
        this.candidateTipId = null;
        this.candidateStreak = 0;
      }
    } else if (!this.activeTip) {
      if (this.candidateTipId === topRawTip.id) {
        this.candidateStreak++;
      } else {
        this.candidateTipId = topRawTip.id;
        this.candidateStreak = 1;
      }

      if (topRawTip.priority === 'high' || this.candidateStreak >= this.confirmFrames) {
        this.activeTip = topRawTip;
        this.activeTipSince = nowMs;
        this.candidateTipId = null;
        this.candidateStreak = 0;
      }
    } else if (this.activeTip.id === topRawTip.id) {
      // Refresh wording (e.g., updated tilt degrees) while keeping dwell timer
      this.activeTip = topRawTip;
      this.candidateTipId = null;
      this.candidateStreak = 0;
    } else {
      const canReplace =
        elapsed >= this.minDwellMs ||
        (topRawTip.priority === 'high' && this.activeTip.priority !== 'high');

      if (canReplace) {
        if (this.candidateTipId === topRawTip.id) {
          this.candidateStreak++;
        } else {
          this.candidateTipId = topRawTip.id;
          this.candidateStreak = 1;
        }

        if (this.candidateStreak >= this.confirmFrames) {
          this.activeTip = topRawTip;
          this.activeTipSince = nowMs;
          this.candidateTipId = null;
          this.candidateStreak = 0;
        }
      }
    }

    const minCoreMetric = Math.min(
      metrics.composition.score,
      metrics.exposure.score,
      metrics.sharpness.score,
    );
    const isSweetSpot =
      overallScore >= 7.6 &&
      minCoreMetric >= 6.8 &&
      raw.stabilityScore >= 0.75 &&
      (!this.activeTip || this.activeTip.priority === 'low');

    const readyMessage = isSweetSpot
      ? overallScore >= 8.2
        ? 'Tecnica ottima — Scatta!'
        : 'Buona inquadratura — Scatta!'
      : null;

    return {
      analysis: {
        ...raw,
        overallScore,
        verdict: getVerdictFromScore(overallScore),
        metrics,
        focalPoint: {
          x: round1(this.smoothedFocal.x * 100) / 100,
          y: round1(this.smoothedFocal.y * 100) / 100,
        },
        isSweetSpot,
      },
      activeTip: isSweetSpot ? null : this.activeTip,
      readyMessage,
    };
  }
}
