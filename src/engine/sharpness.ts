import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, estimateNoiseSigma, round1, scoreToStatus, type FrameBuffers } from './imageUtils';
import { extractSaliencyAndSubject, type SubjectMap } from './saliency';

export interface SharpnessAnalysis {
  metric: MetricResult;
  focusedVariance: number;
  globalVariance: number;
  subjectSharpnessScore: number;
  backgroundSharpnessScore: number;
  noiseSigma: number;
  usedHighResProbe: boolean;
  missedFocusOnBackground: boolean;
  tips: CoachingTip[];
  strength?: string;
}

interface RegionSharpnessMetrics {
  /** Noise-subtracted fine detail energy PER REAL EDGE PIXEL (independent of clean negative space) */
  edgeFineEnergy: number;
  /** Multi-scale acutance ratio E(1px) / E(4px) on real edges */
  acutanceRatio: number;
  /** Fraction of pixels belonging to valid edges above noise floor */
  edgeDensity: number;
  edgePixels: number;
}

function finalizeRegionMetrics(
  sumFineEdgeSq: number,
  sumCoarseEdgeSq: number,
  edgePixels: number,
  totalPixels: number,
): RegionSharpnessMetrics {
  const edgeDensity = totalPixels > 0 ? edgePixels / totalPixels : 0;
  const edgeFineEnergy = edgePixels > 0 ? sumFineEdgeSq / edgePixels : 0;
  const acutanceRatio = sumCoarseEdgeSq > 10 ? sumFineEdgeSq / sumCoarseEdgeSq : 0;
  return { edgeFineEnergy, acutanceRatio, edgeDensity, edgePixels };
}

/**
 * Measures noise-resistant fine detail energy and multi-scale edge acutance on a
 * rectangular region (used for high-res patches and fallback regions).
 */
function measureRectSharpness(
  gray: Float32Array,
  width: number,
  height: number,
  xStart: number,
  yStart: number,
  xEnd: number,
  yEnd: number,
  noiseSigma: number,
): RegionSharpnessMetrics {
  const x0 = Math.max(3, xStart);
  const y0 = Math.max(3, yStart);
  const x1 = Math.min(width - 4, xEnd);
  const y1 = Math.min(height - 4, yEnd);

  if (x1 <= x0 || y1 <= y0) {
    return { edgeFineEnergy: 0, acutanceRatio: 0, edgeDensity: 0, edgePixels: 0 };
  }

  const coarseThreshold = Math.max(20, noiseSigma * 4.2);
  const fineGate = Math.max(38, noiseSigma * 5.6);
  const noiseVarDiff = 2 * noiseSigma * noiseSigma;

  let sumFineEdgeSq = 0;
  let sumCoarseEdgeSq = 0;
  let edgePixels = 0;
  let totalPixels = 0;

  for (let y = y0; y < y1; y++) {
    const rowUp = (y - 1) * width;
    const row = y * width;
    const rowDown = (y + 1) * width;
    const yT = (y - 2) * width;
    const yB = (y + 2) * width;

    for (let x = x0; x < x1; x++) {
      totalPixels++;

      const c = gray[row + x];
      const dx1 = gray[row + x + 1] - c;
      const dy1 = gray[rowDown + x] - c;
      const fineSq = dx1 * dx1 + dy1 * dy1;

      const xL = x - 2;
      const xR = x + 2;
      const avgL = (gray[rowUp + xL] + gray[row + xL] + gray[rowDown + xL]) / 3;
      const avgR = (gray[rowUp + xR] + gray[row + xR] + gray[rowDown + xR]) / 3;
      const avgT = (gray[yT + x - 1] + gray[yT + x] + gray[yT + x + 1]) / 3;
      const avgB = (gray[yB + x - 1] + gray[yB + x] + gray[yB + x + 1]) / 3;

      const dx4 = avgR - avgL;
      const dy4 = avgB - avgT;
      const coarseSq = dx4 * dx4 + dy4 * dy4;

      if (coarseSq >= coarseThreshold * coarseThreshold || fineSq >= fineGate * fineGate) {
        const cleanFineSq = Math.max(0, fineSq - noiseVarDiff);
        const cleanCoarseSq = Math.max(1, coarseSq - noiseVarDiff * 0.35);
        sumFineEdgeSq += cleanFineSq;
        sumCoarseEdgeSq += cleanCoarseSq;
        edgePixels++;
      }
    }
  }

  return finalizeRegionMetrics(sumFineEdgeSq, sumCoarseEdgeSq, edgePixels, totalPixels);
}

/**
 * Single-pass sharpness measurement directly partitioned by the 24xH subjectMask
 * (with interior erosion when possible so crisp background edges never leak into
 * a blurry foreground subject).
 */
function measureMaskedSharpness(
  gray: Float32Array,
  width: number,
  height: number,
  subjectMap: SubjectMap,
  noiseSigma: number,
): { subject: RegionSharpnessMetrics; background: RegionSharpnessMetrics; global: RegionSharpnessMetrics } {
  const { gridW, gridH, subjectMask } = subjectMap;

  // Build an interior subject mask (erode 1 cell from boundary if enough interior cells exist)
  // so high-contrast background right outside a blurry subject doesn't contaminate subject sharpness
  const interiorMask = new Uint8Array(subjectMask.length);
  let interiorCount = 0;
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      if (subjectMask[idx] !== 1) continue;
      const up = gy > 0 ? subjectMask[(gy - 1) * gridW + gx] : 1;
      const dn = gy < gridH - 1 ? subjectMask[(gy + 1) * gridW + gx] : 1;
      const lt = gx > 0 ? subjectMask[gy * gridW + gx - 1] : 1;
      const rt = gx < gridW - 1 ? subjectMask[gy * gridW + gx + 1] : 1;
      if (up && dn && lt && rt) {
        interiorMask[idx] = 1;
        interiorCount++;
      }
    }
  }
  const activeSubMask = interiorCount >= 4 ? interiorMask : subjectMask;

  const coarseThreshold = Math.max(20, noiseSigma * 4.2);
  const fineGate = Math.max(38, noiseSigma * 5.6);
  const noiseVarDiff = 2 * noiseSigma * noiseSigma;

  let subFine = 0;
  let subCoarse = 0;
  let subEdges = 0;
  let subTotal = 0;

  let bgFine = 0;
  let bgCoarse = 0;
  let bgEdges = 0;
  let bgTotal = 0;

  for (let y = 3; y < height - 4; y++) {
    const rowUp = (y - 1) * width;
    const row = y * width;
    const rowDown = (y + 1) * width;
    const yT = (y - 2) * width;
    const yB = (y + 2) * width;
    const gy = Math.min(gridH - 1, ((y * gridH) / height) | 0);
    const cellRow = gy * gridW;

    for (let x = 3; x < width - 4; x++) {
      const gx = Math.min(gridW - 1, ((x * gridW) / width) | 0);
      const cellIdx = cellRow + gx;
      const isSub = activeSubMask[cellIdx] === 1;
      const isBg = subjectMask[cellIdx] === 0;

      if (isSub) subTotal++;
      else if (isBg) bgTotal++;

      const c = gray[row + x];
      const dx1 = gray[row + x + 1] - c;
      const dy1 = gray[rowDown + x] - c;
      const fineSq = dx1 * dx1 + dy1 * dy1;

      const xL = x - 2;
      const xR = x + 2;
      const avgL = (gray[rowUp + xL] + gray[row + xL] + gray[rowDown + xL]) / 3;
      const avgR = (gray[rowUp + xR] + gray[row + xR] + gray[rowDown + xR]) / 3;
      const avgT = (gray[yT + x - 1] + gray[yT + x] + gray[yT + x + 1]) / 3;
      const avgB = (gray[yB + x - 1] + gray[yB + x] + gray[yB + x + 1]) / 3;

      const dx4 = avgR - avgL;
      const dy4 = avgB - avgT;
      const coarseSq = dx4 * dx4 + dy4 * dy4;

      if (coarseSq >= coarseThreshold * coarseThreshold || fineSq >= fineGate * fineGate) {
        const cleanFineSq = Math.max(0, fineSq - noiseVarDiff);
        const cleanCoarseSq = Math.max(1, coarseSq - noiseVarDiff * 0.35);
        if (isSub) {
          subFine += cleanFineSq;
          subCoarse += cleanCoarseSq;
          subEdges++;
        } else if (isBg) {
          bgFine += cleanFineSq;
          bgCoarse += cleanCoarseSq;
          bgEdges++;
        }
      }
    }
  }

  return {
    subject: finalizeRegionMetrics(subFine, subCoarse, subEdges, subTotal),
    background: finalizeRegionMetrics(bgFine, bgCoarse, bgEdges, bgTotal),
    global: finalizeRegionMetrics(
      subFine + bgFine,
      subCoarse + bgCoarse,
      subEdges + bgEdges,
      subTotal + bgTotal,
    ),
  };
}

/**
 * Converts per-edge fine energy & multi-scale acutance ratio to a 1..9.1 sharpness score.
 * Uses per-edge energy (not diluted by clean sky/skin/bokeh negative space!) so clean
 * minimalist shots score accurately while blurred ramps and noisy frames score low.
 */
function sharpnessMetricsToScore(m: RegionSharpnessMetrics, isHighRes: boolean): number {
  if (m.edgePixels < 10 || m.edgeDensity < 0.0025 || m.edgeFineEnergy < 12) {
    return 2.4;
  }

  // Multi-scale acutance E(1px)/E(4px):
  //   <= 0.07 -> optically blurred ramp (~2.2)
  //   ~ 0.14  -> soft (~5.4)
  //   >= 0.24 -> crisp sharp edge (~8.4+)
  const acutanceLow = isHighRes ? 0.055 : 0.065;
  const acutanceHigh = isHighRes ? 0.25 : 0.28;
  const acutanceNorm = clamp((m.acutanceRatio - acutanceLow) / (acutanceHigh - acutanceLow), 0, 1);

  // Per-edge fine energy (log10):
  //   <= 80 (~1.9) -> very weak/soft edge
  //   ~ 500 (~2.7) -> moderate crispness
  //   >= 3500 (~3.55) -> crisp high-contrast micro-detail
  const logEnergy = Math.log10(m.edgeFineEnergy + 1);
  const energyLow = isHighRes ? 1.8 : 1.95;
  const energyHigh = isHighRes ? 3.45 : 3.55;
  const energyNorm = clamp((logEnergy - energyLow) / (energyHigh - energyLow), 0, 1);

  // Slight density factor only for extremely sparse edge count (prevents 1 stray edge scoring 9)
  const densityFactor = clamp(m.edgeDensity / 0.015, 0.72, 1.0);

  const combined = (acutanceNorm * 0.65 + energyNorm * 0.35) * densityFactor;
  return clamp(1.8 + combined * 7.2, 1.2, 9.1);
}

/**
 * Extracts a fast grayscale patch from a high-resolution ImageData without allocating the full frame.
 */
function extractHighResPatch(
  imageData: ImageData,
  centerNormX: number,
  centerNormY: number,
  patchSize: number,
): { gray: Float32Array; width: number; height: number } {
  const { width: srcW, height: srcH, data } = imageData;
  const pw = Math.min(patchSize, srcW);
  const ph = Math.min(patchSize, srcH);
  const startX = clamp(Math.round(centerNormX * srcW - pw / 2), 0, Math.max(0, srcW - pw));
  const startY = clamp(Math.round(centerNormY * srcH - ph / 2), 0, Math.max(0, srcH - ph));

  const gray = new Float32Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const srcRow = (startY + y) * srcW;
    const dstRow = y * pw;
    for (let x = 0; x < pw; x++) {
      const p = (srcRow + startX + x) * 4;
      gray[dstRow + x] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
  }
  return { gray, width: pw, height: ph };
}

/**
 * Evaluates optical sharpness using multi-scale noise-resistant edge acutance.
 * - Uses native high-res patches (e.g. 1280px) on captured/uploaded photos so downsampling never hides blur.
 * - Evaluates sharpness directly on the segmented subjectMask vs background to catch missed autofocus.
 * - Rejects high-ISO sensor grain via Immerkaer noise subtraction.
 */
export function analyzeSharpness(
  buffers: FrameBuffers,
  mode: PhotoMode,
  stabilityScore: number,
  providedSubjectMap?: SubjectMap,
  highResImageData?: ImageData,
): SharpnessAnalysis {
  const subjectMap = providedSubjectMap ?? extractSaliencyAndSubject(buffers);
  const { width, height, gray } = buffers;
  const { focalPoint, subjectBox, hasClearSubject } = subjectMap;

  const useHighRes =
    Boolean(highResImageData) &&
    (highResImageData!.width > width * 1.35 || highResImageData!.width >= 640);

  let effectiveNoiseSigma = buffers.noiseSigma;
  let subjectScore = 0;
  let bgScore = 0;
  let focusedEnergy = 0;
  let globalEnergy = 0;

  if (useHighRes && highResImageData) {
    const patchSize = clamp(
      Math.round(Math.min(highResImageData.width, highResImageData.height) * 0.2),
      96,
      176,
    );

    const subCx = hasClearSubject ? focalPoint.x : 0.5;
    const subCy = hasClearSubject ? focalPoint.y : 0.5;
    const subSpanX = hasClearSubject
      ? Math.max(0.05, (subjectBox.maxX - subjectBox.minX) * 0.24)
      : 0.16;
    const subSpanY = hasClearSubject
      ? Math.max(0.05, (subjectBox.maxY - subjectBox.minY) * 0.24)
      : 0.16;

    const subjectCoords: Array<[number, number]> = [
      [subCx, subCy],
      [clamp(subCx - subSpanX, 0.12, 0.88), clamp(subCy - subSpanY * 0.5, 0.12, 0.88)],
      [clamp(subCx + subSpanX, 0.12, 0.88), clamp(subCy + subSpanY * 0.5, 0.12, 0.88)],
    ];

    const bgCoords: Array<[number, number]> = [
      [subCx < 0.5 ? 0.82 : 0.18, subCy < 0.5 ? 0.8 : 0.2],
      [subCx < 0.5 ? 0.82 : 0.18, subCy < 0.5 ? 0.22 : 0.78],
    ];

    const subPatches = subjectCoords.map(([cx, cy]) =>
      extractHighResPatch(highResImageData, cx, cy, patchSize),
    );
    const bgPatches = bgCoords.map(([cx, cy]) =>
      extractHighResPatch(highResImageData, cx, cy, patchSize),
    );

    const noiseSamples = [...subPatches, ...bgPatches]
      .map((p) => estimateNoiseSigma(p.gray, p.width, p.height))
      .sort((a, b) => a - b);
    const nativeNoise = noiseSamples[Math.floor(noiseSamples.length / 2)] ?? buffers.noiseSigma;
    effectiveNoiseSigma = Math.max(buffers.noiseSigma, nativeNoise);

    const subMetrics = subPatches.map((p) =>
      measureRectSharpness(p.gray, p.width, p.height, 0, 0, p.width, p.height, effectiveNoiseSigma),
    );
    const bgMetrics = bgPatches.map((p) =>
      measureRectSharpness(p.gray, p.width, p.height, 0, 0, p.width, p.height, effectiveNoiseSigma),
    );

    const subScores = subMetrics.map((m) => sharpnessMetricsToScore(m, true)).sort((a, b) => b - a);
    const bgScores = bgMetrics.map((m) => sharpnessMetricsToScore(m, true)).sort((a, b) => b - a);

    subjectScore =
      subScores[0] * 0.6 + (subScores.reduce((a, b) => a + b, 0) / subScores.length) * 0.4;
    bgScore = bgScores[0] * 0.6 + (bgScores.reduce((a, b) => a + b, 0) / bgScores.length) * 0.4;

    focusedEnergy = Math.max(...subMetrics.map((m) => m.edgeFineEnergy));
    globalEnergy =
      [...subMetrics, ...bgMetrics].reduce((a, m) => a + m.edgeFineEnergy, 0) /
      (subMetrics.length + bgMetrics.length);
  } else {
    // Directly measure subjectMask vs background on working buffer (no tile bleed!)
    const masked = measureMaskedSharpness(gray, width, height, subjectMap, effectiveNoiseSigma);
    if (hasClearSubject && masked.subject.edgePixels >= 4) {
      subjectScore = sharpnessMetricsToScore(masked.subject, false);
      bgScore = sharpnessMetricsToScore(masked.background, false);
      focusedEnergy = masked.subject.edgeFineEnergy;
      globalEnergy = masked.global.edgeFineEnergy;
    } else if (hasClearSubject && masked.subject.edgePixels < 4) {
      // Clear subject region exists (via Lab color/luminance) yet contains almost zero crisp edges!
      subjectScore = 2.4;
      bgScore = sharpnessMetricsToScore(masked.background, false);
      focusedEnergy = masked.subject.edgeFineEnergy;
      globalEnergy = masked.global.edgeFineEnergy;
    } else {
      const globalScore = sharpnessMetricsToScore(masked.global, false);
      subjectScore = globalScore;
      bgScore = globalScore;
      focusedEnergy = masked.global.edgeFineEnergy;
      globalEnergy = masked.global.edgeFineEnergy;
    }
  }

  // Detect missed focus (subject soft while background is significantly sharper)
  const missedFocusOnBackground =
    hasClearSubject &&
    subjectScore < 5.6 &&
    bgScore >= 6.8 &&
    bgScore - subjectScore >= 1.65;

  // Combine subject & background sharpness according to mode
  let score: number;
  if (hasClearSubject) {
    if (mode === 'portrait' || mode === 'food') {
      // Shallow depth-of-field is desirable: judge sharpness on the subject!
      score = subjectScore;
      if (subjectScore >= 7.0 && bgScore < subjectScore - 1.5) {
        score += 0.35; // Clean optical bokeh separation bonus
      }
    } else if (mode === 'landscape' || mode === 'architecture') {
      // Smooth sky/sea in landscapes shouldn't drag down a sharp foreground focal anchor
      score = bgScore < 3.5 ? subjectScore * 0.88 + 0.3 : subjectScore * 0.72 + bgScore * 0.28;
    } else {
      score = bgScore < 3.5 ? subjectScore * 0.92 : subjectScore * 0.82 + bgScore * 0.18;
    }
  } else {
    score = subjectScore * 0.65 + bgScore * 0.35;
  }

  if (missedFocusOnBackground) {
    score = Math.min(score, subjectScore - 0.6);
  }

  // High-ISO grain destroys fine detail clarity
  if (effectiveNoiseSigma > 6.5) {
    score -= clamp((effectiveNoiseSigma - 6.5) * 0.24, 0.3, 2.4);
  }

  // Penalty if camera is actively shaking in live mode
  if (stabilityScore < 0.65) {
    score -= (0.65 - stabilityScore) * 3.8;
  }

  score = round1(clamp(score, 1, 9.2));

  const tips: CoachingTip[] = [];
  let summary = 'Soggetto ben a fuoco e dettagli nitidi.';
  let strength: string | undefined;

  if (stabilityScore < 0.55) {
    summary = 'Telefono in movimento: rischio effetto mosso.';
    tips.push({
      id: 'sharp-shake',
      metric: 'stability',
      priority: 'high',
      shortLiveHint: 'Tieni fermo il telefono',
      problem: 'Il telefono si sta muovendo troppo durante l’inquadratura',
      whyItMatters:
        'Anche piccoli tremolii creano micro-mosso, specialmente in interni o con poca luce.',
      howToFix:
        'Appoggia i gomiti al busto, impugna il telefono con entrambe le mani e resta immobile un attimo prima di scattare.',
    });
  } else if (missedFocusOnBackground) {
    summary = 'Messa a fuoco sullo sfondo invece che sul soggetto principale.';
    tips.push({
      id: 'sharp-missed-focus',
      metric: 'sharpness',
      priority: 'high',
      shortLiveHint: 'Fuoco sullo sfondo — tocca il soggetto',
      problem: 'Il fuoco è finito sullo sfondo lasciando morbido il soggetto principale',
      whyItMatters:
        'Se lo sfondo è più nitido del soggetto, lo sguardo scivola via e la foto appare sbagliata tecnicamente.',
      howToFix:
        'Tocca direttamente il soggetto sullo schermo per agganciare l’autofocus oppure allontanati di qualche centimetro se sei oltre la distanza minima.',
    });
  } else if (effectiveNoiseSigma > 8.5 && score < 6.4) {
    summary = 'Dettagli compromessi da rumore digitale (grana alta).';
    tips.push({
      id: 'sharp-noise',
      metric: 'sharpness',
      priority: effectiveNoiseSigma > 12 ? 'high' : 'medium',
      shortLiveHint: 'Troppa grana — serve più luce',
      problem: 'Il rumore ad alti ISO impasta i dettagli fini dell’immagine',
      whyItMatters:
        'La grana digitale cancella le texture reali e fa sembrare lo scatto di bassa qualità.',
      howToFix:
        'Cerca più luce naturale invece di scattare al buio, evita lo zoom digitale e tieni fermo il telefono.',
    });
  } else if (score < 5.3) {
    summary = 'Immagine sfocata, micro-mossa o priva di dettagli definiti.';
    tips.push({
      id: 'sharp-blur',
      metric: 'sharpness',
      priority: score < 4.2 ? 'high' : 'medium',
      shortLiveHint: 'Sfocata — metti a fuoco o pulisci lente',
      problem: 'La foto appare sfocata o fuori fuoco sul soggetto',
      whyItMatters:
        'La mancanza di nitidezza sul soggetto principale è il difetto che riduce di più la qualità percepita.',
      howToFix:
        'Allontanati leggermente se sei troppo vicino, attendi l’autofocus, pulisci la lente da eventuali ditate e resta fermo allo scatto.',
    });
  } else if (score < 6.8) {
    summary = 'Nitidezza discreta, leggermente morbida nei dettagli fini.';
    tips.push({
      id: 'sharp-soft',
      metric: 'sharpness',
      priority: 'low',
      shortLiveHint: 'Stabilizza la mano per più nitidezza',
      problem: 'I dettagli fini del soggetto risultano un po’ morbidi',
      whyItMatters:
        'Contorni più incisi rendono il soggetto immediatamente più pulito e tridimensionale.',
      howToFix:
        'Tieni fermo il telefono per un secondo prima dello scatto e assicurati che la messa a fuoco sia agganciata sul soggetto.',
    });
  } else if (score >= 7.8) {
    strength = 'Ottima nitidezza e messa a fuoco precisa sul soggetto principale.';
  }

  return {
    metric: {
      key: 'sharpness',
      label: 'Nitidezza & Fuoco',
      score,
      status: scoreToStatus(score),
      summary,
    },
    focusedVariance: round1(focusedEnergy),
    globalVariance: round1(globalEnergy),
    subjectSharpnessScore: round1(subjectScore),
    backgroundSharpnessScore: round1(bgScore),
    noiseSigma: round1(effectiveNoiseSigma),
    usedHighResProbe: useHighRes,
    missedFocusOnBackground,
    tips,
    strength,
  };
}
