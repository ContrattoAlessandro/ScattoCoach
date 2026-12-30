import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';
import { extractSaliencyAndSubject, type SubjectMap } from './saliency';

export interface ColorAnalysis {
  metric: MetricResult;
  meanSaturation: number;
  colorfulness: number;
  castStrength: number;
  dominantCast: 'none' | 'warm' | 'cool' | 'green';
  hasMixedLighting: boolean;
  chromaticClutter: boolean;
  tips: CoachingTip[];
  strength?: string;
}

export function analyzeColor(
  buffers: FrameBuffers,
  mode: PhotoMode,
  providedSubjectMap?: SubjectMap,
): ColorAnalysis {
  const subjectMap = providedSubjectMap ?? extractSaliencyAndSubject(buffers);
  const { width, height, labL, labA, labB } = buffers;
  const pixelCount = width * height;
  const stride = Math.max(1, Math.floor(pixelCount / 10000));

  // Perceptual Lab statistics excluding dark noisy shadows (L < 18) and clipped whites (L > 94)
  let validCount = 0;
  let sumA = 0;
  let sumB = 0;
  let sumASq = 0;
  let sumBSq = 0;
  let sumChroma = 0;
  let muddyCount = 0;
  let oversatCount = 0;

  // Bright near-neutral pixels for white-patch illuminant estimation
  let brightNeutralA = 0;
  let brightNeutralB = 0;
  let brightNeutralCount = 0;

  // Complementary warm/cool opposition counts (prevents false warm-cast on golden-hour sunsets)
  let warmRichCount = 0;
  let coolRichCount = 0;

  // 12-bin perceptual hue histogram weighted by chroma
  const hueBins = new Float32Array(12);
  let totalHueWeight = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const l = labL[i];
    if (l < 18 || l > 94) continue;

    const a = labA[i];
    const b = labB[i];
    const chroma = Math.hypot(a, b);

    validCount++;
    sumA += a;
    sumB += b;
    sumASq += a * a;
    sumBSq += b * b;
    sumChroma += chroma;

    if (l < 65 && chroma < 14) {
      muddyCount++;
    }
    if (chroma > 74) {
      oversatCount++;
    }

    if (l >= 66 && l <= 93 && chroma < 34) {
      brightNeutralA += a;
      brightNeutralB += b;
      brightNeutralCount++;
    }

    if (b > 14 && chroma > 18) warmRichCount++;
    if (b < -10 && chroma > 14) coolRichCount++;

    if (chroma > 14) {
      let angle = Math.atan2(b, a); // -PI..PI
      if (angle < 0) angle += Math.PI * 2;
      const bin = Math.min(11, Math.floor((angle / (Math.PI * 2)) * 12));
      hueBins[bin] += chroma;
      totalHueWeight += chroma;
    }
  }

  const denom = Math.max(1, validCount);
  const meanA = sumA / denom;
  const meanB = sumB / denom;
  const stdA = Math.sqrt(Math.max(0, sumASq / denom - meanA * meanA));
  const stdB = Math.sqrt(Math.max(0, sumBSq / denom - meanB * meanB));
  const meanChroma = sumChroma / denom;
  const muddyRatio = muddyCount / denom;
  const oversatRatio = oversatCount / denom;

  // Hasler-Susstrunk style perceptual colorfulness in Lab
  const colorfulness = Math.hypot(stdA, stdB) + 0.3 * Math.hypot(meanA, meanB);
  const meanSaturation = clamp(meanChroma / 65, 0, 1);

  const brightA = brightNeutralCount >= 20 ? brightNeutralA / brightNeutralCount : meanA;
  const brightB = brightNeutralCount >= 20 ? brightNeutralB / brightNeutralCount : meanB;

  const hasWarmCoolBalance = warmRichCount / denom > 0.08 && coolRichCount / denom > 0.08;

  // 1. White Balance / Artificial Cast detection (dual midtone + bright-neutral agreement)
  let dominantCast: ColorAnalysis['dominantCast'] = 'none';
  let castSeverity = 0;

  if (!hasWarmCoolBalance) {
    // Green fluorescent / bad LED cast (very unpleasant even at moderate levels)
    if ((meanA < -7.5 && brightA < -4.5) || meanA < -12) {
      dominantCast = 'green';
      castSeverity = clamp((-meanA - 6.5) / 14, 0.2, 1);
    } else if ((meanB > 13.5 && brightB > 8.5) || meanB > 22) {
      // Uniform warm/yellow indoor tungsten cast (also verify low blue diversity)
      if (!(mode === 'landscape' && stdB > 18)) {
        dominantCast = 'warm';
        castSeverity = clamp((meanB - 12.5) / 18, 0.2, 1);
      }
    } else if ((meanB < -13.5 && brightB < -8.5) || meanB < -22) {
      if (!(mode === 'landscape' && stdB > 18)) {
        dominantCast = 'cool';
        castSeverity = clamp((-meanB - 12.5) / 18, 0.2, 1);
      }
    }
  }

  // 2. Mixed Artificial Lighting Detection (spatial warm vs cool/green split on near-neutral indoor surfaces)
  const { gridW, gridH, cellL, cellA, cellB, cellChroma, subjectMask, hasClearSubject } = subjectMap;
  let leftB = 0;
  let leftA = 0;
  let leftCnt = 0;
  let rightB = 0;
  let rightA = 0;
  let rightCnt = 0;

  let subjectChromaSum = 0;
  let subjectChromaCnt = 0;
  let bgChromaSum = 0;
  let bgChromaCnt = 0;

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      const cl = cellL[idx];
      const cc = cellChroma[idx];

      if (subjectMask[idx] === 1) {
        subjectChromaSum += cc;
        subjectChromaCnt++;
      } else {
        bgChromaSum += cc;
        bgChromaCnt++;
      }

      // Near-neutral/moderately tinted mid-bright surfaces reveal illuminant splits
      if (cl >= 35 && cl <= 92 && cc <= 46) {
        if (gx < gridW * 0.45) {
          leftB += cellB[idx];
          leftA += cellA[idx];
          leftCnt++;
        } else if (gx >= gridW * 0.55) {
          rightB += cellB[idx];
          rightA += cellA[idx];
          rightCnt++;
        }
      }
    }
  }

  let hasMixedLighting = false;
  if (leftCnt >= 8 && rightCnt >= 8 && mode !== 'landscape') {
    const lB = leftB / leftCnt;
    const rB = rightB / rightCnt;
    const lA = leftA / leftCnt;
    const rA = rightA / rightCnt;

    const warmCoolSplit = (lB > 9 && rB < -6) || (rB > 9 && lB < -6);
    const warmGreenSplit = (lB > 10 && rA < -7) || (rB > 10 && lA < -7);
    if ((warmCoolSplit && Math.abs(lB - rB) > 18) || warmGreenSplit) {
      hasMixedLighting = true;
    }
  }

  // 3. Hue Harmony vs Chromatic Clutter
  let activeHueBins = 0;
  let hueEntropy = 0;
  if (totalHueWeight > 1) {
    for (let b = 0; b < 12; b++) {
      const p = hueBins[b] / totalHueWeight;
      if (p >= 0.075) activeHueBins++;
      if (p > 1e-6) hueEntropy -= p * Math.log(p);
    }
    hueEntropy /= Math.log(12);
  }

  const subjectMeanChroma = subjectChromaCnt > 0 ? subjectChromaSum / subjectChromaCnt : meanChroma;
  const bgMeanChroma = bgChromaCnt > 0 ? bgChromaSum / bgChromaCnt : meanChroma;

  // For 12 hue bins, 5-6 equal competing hues have entropy ~0.64-0.72 -> chromatic clutter!
  const chromaticClutter =
    activeHueBins >= 5 && hueEntropy >= 0.62 && meanChroma > 14;

  // 4. Calibrated Realistic Scoring (baseline 6.8)
  let score = 6.8;

  // A vibrant subject isolated against a clean neutral background (e.g. food on dark slate or portrait
  // with natural skin tones against muted bokeh) is intentional chromatic pop, NOT a dull/muddy photo!
  const subjectChromaThreshold = mode === 'portrait' ? 13 : 20;
  const subjectBgGapThreshold = mode === 'portrait' ? 5 : 8;
  const hasVibrantIsolatedSubject =
    hasClearSubject &&
    subjectMeanChroma >= subjectChromaThreshold &&
    subjectMeanChroma > bgMeanChroma + subjectBgGapThreshold;
  const minColorfulness =
    mode === 'food' || mode === 'landscape' ? 18 : mode === 'portrait' ? 10.5 : 13.5;
  const isDullMuddy =
    !hasVibrantIsolatedSubject &&
    (colorfulness < minColorfulness || (muddyRatio > 0.72 && meanChroma < 12.5));

  if (isDullMuddy) {
    const deficit = clamp((minColorfulness - colorfulness) / minColorfulness, 0, 1);
    score -= clamp(0.9 + deficit * 1.4 + (muddyRatio > 0.68 ? 0.5 : 0), 0.7, 2.3);
  } else if (meanChroma > 54) {
    score -= clamp(((meanChroma - 54) / 28) * 1.8, 0, 1.8);
  }

  if (oversatRatio > 0.14) {
    score -= clamp((oversatRatio - 0.14) * 5.5, 0, 1.6);
  }

  if (dominantCast !== 'none') {
    score -= clamp(0.8 + castSeverity * 1.9, 0.8, 2.6);
  }

  if (hasMixedLighting) {
    score -= 1.45;
  }

  if (chromaticClutter) {
    const bgCompeting = bgMeanChroma >= subjectMeanChroma * 0.85 ? 0.45 : 0;
    score -= clamp(1.0 + (activeHueBins - 5) * 0.25 + bgCompeting, 1.0, 2.1);
  }

  // Earn harmony & subject color pop bonuses
  if (
    !isDullMuddy &&
    dominantCast === 'none' &&
    !hasMixedLighting &&
    !chromaticClutter &&
    oversatRatio < 0.12
  ) {
    if (
      activeHueBins >= 1 &&
      activeHueBins <= 4 &&
      hueEntropy < 0.68 &&
      (colorfulness >= 16 || hasVibrantIsolatedSubject)
    ) {
      score += 1.05 + (hasWarmCoolBalance ? 0.35 : 0);
    } else if (colorfulness >= 14 || hasVibrantIsolatedSubject) {
      score += 0.55;
    }

    if (hasClearSubject && subjectMeanChroma > bgMeanChroma + 6) {
      score += 0.45;
    } else if (hasClearSubject && bgMeanChroma > subjectMeanChroma + 10) {
      score -= 0.55; // Background colors overpower a duller subject
    }
  }

  score = round1(clamp(score, 1, 9.0));

  const tips: CoachingTip[] = [];
  let summary = 'Colori equilibrati e palette ordinata.';
  let strength: string | undefined;

  if (hasMixedLighting) {
    summary = 'Luci artificiali miste con temperature colore contrastanti.';
    tips.push({
      id: 'color-mixed-light',
      metric: 'color',
      priority: 'medium',
      shortLiveHint: 'Luci miste — usa una sola fonte di luce',
      problem: 'Luci di colore diverso (es. lampada gialla e finestra fredda/neon) si mescolano nella scena',
      whyItMatters:
        'Le temperature colore opposte creano aloni giallastri e bluastri/verdi difficili da correggere.',
      howToFix:
        'Spegni le lampade artificiali se sei vicino a una finestra, oppure sposta il soggetto sotto una sola fonte luminosa uniforme.',
    });
  } else if (dominantCast === 'warm') {
    summary = 'Dominante calda/giallastra pronunciata.';
    tips.push({
      id: 'color-warm-cast',
      metric: 'color',
      priority: castSeverity > 0.55 ? 'high' : 'medium',
      shortLiveHint: 'Luce troppo gialla — avvicinati a luce naturale',
      problem: 'Forte dominante gialla/arancione dovuta alla luce artificiale',
      whyItMatters:
        'Le lampade molto calde falsano i colori naturali di pelle, cibo e superfici chiare.',
      howToFix:
        'Avvicinati a una finestra con luce diurna oppure allontanati dalle lampade calde dirette sul soggetto.',
    });
  } else if (dominantCast === 'cool' || dominantCast === 'green') {
    summary =
      dominantCast === 'green'
        ? 'Dominante verdastra da luce neon/LED.'
        : 'Tonalità eccessivamente fredda/bluastra.';
    tips.push({
      id: 'color-cool-cast',
      metric: 'color',
      priority: dominantCast === 'green' && castSeverity > 0.45 ? 'high' : 'medium',
      shortLiveHint:
        dominantCast === 'green'
          ? 'Luce verdastra neon — cerca luce naturale'
          : 'Luce troppo fredda — cerca illuminazione più neutra',
      problem:
        dominantCast === 'green'
          ? 'La luce artificiale introduce una dominante verdastra innaturale'
          : 'I colori risultano eccessivamente freddi e bluastri',
      whyItMatters:
        'Dominanti verdi o bluastre tolgono naturalezza alla foto e spengono incarnati e materiali.',
      howToFix:
        'Spostati lontano da neon/faretti freddi verso una luce naturale più neutra.',
    });
  } else if (chromaticClutter) {
    summary = 'Troppi colori disordinati che competono con il soggetto.';
    tips.push({
      id: 'color-clutter',
      metric: 'color',
      priority: 'medium',
      shortLiveHint: 'Troppi colori nello sfondo — semplifica',
      problem: 'Palette disordinata con troppi colori accesi che distraggono lo sguardo',
      whyItMatters:
        'Uno sfondo pieno di colori diversi toglie forza al soggetto principale e rende lo scatto caotico.',
      howToFix:
        'Cambia angolazione cercando uno sfondo più neutro (parete chiara/scura, legno o cielo) per far risaltare i colori del soggetto.',
    });
  } else if (isDullMuddy) {
    summary = 'Colori spenti o impastati.';
    tips.push({
      id: 'color-dull',
      metric: 'color',
      priority: colorfulness < 9 ? 'medium' : 'low',
      shortLiveHint: 'Colori spenti — cerca luce migliore o un accento',
      problem: 'La resa cromatica appare spenta, grigia o impastata',
      whyItMatters:
        'Colori privi di separazione e brillantezza rendono lo scatto piatto e poco coinvolgente.',
      howToFix:
        'Usa una luce più pulita (meglio naturale) e inquadra il soggetto contro uno sfondo che crei stacco cromatico.',
    });
  } else if (oversatRatio > 0.16) {
    summary = 'Alcuni colori sono eccessivamente saturi.';
    tips.push({
      id: 'color-oversat',
      metric: 'color',
      priority: 'low',
      shortLiveHint: 'Colori troppo carichi — evita luci neon dirette',
      problem: 'Saturazione eccessiva in alcune aree dell’immagine',
      whyItMatters: 'Colori troppo saturi fanno perdere sfumature e texture naturali.',
      howToFix: 'Evita luci colorate dirette molto intense o filtri troppo vividi.',
    });
  } else if (score >= 7.8) {
    strength = 'Palette cromatica pulita e armoniosa, senza dominanti fastidiose.';
  }

  return {
    metric: {
      key: 'color',
      label: 'Colori & Tonalità',
      score,
      status: scoreToStatus(score),
      summary,
    },
    meanSaturation: round1(meanSaturation * 100) / 100,
    colorfulness: round1(colorfulness),
    castStrength: round1(castSeverity * 100) / 100,
    dominantCast,
    hasMixedLighting,
    chromaticClutter,
    tips,
    strength,
  };
}
