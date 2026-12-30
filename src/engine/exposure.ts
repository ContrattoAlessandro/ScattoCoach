import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';
import { extractSaliencyAndSubject, type SubjectMap } from './saliency';

export interface ExposureAnalysis {
  metric: MetricResult;
  histogram: number[]; // 32 normalized bins
  meanLuminance: number;
  subjectMeanLuminance: number;
  shadowClipRatio: number;
  highlightClipRatio: number;
  localBlownRatio: number;
  dynamicRange: number;
  isBacklit: boolean;
  isHazy: boolean;
  isHarsh: boolean;
  lightingQuality: string;
  tips: CoachingTip[];
  strength?: string;
}

export function analyzeExposure(
  buffers: FrameBuffers,
  mode: PhotoMode,
  providedSubjectMap?: SubjectMap,
): ExposureAnalysis {
  const subjectMap = providedSubjectMap ?? extractSaliencyAndSubject(buffers);
  const { width, height, gray, noiseSigma } = buffers;
  const total = width * height;
  const bins256 = new Uint32Array(256);

  let sumY = 0;
  let shadowClip = 0;
  let highlightClip = 0;
  let midtoneCount = 0;

  let subjectSum = 0;
  let subjectCount = 0;
  let subjectShadowClip = 0;
  let subjectHighlightClip = 0;
  let bgSum = 0;
  let bgCount = 0;

  const useSubjectMask = subjectMap.hasClearSubject && subjectMap.subjectAreaRatio >= 0.03;
  const { gridW, gridH, subjectMask, cellLum } = subjectMap;

  const cxMin = Math.floor(width * 0.28);
  const cxMax = Math.floor(width * 0.72);
  const cyMin = Math.floor(height * 0.25);
  const cyMax = Math.floor(height * 0.75);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const gy = Math.min(gridH - 1, ((y * gridH) / height) | 0);
    const cellRow = gy * gridW;
    const inCy = y >= cyMin && y <= cyMax;

    for (let x = 0; x < width; x++) {
      const lum = gray[row + x];
      const idx = clamp(Math.round(lum), 0, 255);
      bins256[idx]++;
      sumY += lum;

      if (lum < 14) shadowClip++;
      if (lum > 244) highlightClip++;
      if (lum >= 45 && lum <= 210) midtoneCount++;

      let isSub = false;
      if (useSubjectMask) {
        const gx = Math.min(gridW - 1, ((x * gridW) / width) | 0);
        isSub = subjectMask[cellRow + gx] === 1;
      } else {
        isSub = inCy && x >= cxMin && x <= cxMax;
      }

      if (isSub) {
        subjectSum += lum;
        subjectCount++;
        if (lum < 18) subjectShadowClip++;
        if (lum > 242) subjectHighlightClip++;
      } else {
        bgSum += lum;
        bgCount++;
      }
    }
  }

  const meanLuminance = total > 0 ? sumY / total : 128;
  const shadowClipRatio = total > 0 ? shadowClip / total : 0;
  const highlightClipRatio = total > 0 ? highlightClip / total : 0;
  const midtoneRatio = total > 0 ? midtoneCount / total : 0.6;
  const subjectMeanLuminance = subjectCount > 0 ? subjectSum / subjectCount : meanLuminance;
  const bgMeanLuminance = bgCount > 0 ? bgSum / bgCount : meanLuminance;
  const subjectShadowRatio = subjectCount > 0 ? subjectShadowClip / subjectCount : 0;
  const subjectHighlightRatio = subjectCount > 0 ? subjectHighlightClip / subjectCount : 0;

  // Local blown highlight hotspots (e.g., blown window or flash reflection on 2-8% of cells)
  let blownCells = 0;
  for (let i = 0; i < cellLum.length; i++) {
    if (cellLum[i] > 242) blownCells++;
  }
  const localBlownRatio = cellLum.length > 0 ? blownCells / cellLum.length : 0;

  // Percentiles: p02, p05, p25, p75, p95, p98
  let acc = 0;
  let p02 = 0;
  let p05 = 0;
  let p25 = 0;
  let p75 = 255;
  let p95 = 255;
  let p98 = 255;

  const t02 = total * 0.02;
  const t05 = total * 0.05;
  const t25 = total * 0.25;
  const t75 = total * 0.75;
  const t95 = total * 0.95;
  const t98 = total * 0.98;

  let got02 = false;
  let got05 = false;
  let got25 = false;
  let got75 = false;
  let got95 = false;

  for (let i = 0; i < 256; i++) {
    acc += bins256[i];
    if (!got02 && acc >= t02) {
      p02 = i;
      got02 = true;
    }
    if (!got05 && acc >= t05) {
      p05 = i;
      got05 = true;
    }
    if (!got25 && acc >= t25) {
      p25 = i;
      got25 = true;
    }
    if (!got75 && acc >= t75) {
      p75 = i;
      got75 = true;
    }
    if (!got95 && acc >= t95) {
      p95 = i;
      got95 = true;
    }
    if (acc >= t98) {
      p98 = i;
      break;
    }
  }

  const dynamicRange = p95 - p05;
  const fullSpan = p98 - p02;
  const iqr = p75 - p25;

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

  // Lighting defect flags
  const idealCenter = mode === 'portrait' || mode === 'food' ? 132 : 124;
  const lumDeviation = Math.abs(meanLuminance - idealCenter);

  // Backlight requires a bright background/sky/window overwhelming a dark subject
  // (do not false-trigger on dark architectural doorways/windows against a well-exposed stone wall)
  const isArchitecturalDarkOpening =
    mode === 'architecture' && highlightClipRatio < 0.03 && shadowClipRatio < 0.06 && bgMeanLuminance < 205;
  const isBacklit =
    !isArchitecturalDarkOpening &&
    ((subjectMeanLuminance < 88 &&
      bgMeanLuminance - subjectMeanLuminance > 38 &&
      (bgMeanLuminance > 152 || mode === 'portrait')) ||
      (shadowClipRatio > 0.14 && highlightClipRatio > 0.08));

  // Hazy/veiled glare requires lifted washed-out blacks AND compressed true tonal span (p98 - p02)
  // so soft-lit portraits (where a bright face occupies ~4-6% of pixels) are NOT mislabeled hazy
  const isHazy =
    p02 > 46 && fullSpan < 112 && dynamicRange < 105 && meanLuminance < 195 && meanLuminance > 65;
  // Clean minimalist photos or soft-lit portraits have narrow IQR from smooth bokeh/table,
  // yet healthy full tonal span (p98 - p02 >= 115)
  const effectiveSpan = Math.max(dynamicRange, fullSpan * 0.92);
  const isFlat =
    !isHazy &&
    (effectiveSpan < 88 || (effectiveSpan < 110 && iqr < 22)) &&
    lumDeviation < 60;
  const isHarsh = shadowClipRatio > 0.1 && highlightClipRatio > 0.045 && midtoneRatio < 0.5;
  const isDimMuddy = meanLuminance < 94 && p95 < 175 && meanLuminance >= 48;
  const isHighNoise = noiseSigma > 5.5;
  const isLocalBlown = localBlownRatio >= 0.03 && highlightClipRatio < 0.15;

  // Calibrated Realistic Scoring (baseline 7.2; rich tones earn up to ~9.0, defects drop sharply)
  let score = 7.2;

  if (lumDeviation > 22) {
    score -= clamp(((lumDeviation - 22) / 68) * 4.8, 0, 5.2);
  }

  // Tighter highlight & local hotspot clipping
  if (highlightClipRatio > 0.025) {
    score -= clamp((highlightClipRatio - 0.025) * 18, 0, 4.2);
  }
  if (isLocalBlown) {
    score -= clamp((localBlownRatio - 0.02) * 14, 0.35, 1.8);
  }

  // Tighter shadow crushing
  if (shadowClipRatio > 0.06) {
    score -= clamp((shadowClipRatio - 0.06) * 11, 0, 3.8);
  }

  // Subject-specific exposure & backlighting
  if (isBacklit) {
    score -= mode === 'portrait' ? 2.4 : 1.7;
  } else if (!isArchitecturalDarkOpening && (subjectMeanLuminance < 72 || subjectShadowRatio > 0.25)) {
    score -= clamp(((72 - subjectMeanLuminance) / 30) * 1.4 + subjectShadowRatio * 1.6, 0.4, 2.2);
  } else if (subjectMeanLuminance > 212 || subjectHighlightRatio > 0.12) {
    score -= clamp(
      ((subjectMeanLuminance - 212) / 35) * 1.4 + subjectHighlightRatio * 2.2,
      0.4,
      2.2,
    );
  }

  // Flat, hazy, harsh, or dim noisy indoor light
  if (isHazy) {
    score -= clamp(((p02 - 32) / 34) * 1.6 + ((125 - dynamicRange) / 80) * 1.3, 0.9, 2.8);
  } else if (isFlat) {
    score -= clamp(
      ((102 - Math.min(102, dynamicRange)) / 70) * 1.6 + Math.max(0, (30 - iqr) / 30) * 0.9,
      0.4,
      2.3,
    );
  }

  if (isHarsh) {
    score -= 1.5;
  }

  if (isDimMuddy) {
    score -= clamp(((96 - meanLuminance) / 42 + (185 - p95) / 70) * 0.9, 0.5, 2.0);
  }

  if (isHighNoise) {
    score -= clamp((noiseSigma - 5.5) * 0.22, 0.3, 2.2);
  }

  // Earn bonus for genuinely rich, clean, well-balanced lighting
  if (
    !isBacklit &&
    !isHazy &&
    !isFlat &&
    !isHarsh &&
    !isDimMuddy &&
    !isLocalBlown &&
    noiseSigma < 4.5 &&
    highlightClipRatio < 0.035 &&
    shadowClipRatio < 0.07 &&
    effectiveSpan >= 106 &&
    lumDeviation < 34
  ) {
    const drBonus = clamp((effectiveSpan - 98) / 62, 0, 1) * 1.15;
    // Use IQR bonus when midtones are spread, or clean subject-pop bonus on minimalist uniform backgrounds
    const iqrBonus = clamp((iqr - 20) / 45, 0, 1) * 0.55;
    const subjectPopBonus =
      useSubjectMask && subjectMeanLuminance > bgMeanLuminance + 8 && subjectMeanLuminance < 198
        ? 0.45
        : 0;
    const softPortraitBonus =
      mode === 'portrait' && fullSpan >= 115 && subjectMeanLuminance >= 100 && subjectMeanLuminance <= 190
        ? 0.35
        : 0;
    score += Math.min(1.85, drBonus + iqrBonus + subjectPopBonus + softPortraitBonus);
  }

  score = round1(clamp(score, 1, 9.2));

  // Actionable tips & lighting quality label
  const tips: CoachingTip[] = [];
  let summary = 'Esposizione equilibrata con buona gamma tonale.';
  let lightingQuality = 'Equilibrata';
  let strength: string | undefined;

  if (meanLuminance < 62 || shadowClipRatio > 0.26) {
    lightingQuality = 'Troppo buia';
    summary = 'Immagine sottoesposta e troppo scura.';
    tips.push({
      id: 'exp-dark',
      metric: 'exposure',
      priority: meanLuminance < 48 || shadowClipRatio > 0.36 ? 'high' : 'medium',
      shortLiveHint: 'Troppo buia — cerca più luce',
      problem: 'La foto è sottoesposta e perde dettagli nelle ombre',
      whyItMatters:
        'Con poca luce le ombre si chiudono e il sensore del telefono genera grana e colori impastati.',
      howToFix:
        'Avvicinati a una finestra o a una fonte di luce morbida, ruota il soggetto verso la luce oppure tocca il soggetto sullo schermo per alzare l’esposizione.',
    });
  } else if (meanLuminance > 195 || highlightClipRatio > 0.14 || (isLocalBlown && !isBacklit)) {
    lightingQuality = 'Luci bruciate';
    summary = isLocalBlown
      ? 'Zone locali bruciate (finestra, lampada o riflessi completamente bianchi).'
      : 'Alte luci bruciate o immagine sovraesposta.';
    tips.push({
      id: 'exp-bright',
      metric: 'exposure',
      priority: meanLuminance > 212 || highlightClipRatio > 0.22 || localBlownRatio > 0.08 ? 'high' : 'medium',
      shortLiveHint: 'Luci bruciate — evita riflessi o abbassa luce',
      problem: isLocalBlown
        ? 'Alcune aree luminose (finestre o riflessi) risultano completamente bruciate'
        : 'Le alte luci sono bruciate (sovraesposizione)',
      whyItMatters:
        'Le zone completamente bianche distolgono subito l’attenzione dal soggetto e non conservano alcun dettaglio.',
      howToFix:
        'Cambia angolazione per escludere finestre o lampade dirette dallo sfondo e tocca la zona chiara per abbassare l’esposizione.',
    });
  } else if (isBacklit) {
    lightingQuality = 'Controluce';
    summary = 'Forte controluce: il soggetto resta in ombra rispetto allo sfondo.';
    tips.push({
      id: 'exp-backlight',
      metric: 'exposure',
      priority: mode === 'portrait' || bgMeanLuminance - subjectMeanLuminance > 55 ? 'high' : 'medium',
      shortLiveHint: 'Controluce — ruota rispetto alla luce',
      problem: 'Il soggetto è in ombra perché la luce arriva da dietro',
      whyItMatters:
        'Lo sfondo luminoso inganna l’esposimetro lasciando il soggetto scuro, spento e poco leggibile.',
      howToFix:
        'Ruota di 45°–90° in modo che la luce colpisca il soggetto di lato o frontalmente anziché dalle spalle.',
    });
  } else if (isDimMuddy || isHighNoise) {
    lightingQuality = 'Scarsa / Rumorosa';
    summary = isHighNoise
      ? 'Luce ambientale scarsa con evidente rumore digitale (grana ISO).'
      : 'Interno poco illuminato: luce fioca e immagine spenta.';
    tips.push({
      id: 'exp-lowlight-noise',
      metric: 'exposure',
      priority: noiseSigma > 9 || meanLuminance < 75 ? 'high' : 'medium',
      shortLiveHint: 'Poca luce — avvicinati a una finestra',
      problem: isHighNoise
        ? 'L’immagine presenta molta grana/rumore per mancanza di luce'
        : 'La luce ambientale è troppo debole e rende i toni spenti',
      whyItMatters:
        'In interni poco illuminati il telefono alza gli ISO distruggendo dettagli fini e brillantezza.',
      howToFix:
        'Sposta il soggetto vicino a una finestra o a una lampada diffusa e tieni il telefono ben fermo.',
    });
  } else if (isHarsh) {
    lightingQuality = 'Luce dura';
    summary = 'Luce troppo dura: ombre chiuse e riflessi molto forti.';
    tips.push({
      id: 'exp-harsh',
      metric: 'exposure',
      priority: 'medium',
      shortLiveHint: 'Luce troppo dura — cerca ombra morbida',
      problem: 'Contrasto eccessivo da luce diretta dura (ombre nette e luci bruciate)',
      whyItMatters:
        'La luce diretta dall’alto o il flash frontale creano ombre dure poco lusinghiere e appiattiscono le sfumature.',
      howToFix:
        'Spostati in una zona di ombra aperta, usa luce laterale filtrata da una tenda o disattiva il flash diretto.',
    });
  } else if (isHazy || isFlat) {
    lightingQuality = isHazy ? 'Velata / Foschia' : 'Piatta';
    summary = isHazy
      ? 'Immagine velata con neri slavati (possibile lente sporca o riflesso).'
      : 'Contrasto basso: luce piatta e priva di profondità.';
    tips.push({
      id: 'exp-flat',
      metric: 'exposure',
      priority: isHazy ? 'medium' : 'low',
      shortLiveHint: isHazy ? 'Immagine velata — pulisci la lente' : 'Luce piatta — cerca luce laterale',
      problem: isHazy
        ? 'I neri risultano grigi e l’immagine appare velata (possibile ditata sulla lente o riflesso)'
        : 'La luce è piatta con poca separazione tra luci e ombre',
      whyItMatters:
        'Senza neri puliti e luce direzionale la foto perde contrasto, tridimensionalità e carattere.',
      howToFix: isHazy
        ? 'Pulisci bene la lente della fotocamera con un panno morbido ed evita di puntare verso lampade o sole diretto.'
        : 'Cerca una luce che arrivi di lato (es. da una finestra) per modellare il soggetto con ombre morbide.',
    });
  } else if (!isArchitecturalDarkOpening && subjectMeanLuminance < 78) {
    lightingQuality = 'Soggetto scuro';
    summary = 'Il soggetto principale è leggermente sottoesposto.';
    tips.push({
      id: 'exp-subject-dark',
      metric: 'exposure',
      priority: 'medium',
      shortLiveHint: 'Illumina meglio il soggetto',
      problem: 'Il soggetto è troppo in ombra rispetto al resto della scena',
      whyItMatters:
        'L’occhio viene attratto dalle zone luminose: se il soggetto è scuro perde importanza nella foto.',
      howToFix:
        'Orienta il soggetto verso la fonte luminosa principale oppure tocca il soggetto sullo schermo per schiarirlo.',
    });
  } else if (score >= 7.8) {
    lightingQuality = 'Ottima';
    strength = 'Ottima gestione della luce, con gamma tonale ricca e dettagli puliti in luci e ombre.';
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
    subjectMeanLuminance,
    shadowClipRatio,
    highlightClipRatio,
    localBlownRatio,
    dynamicRange,
    isBacklit,
    isHazy,
    isHarsh,
    lightingQuality,
    tips,
    strength,
  };
}
