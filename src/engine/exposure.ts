import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface ExposureAnalysis {
  metric: MetricResult;
  histogram: number[]; // 32 normalized bins
  meanLuminance: number;
  shadowClipRatio: number;
  highlightClipRatio: number;
  dynamicRange: number;
  isBacklit: boolean;
  tips: CoachingTip[];
  strength?: string;
}

export function analyzeExposure(buffers: FrameBuffers, mode: PhotoMode): ExposureAnalysis {
  const { width, height, gray } = buffers;
  const total = width * height;
  const bins256 = new Uint32Array(256);

  let sumY = 0;
  let shadowClip = 0;
  let highlightClip = 0;

  let centerSum = 0;
  let centerCount = 0;
  let outerSum = 0;
  let outerCount = 0;

  const cxMin = Math.floor(width * 0.28);
  const cxMax = Math.floor(width * 0.72);
  const cyMin = Math.floor(height * 0.25);
  const cyMax = Math.floor(height * 0.75);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const inCy = y >= cyMin && y <= cyMax;
    for (let x = 0; x < width; x++) {
      const lum = gray[row + x];
      const idx = clamp(Math.round(lum), 0, 255);
      bins256[idx]++;
      sumY += lum;

      if (lum < 18) shadowClip++;
      if (lum > 240) highlightClip++;

      if (inCy && x >= cxMin && x <= cxMax) {
        centerSum += lum;
        centerCount++;
      } else {
        outerSum += lum;
        outerCount++;
      }
    }
  }

  const meanLuminance = total > 0 ? sumY / total : 128;
  const shadowClipRatio = total > 0 ? shadowClip / total : 0;
  const highlightClipRatio = total > 0 ? highlightClip / total : 0;
  const centerMean = centerCount > 0 ? centerSum / centerCount : meanLuminance;
  const outerMean = outerCount > 0 ? outerSum / outerCount : meanLuminance;

  // Compute 5th and 95th percentiles for dynamic range
  let acc = 0;
  let p05 = 0;
  let p95 = 255;
  const t05 = total * 0.05;
  const t95 = total * 0.95;
  let found05 = false;

  for (let i = 0; i < 256; i++) {
    acc += bins256[i];
    if (!found05 && acc >= t05) {
      p05 = i;
      found05 = true;
    }
    if (acc >= t95) {
      p95 = i;
      break;
    }
  }

  const dynamicRange = p95 - p05;

  // Compact 256 bins into 32 bins normalized to 0..1
  const raw32 = new Float32Array(32);
  let maxBin = 1;
  for (let i = 0; i < 32; i++) {
    let bucket = 0;
    for (let j = 0; j < 8; j++) {
      bucket += bins256[i * 8 + j];
    }
    raw32[i] = bucket;
    if (bucket > maxBin) maxBin = bucket;
  }
  const histogram = Array.from(raw32, (v) => round1((v / maxBin) * 100) / 100);

  // Scoring
  let score = 9.6;
  const idealCenter = mode === 'portrait' || mode === 'food' ? 132 : 126;
  const lumDeviation = Math.abs(meanLuminance - idealCenter);

  if (lumDeviation > 26) {
    score -= ((lumDeviation - 26) / 72) * 5.2;
  }

  if (shadowClipRatio > 0.14) {
    score -= clamp((shadowClipRatio - 0.14) * 9.5, 0, 3.6);
  }
  if (highlightClipRatio > 0.1) {
    score -= clamp((highlightClipRatio - 0.1) * 11.5, 0, 4.0);
  }

  // Flat / low contrast penalty (only if not completely dark/bright already)
  if (dynamicRange < 85 && lumDeviation < 65) {
    score -= clamp(((85 - dynamicRange) / 85) * 2.4, 0, 2.4);
  }

  const isBacklit =
    (centerMean < 84 && outerMean - centerMean > 46) ||
    (shadowClipRatio > 0.16 && highlightClipRatio > 0.14);

  if (isBacklit) {
    score -= mode === 'portrait' ? 1.8 : 1.1;
  }

  score = round1(clamp(score, 1, 10));

  const tips: CoachingTip[] = [];
  let summary = 'Esposizione ben bilanciata tra luci e ombre.';
  let strength: string | undefined;

  if (meanLuminance < 68 || shadowClipRatio > 0.3) {
    summary = 'Immagine sottoesposta e troppo scura.';
    tips.push({
      id: 'exp-dark',
      metric: 'exposure',
      priority: meanLuminance < 48 || shadowClipRatio > 0.42 ? 'high' : 'medium',
      shortLiveHint: 'Troppo buia — cerca più luce',
      problem: 'La foto è troppo scura (sottoesposta)',
      whyItMatters:
        'Le zone in ombra perdono dettagli e il sensore del telefono introduce rumore digitale granuloso.',
      howToFix:
        'Avvicinati a una finestra o a una fonte di luce, ruota il soggetto verso la luce oppure tocca la zona scura sullo schermo per alzare l’esposizione.',
    });
  } else if (meanLuminance > 196 || highlightClipRatio > 0.2) {
    summary = 'Alte luci bruciate o immagine troppo chiara.';
    tips.push({
      id: 'exp-bright',
      metric: 'exposure',
      priority: meanLuminance > 215 || highlightClipRatio > 0.3 ? 'high' : 'medium',
      shortLiveHint: 'Troppa luce — abbassa esposizione',
      problem: 'Le luci più intense risultano bruciate (sovraesposta)',
      whyItMatters:
        'Le aree completamente bianche non contengono più dettagli recuperabili (es. cielo o riflessi piatti).',
      howToFix:
        'Inclina leggermente l’inquadratura lontano dalla luce diretta o dal cielo, oppure cambia angolazione per evitare riflessi diretti.',
    });
  } else if (isBacklit) {
    summary = 'Forte controluce: il soggetto centrale è in ombra.';
    tips.push({
      id: 'exp-backlight',
      metric: 'exposure',
      priority: mode === 'portrait' ? 'high' : 'medium',
      shortLiveHint: 'Forte controluce — cambia angolo',
      problem: 'Il soggetto è in controluce rispetto allo sfondo luminoso',
      whyItMatters:
        'Lo sfondo molto chiaro inganna l’esposimetro del telefono, lasciando il soggetto scuro e poco leggibile.',
      howToFix:
        'Ruota di 45°–90° in modo che la luce colpisca il soggetto lateralmente o frontalmente, anziché provenire esattamente da dietro.',
    });
  } else if (dynamicRange < 82) {
    summary = 'Contrasto basso: luce un po’ piatta.';
    tips.push({
      id: 'exp-flat',
      metric: 'exposure',
      priority: 'low',
      shortLiveHint: 'Luce piatta — cerca più contrasto',
      problem: 'L’immagine ha poca escursione tra luci e ombre',
      whyItMatters:
        'Senza un contrasto tonale definito la foto appare spenta e priva di profondità tridimensionale.',
      howToFix:
        'Cerca una luce laterale che crei ombre morbide sul soggetto oppure scegli uno sfondo più scuro o più chiaro del soggetto.',
    });
  } else if (score >= 7.8) {
    strength = 'Ottima gestione della luce, con dettagli leggibili sia nelle ombre che nelle alte luci.';
  }

  return {
    metric: {
      key: 'exposure',
      label: 'Luce & Esposizione',
      score,
      status: scoreToStatus(score),
      summary,
    },
    histogram,
    meanLuminance,
    shadowClipRatio,
    highlightClipRatio,
    dynamicRange,
    isBacklit,
    tips,
    strength,
  };
}
