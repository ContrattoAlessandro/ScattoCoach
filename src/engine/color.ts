import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface ColorAnalysis {
  metric: MetricResult;
  meanSaturation: number;
  castStrength: number;
  dominantCast: 'none' | 'warm' | 'cool' | 'green';
  tips: CoachingTip[];
  strength?: string;
}

export function analyzeColor(buffers: FrameBuffers, mode: PhotoMode): ColorAnalysis {
  const { width, height, rgba } = buffers;
  const pixelCount = width * height;
  const stride = Math.max(1, Math.floor(pixelCount / 9000));

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  let oversatCount = 0;
  let count = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];

    sumR += r;
    sumG += g;
    sumB += b;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    sumSat += sat;

    if (sat > 0.92 && maxC > 210) {
      oversatCount++;
    }
    count++;
  }

  const meanR = count > 0 ? sumR / count : 128;
  const meanG = count > 0 ? sumG / count : 128;
  const meanB = count > 0 ? sumB / count : 128;
  const meanSat = count > 0 ? sumSat / count : 0.25;
  const oversatRatio = count > 0 ? oversatCount / count : 0;

  const avgRgb = Math.max(15, (meanR + meanG + meanB) / 3);
  const devR = (meanR - avgRgb) / avgRgb;
  const devG = (meanG - avgRgb) / avgRgb;
  const devB = (meanB - avgRgb) / avgRgb;
  const castStrength = Math.max(Math.abs(devR), Math.abs(devG), Math.abs(devB));

  let dominantCast: ColorAnalysis['dominantCast'] = 'none';
  if (castStrength > 0.26) {
    if (devR > 0.16 && devB < -0.14) dominantCast = 'warm';
    else if (devB > 0.16 && devR < -0.1) dominantCast = 'cool';
    else if (devG > 0.16) dominantCast = 'green';
  }

  let score = 8.9;

  // Ideal saturation range depends slightly on mode (food/landscape like slightly richer colors)
  const minIdealSat = mode === 'food' || mode === 'landscape' ? 0.18 : 0.12;
  if (meanSat < minIdealSat) {
    score -= clamp(((minIdealSat - meanSat) / minIdealSat) * 3.1, 0, 3.1);
  } else if (meanSat > 0.68) {
    score -= clamp(((meanSat - 0.68) / 0.32) * 2.5, 0, 2.5);
  }

  if (oversatRatio > 0.15) {
    score -= clamp((oversatRatio - 0.15) * 6, 0, 2.0);
  }

  if (dominantCast !== 'none') {
    score -= clamp((castStrength - 0.24) * 5.2, 0, 2.8);
  }

  score = round1(clamp(score, 1, 10));

  const tips: CoachingTip[] = [];
  let summary = 'Colori naturali e bilanciamento del bianco piacevole.';
  let strength: string | undefined;

  if (dominantCast === 'warm') {
    summary = 'Dominante calda/giallastra pronunciata.';
    tips.push({
      id: 'color-warm-cast',
      metric: 'color',
      priority: 'medium',
      shortLiveHint: 'Luce molto gialla — avvicinati a luce naturale',
      problem: 'Forte dominante gialla/arancione dovuta alla luce artificiale',
      whyItMatters:
        'Le lampade molto calde falsano i colori reali di pelle, cibo e oggetti bianchi.',
      howToFix:
        'Spostati vicino a una finestra con luce diurna o spegni eventuali lampade gialle dirette sul soggetto.',
    });
  } else if (dominantCast === 'cool' || dominantCast === 'green') {
    summary =
      dominantCast === 'green'
        ? 'Dominante verdastra da luce neon/LED.'
        : 'Tonalità molto fredda/bluastra.';
    tips.push({
      id: 'color-cool-cast',
      metric: 'color',
      priority: 'medium',
      shortLiveHint: 'Luce fredda — cerca illuminazione più neutra',
      problem:
        dominantCast === 'green'
          ? 'La luce artificiale introduce una dominante verdastra'
          : 'I colori appaiono eccessivamente freddi e bluastri',
      whyItMatters:
        'Una dominante fredda o verdastra rende l’immagine meno accogliente e innaturale.',
      howToFix:
        'Cambia posizione rispetto ai faretti/neon oppure avvicinati a una luce naturale più neutra.',
    });
  } else if (meanSat < minIdealSat) {
    summary = 'Colori un po’ spenti o scena quasi monocromatica.';
    tips.push({
      id: 'color-dull',
      metric: 'color',
      priority: 'low',
      shortLiveHint: 'Colori spenti — cerca un accento cromatico',
      problem: 'La palette cromatica risulta spenta o poco vivace',
      whyItMatters:
        'Un minimo di contrasto cromatico aiuta il soggetto a emergere dallo sfondo e rende la foto più coinvolgente.',
      howToFix:
        'Includi un elemento colorato o cambia angolazione per ottenere uno sfondo che faccia risaltare meglio il soggetto.',
    });
  } else if (oversatRatio > 0.16) {
    summary = 'Alcuni colori sono eccessivamente saturi.';
    tips.push({
      id: 'color-oversat',
      metric: 'color',
      priority: 'low',
      shortLiveHint: 'Colori molto carichi — evita luci neon dirette',
      problem: 'Saturazione eccessiva in alcune aree dell’immagine',
      whyItMatters:
        'Colori troppo saturi fanno perdere sfumature e texture naturali.',
      howToFix:
        'Evita luci colorate dirette molto intense o disattiva eventuali filtri vividi.',
    });
  } else if (score >= 8.0) {
    strength = 'Resa cromatica equilibrata e colori naturali senza dominanti fastidiose.';
  }

  return {
    metric: {
      key: 'color',
      label: 'Colori & Tonalità',
      score,
      status: scoreToStatus(score),
      summary,
    },
    meanSaturation: round1(meanSat * 100) / 100,
    castStrength: round1(castStrength * 100) / 100,
    dominantCast,
    tips,
    strength,
  };
}
