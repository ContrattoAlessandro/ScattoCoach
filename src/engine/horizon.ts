import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface HorizonAnalysis {
  metric: MetricResult;
  tiltDegrees: number;
  source: 'gyro' | 'visual';
  tips: CoachingTip[];
  strength?: string;
}

const ANGLE_MIN = -22;
const ANGLE_MAX = 22;
const ANGLE_COUNT = ANGLE_MAX - ANGLE_MIN + 1;
const COS_TABLE = new Float32Array(ANGLE_COUNT);
const SIN_TABLE = new Float32Array(ANGLE_COUNT);

for (let i = 0; i < ANGLE_COUNT; i++) {
  const rad = ((ANGLE_MIN + i) * Math.PI) / 180;
  COS_TABLE[i] = Math.cos(rad);
  SIN_TABLE[i] = Math.sin(rad);
}

/**
 * Estimates dominant near-horizontal / near-vertical line tilt in [-22, +22] degrees
 * via a fast lightweight Hough transform on strong Sobel edge pixels.
 * Immune to 3x3 pixel-staircase quantization on crisp horizon lines.
 */
export function estimateVisualTilt(buffers: FrameBuffers): {
  tiltDegrees: number;
  confidence: number;
} {
  const { width, height, gradX, gradY, gradMag } = buffers;
  const cx = width / 2;
  const cy = height / 2;

  const yStart = Math.max(2, Math.floor(height * 0.08));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.92));
  const xStart = Math.max(2, Math.floor(width * 0.08));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.92));

  // Collect strong near-horizontal and near-vertical edge points (capped for speed)
  const horizPoints: Array<{ dx: number; dy: number }> = [];
  const vertPoints: Array<{ dx: number; dy: number }> = [];

  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      const mag = gradMag[idx];
      if (mag < 115) continue;

      const ax = Math.abs(gradX[idx]);
      const ay = Math.abs(gradY[idx]);

      // Horizontal lines have mostly vertical gradient (ay > ax); vertical lines have ax > ay
      if (ay > ax * 1.25) {
        horizPoints.push({ dx: x - cx, dy: y - cy });
      } else if (ax > ay * 1.25) {
        vertPoints.push({ dx: x - cx, dy: y - cy });
      }
    }
  }

  const maxPoints = 900;
  const samplePoints = (pts: Array<{ dx: number; dy: number }>) => {
    if (pts.length <= maxPoints) return pts;
    const step = pts.length / maxPoints;
    const out: Array<{ dx: number; dy: number }> = [];
    for (let i = 0; i < maxPoints; i++) {
      out.push(pts[Math.floor(i * step)]);
    }
    return out;
  };

  const hSample = samplePoints(horizPoints);
  const vSample = samplePoints(vertPoints);
  const minRequired = Math.max(16, Math.floor(Math.min(width, height) * 0.14));

  if (hSample.length < minRequired && vSample.length < minRequired) {
    return { tiltDegrees: 0, confidence: 0 };
  }

  const diag = Math.ceil(Math.hypot(width, height));
  const rhoBucketSize = 2.5;
  const rhoOffset = Math.ceil(diag / rhoBucketSize);
  const rhoBins = new Uint16Array(rhoOffset * 2 + 2);

  const angleScores = new Float32Array(ANGLE_COUNT);
  const anglePeakCounts = new Uint16Array(ANGLE_COUNT);

  for (let a = 0; a < ANGLE_COUNT; a++) {
    const cosA = COS_TABLE[a];
    const sinA = SIN_TABLE[a];
    let angleBestEnergy = 0;
    let angleBestPeak = 0;

    // 1. Horizontal lines tilted by angle (y - cy = (x - cx) * tan(a))
    if (hSample.length >= minRequired) {
      rhoBins.fill(0);
      let maxBin = 0;
      let sumSq = 0;
      for (let i = 0; i < hSample.length; i++) {
        const p = hSample[i];
        const rho = Math.round((-p.dx * sinA + p.dy * cosA) / rhoBucketSize) + rhoOffset;
        if (rho >= 0 && rho < rhoBins.length) {
          const prev = rhoBins[rho];
          const next = prev + 1;
          rhoBins[rho] = next;
          sumSq += next * next - prev * prev;
          if (next > maxBin) maxBin = next;
        }
      }
      angleBestEnergy += sumSq;
      if (maxBin > angleBestPeak) angleBestPeak = maxBin;
    }

    // 2. Vertical lines tilted by the same angle (x - cx = -(y - cy) * tan(a))
    if (vSample.length >= minRequired) {
      rhoBins.fill(0);
      let maxBin = 0;
      let sumSq = 0;
      for (let i = 0; i < vSample.length; i++) {
        const p = vSample[i];
        const rho = Math.round((p.dx * cosA + p.dy * sinA) / rhoBucketSize) + rhoOffset;
        if (rho >= 0 && rho < rhoBins.length) {
          const prev = rhoBins[rho];
          const next = prev + 1;
          rhoBins[rho] = next;
          sumSq += next * next - prev * prev;
          if (next > maxBin) maxBin = next;
        }
      }
      angleBestEnergy += sumSq;
      if (maxBin > angleBestPeak) angleBestPeak = maxBin;
    }

    angleScores[a] = angleBestEnergy;
    anglePeakCounts[a] = angleBestPeak;
  }

  let bestIdx = Math.floor(ANGLE_COUNT / 2);
  let bestScore = 0;
  let scoreSum = 0;

  for (let a = 0; a < ANGLE_COUNT; a++) {
    scoreSum += angleScores[a];
    if (angleScores[a] > bestScore) {
      bestScore = angleScores[a];
      bestIdx = a;
    }
  }

  const avgScore = scoreSum / ANGLE_COUNT;
  const peakRatio = avgScore > 0 ? bestScore / avgScore : 0;
  const bestPeakCount = anglePeakCounts[bestIdx];

  if (bestPeakCount < minRequired || peakRatio < 1.6) {
    return { tiltDegrees: 0, confidence: 0 };
  }

  const tiltDegrees = ANGLE_MIN + bestIdx;
  const confidence = clamp((peakRatio - 1.5) / 3.0, 0, 1);
  return { tiltDegrees, confidence };
}

export function analyzeHorizon(
  buffers: FrameBuffers,
  mode: PhotoMode,
  gyroTiltDegrees: number | null,
): HorizonAnalysis {
  let tiltDegrees = 0;
  let source: 'gyro' | 'visual' = 'visual';

  if (gyroTiltDegrees !== null && Number.isFinite(gyroTiltDegrees)) {
    tiltDegrees = clamp(round1(gyroTiltDegrees), -45, 45);
    source = 'gyro';
  } else {
    const visual = estimateVisualTilt(buffers);
    tiltDegrees = visual.confidence > 0.25 ? round1(visual.tiltDegrees) : 0;
    source = 'visual';
  }

  const absTilt = Math.abs(tiltDegrees);
  const strictness = mode === 'landscape' || mode === 'architecture' ? 1.35 : 1.0;

  let score = 9.8;
  if (absTilt <= 1.8) {
    score = 9.8;
  } else if (absTilt <= 4.0) {
    score = 9.2 - (absTilt - 1.8) * 0.85 * strictness;
  } else {
    score = 7.3 - (absTilt - 4.0) * 0.52 * strictness;
  }

  score = round1(clamp(score, 1.5, 10));

  const tips: CoachingTip[] = [];
  let summary = 'Orizzonte e linee ben allineati.';
  let strength: string | undefined;

  if (absTilt >= 3.2) {
    const dir = tiltDegrees > 0 ? 'a sinistra' : 'a destra';
    const degLabel = Math.round(absTilt);
    summary = `Inquadratura inclinata di circa ${degLabel}°.`;
    tips.push({
      id: 'horizon-tilt',
      metric: 'horizon',
      priority: absTilt >= 6.5 || (strictness > 1 && absTilt >= 4.5) ? 'high' : 'medium',
      shortLiveHint: `Orizzonte storto — ruota ${dir} (${degLabel}°)`,
      problem: `L’orizzonte o le linee principali sono inclinati di circa ${degLabel}°`,
      whyItMatters:
        'Un orizzonte pendente dà subito una sensazione di disordine e distrae chi guarda la foto.',
      howToFix: `Ruota leggermente il telefono ${dir} fino a far diventare verde la barra livella al centro del mirino.`,
    });
  } else if (score >= 8.5) {
    strength = 'Inquadratura dritta e orizzonte ben livellato.';
  }

  return {
    metric: {
      key: 'horizon',
      label: 'Orizzonte & Livella',
      score,
      status: scoreToStatus(score),
      summary,
    },
    tiltDegrees,
    source,
    tips,
    strength,
  };
}
