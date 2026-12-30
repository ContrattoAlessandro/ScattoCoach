import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface HorizonAnalysis {
  metric: MetricResult;
  tiltDegrees: number;
  perspectiveSkewDegrees: number;
  source: 'gyro' | 'visual';
  verified: boolean;
  confidence: number;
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

interface WeightedPoint {
  dx: number;
  dy: number;
  w: number;
}

function sampleWeightedPoints(pts: WeightedPoint[], maxPoints: number): WeightedPoint[] {
  if (pts.length <= maxPoints) return pts;
  const step = pts.length / maxPoints;
  const out: WeightedPoint[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(pts[Math.floor(i * step)]);
  }
  return out;
}

/**
 * Runs gradient-weighted Hough accumulation on a set of edge points for either
 * near-horizontal lines ('h') or near-vertical lines ('v').
 */
function findDominantAngle(
  points: WeightedPoint[],
  orientation: 'h' | 'v',
  rhoOffset: number,
  rhoBins: Float32Array,
  rhoBucketSize: number,
  minPeakWeight: number,
): { angle: number; confidence: number; peakWeight: number; angleScores: Float32Array } {
  const angleScores = new Float32Array(ANGLE_COUNT);
  const anglePeaks = new Float32Array(ANGLE_COUNT);

  if (points.length < 10) {
    return { angle: 0, confidence: 0, peakWeight: 0, angleScores };
  }

  for (let a = 0; a < ANGLE_COUNT; a++) {
    const cosA = COS_TABLE[a];
    const sinA = SIN_TABLE[a];
    rhoBins.fill(0);

    let maxBin = 0;
    let sumSq = 0;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const rawRho =
        orientation === 'h' ? -p.dx * sinA + p.dy * cosA : p.dx * cosA + p.dy * sinA;
      const rho = Math.round(rawRho / rhoBucketSize) + rhoOffset;
      if (rho >= 0 && rho < rhoBins.length) {
        const prev = rhoBins[rho];
        const next = prev + p.w;
        rhoBins[rho] = next;
        sumSq += next * next - prev * prev;
        if (next > maxBin) maxBin = next;
      }
    }

    angleScores[a] = sumSq;
    anglePeaks[a] = maxBin;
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
  const peakWeight = anglePeaks[bestIdx];

  if (peakWeight < minPeakWeight || peakRatio < 1.65) {
    return { angle: 0, confidence: 0, peakWeight, angleScores };
  }

  // Parabolic sub-degree interpolation around bestIdx
  let refinedOffset = 0;
  if (bestIdx > 0 && bestIdx < ANGLE_COUNT - 1) {
    const yL = angleScores[bestIdx - 1];
    const yC = angleScores[bestIdx];
    const yR = angleScores[bestIdx + 1];
    const denom = yL - 2 * yC + yR;
    if (Math.abs(denom) > 1e-6) {
      refinedOffset = clamp((0.5 * (yL - yR)) / denom, -0.5, 0.5);
    }
  }

  const angle = ANGLE_MIN + bestIdx + refinedOffset;
  const confidence = clamp((peakRatio - 1.55) / 2.8, 0, 1);
  return { angle, confidence, peakWeight, angleScores };
}

/**
 * Estimates both roll tilt (tilted horizon/verticals) AND symmetric vertical convergence
 * (perspective keystoning from tilting the phone up/down) via gradient-weighted Hough transform.
 */
export function estimateVisualTilt(buffers: FrameBuffers): {
  tiltDegrees: number;
  perspectiveSkewDegrees: number;
  confidence: number;
} {
  const { width, height, gradX, gradY, gradMag, noiseSigma } = buffers;
  const cx = width / 2;
  const cy = height / 2;

  const yStart = Math.max(2, Math.floor(height * 0.06));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.94));
  const xStart = Math.max(2, Math.floor(width * 0.06));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.94));

  const magFloor = Math.max(105, noiseSigma * 14);
  const horizPoints: WeightedPoint[] = [];
  const vertPoints: WeightedPoint[] = [];
  const leftVertPoints: WeightedPoint[] = [];
  const rightVertPoints: WeightedPoint[] = [];

  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      const mag = gradMag[idx];
      if (mag < magFloor) continue;

      const ax = Math.abs(gradX[idx]);
      const ay = Math.abs(gradY[idx]);
      const w = clamp(mag / 130, 1, 3.5);

      if (ay > ax * 1.35) {
        horizPoints.push({ dx: x - cx, dy: y - cy, w });
      } else if (ax > ay * 1.35) {
        const pt = { dx: x - cx, dy: y - cy, w };
        vertPoints.push(pt);
        if (x < width * 0.46) leftVertPoints.push(pt);
        else if (x > width * 0.54) rightVertPoints.push(pt);
      }
    }
  }

  const hSample = sampleWeightedPoints(horizPoints, 950);
  const vSample = sampleWeightedPoints(vertPoints, 950);
  const minRequired = Math.max(16, Math.floor(Math.min(width, height) * 0.14));

  if (hSample.length < minRequired && vSample.length < minRequired) {
    return { tiltDegrees: 0, perspectiveSkewDegrees: 0, confidence: 0 };
  }

  const diag = Math.ceil(Math.hypot(width, height));
  const rhoBucketSize = 2.4;
  const rhoOffset = Math.ceil(diag / rhoBucketSize);
  const rhoBins = new Float32Array(rhoOffset * 2 + 2);
  const minPeakWeight = minRequired * 1.35;

  const hRes =
    hSample.length >= minRequired
      ? findDominantAngle(hSample, 'h', rhoOffset, rhoBins, rhoBucketSize, minPeakWeight)
      : { angle: 0, confidence: 0, peakWeight: 0, angleScores: new Float32Array(ANGLE_COUNT) };

  // Check left & right verticals separately to detect perspective convergence (keystoning)
  const lvSample = sampleWeightedPoints(leftVertPoints, 550);
  const rvSample = sampleWeightedPoints(rightVertPoints, 550);
  const sideMinReq = Math.max(12, Math.floor(minRequired * 0.65));

  let perspectiveSkewDegrees = 0;
  let vTiltAngle = 0;
  let vConfidence = 0;

  if (lvSample.length >= sideMinReq && rvSample.length >= sideMinReq) {
    const lvRes = findDominantAngle(lvSample, 'v', rhoOffset, rhoBins, rhoBucketSize, sideMinReq * 1.25);
    const rvRes = findDominantAngle(rvSample, 'v', rhoOffset, rhoBins, rhoBucketSize, sideMinReq * 1.25);

    if (lvRes.confidence > 0.22 && rvRes.confidence > 0.22) {
      // Opposite lean on left vs right walls -> perspective keystoning (phone tilted up/down)
      if (lvRes.angle * rvRes.angle < 0 && Math.abs(lvRes.angle - rvRes.angle) >= 5.5) {
        perspectiveSkewDegrees = (Math.abs(lvRes.angle) + Math.abs(rvRes.angle)) * 0.5;
        // Residual roll is the average of the two opposing leans
        vTiltAngle = (lvRes.angle + rvRes.angle) * 0.5;
        vConfidence = Math.min(lvRes.confidence, rvRes.confidence);
      } else {
        // Both sides lean same way -> genuine roll tilt
        const vCombined = findDominantAngle(vSample, 'v', rhoOffset, rhoBins, rhoBucketSize, minPeakWeight);
        vTiltAngle = vCombined.angle;
        vConfidence = vCombined.confidence;
      }
    } else if (vSample.length >= minRequired) {
      const vCombined = findDominantAngle(vSample, 'v', rhoOffset, rhoBins, rhoBucketSize, minPeakWeight);
      vTiltAngle = vCombined.angle;
      vConfidence = vCombined.confidence;
    }
  } else if (vSample.length >= minRequired) {
    const vCombined = findDominantAngle(vSample, 'v', rhoOffset, rhoBins, rhoBucketSize, minPeakWeight);
    vTiltAngle = vCombined.angle;
    vConfidence = vCombined.confidence;
  }

  // Combine horizontal and vertical roll estimates by confidence
  let tiltDegrees = 0;
  let confidence = 0;

  if (hRes.confidence > 0.25 && vConfidence > 0.25) {
    const wSum = hRes.confidence + vConfidence;
    tiltDegrees = (hRes.angle * hRes.confidence + vTiltAngle * vConfidence) / wSum;
    confidence = Math.max(hRes.confidence, vConfidence);
  } else if (hRes.confidence > 0.25) {
    tiltDegrees = hRes.angle;
    confidence = hRes.confidence;
  } else if (vConfidence > 0.25) {
    tiltDegrees = vTiltAngle;
    confidence = vConfidence;
  }

  return {
    tiltDegrees: round1(tiltDegrees),
    perspectiveSkewDegrees: round1(perspectiveSkewDegrees),
    confidence: round1(confidence * 100) / 100,
  };
}

export function analyzeHorizon(
  buffers: FrameBuffers,
  mode: PhotoMode,
  gyroTiltDegrees: number | null,
): HorizonAnalysis {
  const visual = estimateVisualTilt(buffers);
  // Perspective keystoning (converging walls/buildings) applies to architectural/scene geometry,
  // NOT human shoulders in portraits or circular plates/utensils in food shots.
  const allowPerspectiveCheck = mode === 'architecture' || mode === 'auto' || mode === 'landscape';
  const perspectiveSkewDegrees =
    allowPerspectiveCheck && visual.perspectiveSkewDegrees >= 3.5 && visual.perspectiveSkewDegrees <= 13.5
      ? visual.perspectiveSkewDegrees
      : 0;

  let tiltDegrees = 0;
  let source: 'gyro' | 'visual' = 'visual';
  let verified = false;
  let confidence = visual.confidence;

  if (gyroTiltDegrees !== null && Number.isFinite(gyroTiltDegrees)) {
    tiltDegrees = clamp(round1(gyroTiltDegrees), -45, 45);
    source = 'gyro';
    verified = true;
    confidence = 1;
  } else if (visual.confidence >= 0.3 || perspectiveSkewDegrees >= 3.5) {
    tiltDegrees = visual.confidence >= 0.3 ? round1(visual.tiltDegrees) : 0;
    source = 'visual';
    verified = true;
    confidence = Math.max(visual.confidence, perspectiveSkewDegrees >= 3.5 ? 0.65 : 0);
  }

  const absTilt = Math.abs(tiltDegrees);
  const strictness = mode === 'landscape' || mode === 'architecture' ? 1.35 : 1.0;

  let score: number;
  const tips: CoachingTip[] = [];
  let summary = 'Nessuna linea di orizzonte dominante rilevata.';
  let strength: string | undefined;

  if (!verified) {
    // Neutral score (NOT 9.8!) and weight will be redistributed in analyzeFrame
    score = 6.5;
  } else {
    // Straight horizon is solid technical hygiene, capped realistically (8.4-8.8, not 9.8)
    const maxStraightScore = mode === 'landscape' || mode === 'architecture' ? 8.8 : 8.4;

    if (absTilt <= 1.6) {
      score = maxStraightScore;
    } else if (absTilt <= 4.0) {
      score = maxStraightScore - 0.4 - (absTilt - 1.6) * 0.85 * strictness;
    } else {
      score = maxStraightScore - 2.4 - (absTilt - 4.0) * 0.56 * strictness;
    }

    // Penalize perspective keystoning (leaning converging vertical lines)
    if (perspectiveSkewDegrees >= 3.5) {
      const perspFactor = mode === 'architecture' ? 0.68 : 0.44;
      score -= clamp((perspectiveSkewDegrees - 3.0) * perspFactor, 0.4, 3.4);
    }

    score = round1(clamp(score, 1.5, maxStraightScore));
    summary = 'Orizzonte e linee ben allineati.';

    if (absTilt >= 3.0) {
      const dir = tiltDegrees > 0 ? 'a sinistra' : 'a destra';
      const degLabel = Math.round(absTilt);
      summary = `Inquadratura inclinata di circa ${degLabel}°.`;
      tips.push({
        id: 'horizon-tilt',
        metric: 'horizon',
        priority: absTilt >= 6.0 || (strictness > 1 && absTilt >= 4.2) ? 'high' : 'medium',
        shortLiveHint: `Orizzonte storto — ruota ${dir} (${degLabel}°)`,
        problem: `L’orizzonte o le linee principali sono inclinati di circa ${degLabel}°`,
        whyItMatters:
          'Un orizzonte pendente dà subito una sensazione di disordine e distrae chi guarda la foto.',
        howToFix: `Ruota leggermente il telefono ${dir} fino a far diventare verde la barra livella al centro del mirino.`,
      });
    }

    const perspTipThreshold = mode === 'architecture' ? 3.8 : 4.5;
    if (perspectiveSkewDegrees >= perspTipThreshold) {
      const skewLabel = Math.round(perspectiveSkewDegrees);
      if (tips.length === 0) {
        summary = `Linee verticali cadenti (~${skewLabel}°): prospettiva inclinata.`;
      }
      tips.push({
        id: 'horizon-perspective',
        metric: 'horizon',
        priority:
          mode === 'architecture' || perspectiveSkewDegrees >= 6.5 ? 'high' : 'medium',
        shortLiveHint: 'Linee verticali storte — raddrizza il telefono',
        problem: `Le linee verticali convergono in modo marcato (~${skewLabel}° di prospettiva cadente)`,
        whyItMatters:
          'Inclinare il telefono verso l’alto o il basso fa sembrare pareti, porte ed edifici storti e sbilanciati.',
        howToFix:
          'Tieni il telefono perfettamente verticale e parallelo alla parete/facciata, poi fai un passo indietro se serve più spazio.',
      });
    }

    if (tips.length === 0 && score >= 8.0) {
      strength = 'Orizzonte e linee verticali ben dritti e livellati.';
    }
  }

  return {
    metric: {
      key: 'horizon',
      label: 'Orizzonte & Livella',
      score,
      status: verified ? scoreToStatus(score) : 'good',
      summary,
    },
    tiltDegrees,
    perspectiveSkewDegrees,
    source,
    verified,
    confidence,
    tips,
    strength,
  };
}
