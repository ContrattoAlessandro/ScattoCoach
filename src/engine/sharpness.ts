import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface SharpnessAnalysis {
  metric: MetricResult;
  focusedVariance: number;
  globalVariance: number;
  tips: CoachingTip[];
  strength?: string;
}

/**
 * Evaluates image sharpness using a 3x3 tiled discrete Laplacian variance.
 * Combining the top-3 sharpest tiles with global variance prevents penalizing
 * intentional shallow depth-of-field (bokeh) in portraits or close-up food shots.
 */
export function analyzeSharpness(
  buffers: FrameBuffers,
  mode: PhotoMode,
  stabilityScore: number,
): SharpnessAnalysis {
  const { width, height, gray } = buffers;
  const tileW = Math.max(4, Math.floor((width - 2) / 3));
  const tileH = Math.max(4, Math.floor((height - 2) / 3));

  const tileScores: number[] = [];
  let globalSumSq = 0;
  let globalSum = 0;
  let globalCount = 0;

  for (let ty = 0; ty < 3; ty++) {
    const yStart = 1 + ty * tileH;
    const yEnd = ty === 2 ? height - 1 : Math.min(height - 1, yStart + tileH);

    for (let tx = 0; tx < 3; tx++) {
      const xStart = 1 + tx * tileW;
      const xEnd = tx === 2 ? width - 1 : Math.min(width - 1, xStart + tileW);

      let sum = 0;
      let sumSq = 0;
      let count = 0;

      for (let y = yStart; y < yEnd; y++) {
        const row = y * width;
        const rowUp = (y - 1) * width;
        const rowDown = (y + 1) * width;

        for (let x = xStart; x < xEnd; x++) {
          const lap =
            4 * gray[row + x] -
            gray[rowUp + x] -
            gray[rowDown + x] -
            gray[row + x - 1] -
            gray[row + x + 1];

          sum += lap;
          sumSq += lap * lap;
          count++;
        }
      }

      if (count > 0) {
        const mean = sum / count;
        const variance = Math.max(0, sumSq / count - mean * mean);
        tileScores.push(variance);
        globalSum += sum;
        globalSumSq += sumSq;
        globalCount += count;
      }
    }
  }

  const globalMean = globalCount > 0 ? globalSum / globalCount : 0;
  const globalVariance =
    globalCount > 0 ? Math.max(0, globalSumSq / globalCount - globalMean * globalMean) : 0;

  tileScores.sort((a, b) => b - a);
  const top3 = tileScores.slice(0, 3);
  const top3Mean = top3.length > 0 ? top3.reduce((acc, v) => acc + v, 0) / top3.length : 0;

  // Portraits and food allow shallow depth of field (higher weight on sharpest region)
  const localWeight = mode === 'portrait' || mode === 'food' ? 0.82 : 0.68;
  const focusedVariance = top3Mean * localWeight + globalVariance * (1 - localWeight);

  // Scale-normalize slightly for resolution differences (reference width = 240px)
  const scaleFactor = clamp(width / 240, 0.7, 2.2);
  const normalizedVar = focusedVariance * Math.sqrt(scaleFactor);

  // Map variance smoothly via logarithmic curve:
  // <= 30 -> blurry (~2.5), ~140 -> decent (~6.5), >= 420 -> crisp (~9.5)
  const logScore = Math.log10(normalizedVar + 1);
  let score = ((logScore - 1.15) / (2.72 - 1.15)) * 8.5 + 1.5;

  // Apply gentle penalty if camera is actively shaking in live mode
  if (stabilityScore < 0.65) {
    score -= (0.65 - stabilityScore) * 3.5;
  }

  score = round1(clamp(score, 1, 10));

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
        'Appoggia i gomiti al busto, impugna il telefono con entrambe le mani e fai un respiro fermo prima di scattare.',
    });
  } else if (score < 5.2) {
    summary = 'Immagine sfocata o priva di dettagli definiti.';
    tips.push({
      id: 'sharp-blur',
      metric: 'sharpness',
      priority: score < 3.8 ? 'high' : 'medium',
      shortLiveHint: 'Sfocata — metti a fuoco o pulisci lente',
      problem: 'La foto appare sfocata o fuori fuoco',
      whyItMatters:
        'La mancanza di nitidezza sul soggetto principale è il difetto che più riduce la qualità percepita di uno scatto.',
      howToFix:
        'Allontanati di qualche centimetro se sei troppo vicino al soggetto, attendi l’autofocus e pulisci la lente della fotocamera da eventuali ditate.',
    });
  } else if (score < 7.0) {
    summary = 'Nitidezza discreta, migliorabile stabilizzando la presa.';
    tips.push({
      id: 'sharp-soft',
      metric: 'sharpness',
      priority: 'low',
      shortLiveHint: 'Stabilizza la mano per più nitidezza',
      problem: 'I dettagli fini risultano leggermente morbidi',
      whyItMatters:
        'Contorni più incisi rendono il soggetto immediatamente più professionale e tridimensionale.',
      howToFix:
        'Tieni fermo il telefono per un secondo prima dello scatto e assicurati che la messa a fuoco sia agganciata sul soggetto principale.',
    });
  } else if (score >= 8.0) {
    strength = 'Ottima nitidezza e messa a fuoco precisa sull’area principale.';
  }

  return {
    metric: {
      key: 'sharpness',
      label: 'Nitidezza & Fuoco',
      score,
      status: scoreToStatus(score),
      summary,
    },
    focusedVariance,
    globalVariance,
    tips,
    strength,
  };
}
