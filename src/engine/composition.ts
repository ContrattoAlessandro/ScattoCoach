import type { CoachingTip, MetricResult, PhotoMode, SubjectBox } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';
import { extractSaliencyAndSubject, type SubjectMap } from './saliency';

export interface CompositionAnalysis {
  metric: MetricResult;
  focalPoint: { x: number; y: number };
  subjectBox: SubjectBox;
  ruleOfThirdsDistance: number;
  edgeCrowdingRatio: number;
  symmetryScore: number;
  clutterScore: number; // 0 (clean) .. 1 (chaotic)
  clutterLevel: 'low' | 'medium' | 'high';
  hasClearSubject: boolean;
  tips: CoachingTip[];
  strength?: string;
}

const POWER_POINTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 1 / 3 },
  { x: 1 / 3, y: 2 / 3 },
  { x: 2 / 3, y: 2 / 3 },
];

export function analyzeComposition(
  buffers: FrameBuffers,
  mode: PhotoMode,
  providedSubjectMap?: SubjectMap,
): CompositionAnalysis {
  const subjectMap = providedSubjectMap ?? extractSaliencyAndSubject(buffers);
  const { width, height, gray } = buffers;
  const {
    gridW,
    gridH,
    cellL,
    cellEdge,
    cellSaliency,
    subjectMask,
    focalPoint,
    subjectBox,
    subjectAreaRatio,
    subjectProminence,
    saliencyEntropy,
    fragmentationCount,
    bgClutterRatio,
    bgChaosRatio,
    bgBusyRatio,
    saliencyPeakCount,
    globalCoherence,
    negativeSpaceRatio,
    labContrastSpread,
    hasClearSubject,
    isEmptyScene,
  } = subjectMap;

  const focalX = focalPoint.x;
  const focalY = focalPoint.y;

  // 1. Horizontal symmetry score (0..1)
  let symDiff = 0;
  let symSamples = 0;
  const stepY = Math.max(1, Math.floor(height / 40));
  const stepX = Math.max(1, Math.floor(width / 40));
  for (let y = 0; y < height; y += stepY) {
    const row = y * width;
    for (let x = 0; x < Math.floor(width / 2); x += stepX) {
      const mirrorX = width - 1 - x;
      symDiff += Math.abs(gray[row + x] - gray[row + mirrorX]);
      symSamples++;
    }
  }
  const symmetryScore = symSamples > 0 ? clamp(1 - symDiff / symSamples / 90, 0, 1) : 0;

  // 2. Distance to nearest Rule-of-Thirds power point
  let nearestPoint = POWER_POINTS[0];
  let minDist = Infinity;
  for (const pt of POWER_POINTS) {
    const d = Math.hypot(focalX - pt.x, focalY - pt.y);
    if (d < minDist) {
      minDist = d;
      nearestPoint = pt;
    }
  }

  // 3. Visual clutter & figure-ground separation index (0 = super clean, 1 = chaotic)
  const entropyTerm = clamp((saliencyEntropy - 0.84) / 0.14, 0, 1);
  const prominenceTerm = clamp((2.15 - subjectProminence) / 1.15, 0, 1);
  const chaosTerm = clamp(bgChaosRatio / 0.32, 0, 1);
  const busyTerm = clamp((bgBusyRatio - 0.16) / 0.45, 0, 1);
  const bgDensityTerm = clamp((bgClutterRatio - 0.48) / 0.6, 0, 1);
  const fragTerm = clamp(
    Math.max((fragmentationCount - 2) / 4, (saliencyPeakCount - 4) / 8),
    0,
    1,
  );
  const noBreathTerm = clamp((0.18 - negativeSpaceRatio) / 0.18, 0, 1);

  let clutterScore =
    entropyTerm * 0.18 +
    prominenceTerm * 0.18 +
    chaosTerm * 0.14 +
    busyTerm * 0.22 +
    bgDensityTerm * 0.12 +
    fragTerm * 0.1 +
    noBreathTerm * 0.06;

  // Clean structured architecture (straight repeating geometry + symmetry) is organized, not messy clutter
  const isCleanArchitecturalSymmetry =
    mode === 'architecture' && globalCoherence >= 0.65 && symmetryScore >= 0.68;
  if (isCleanArchitecturalSymmetry) {
    clutterScore *= 0.35;
  } else if (mode === 'landscape' && negativeSpaceRatio >= 0.38 && bgChaosRatio < 0.12) {
    clutterScore *= 0.6;
  } else if (negativeSpaceRatio >= 0.5 && bgBusyRatio < 0.12 && fragmentationCount <= 2) {
    clutterScore = Math.min(clutterScore, 0.24);
  }
  clutterScore = clamp(clutterScore, 0, 1);

  const clutterLevel: 'low' | 'medium' | 'high' =
    clutterScore >= 0.55 ? 'high' : clutterScore >= 0.32 ? 'medium' : 'low';

  // 4. Localized border crowding, cut-off subject & corner bright distractors
  let topTouchCount = 0;
  let bottomTouchCount = 0;
  let leftTouchCount = 0;
  let rightTouchCount = 0;
  let totalSubjectCells = 0;

  let leftMass = 0;
  let rightMass = 0;
  let innerBgLumSum = 0;
  let innerBgLumCnt = 0;
  let innerBgSalSum = 0;
  let innerBgSalCnt = 0;

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      const sal = cellSaliency[idx];
      if (gx < gridW / 2) leftMass += sal;
      else rightMass += sal;

      if (subjectMask[idx] === 1) {
        totalSubjectCells++;
        if (gy === 0) topTouchCount++;
        if (gy === gridH - 1) bottomTouchCount++;
        if (gx === 0) leftTouchCount++;
        if (gx === gridW - 1) rightTouchCount++;
      } else if (gx > 0 && gx < gridW - 1 && gy > 0 && gy < gridH - 1) {
        innerBgLumSum += cellL[idx];
        innerBgLumCnt++;
        innerBgSalSum += sal;
        innerBgSalCnt++;
      }
    }
  }

  const innerBgMeanL = innerBgLumCnt > 0 ? innerBgLumSum / innerBgLumCnt : 50;
  const innerBgMeanSal = innerBgSalCnt > 0 ? innerBgSalSum / innerBgSalCnt : 0.2;

  // Subject cut-off check on left, right, top (bottom is natural for portraits/landscapes unless food/extreme)
  const subjectCutTop =
    hasClearSubject && (topTouchCount >= 2 || (topTouchCount >= 1 && subjectBox.minY <= 0.01 && focalY < 0.22));
  const subjectCutLeft =
    hasClearSubject && (leftTouchCount >= 2 || (leftTouchCount >= 1 && focalX < 0.22));
  const subjectCutRight =
    hasClearSubject && (rightTouchCount >= 2 || (rightTouchCount >= 1 && focalX > 0.78));
  const subjectCutBottom =
    hasClearSubject &&
    (mode === 'food' || focalY > 0.84) &&
    (bottomTouchCount >= 2 || focalY > 0.86);

  const subjectCutSides =
    (subjectCutTop ? 1 : 0) +
    (subjectCutLeft ? 1 : 0) +
    (subjectCutRight ? 1 : 0) +
    (subjectCutBottom ? 1 : 0);

  // Check localized border segments (6 segments per side) for distracting cut-off background objects or bright corner spots
  const checkSidePeakSal = (cells: number[]): number => {
    const segCount = Math.min(6, Math.max(2, Math.floor(cells.length / 3)));
    const segLen = Math.max(1, Math.floor(cells.length / segCount));
    let maxSeg = 0;
    for (let s = 0; s < segCount; s++) {
      let sum = 0;
      let cnt = 0;
      const start = s * segLen;
      const end = s === segCount - 1 ? cells.length : start + segLen;
      for (let k = start; k < end; k++) {
        const idx = cells[k];
        sum += cellSaliency[idx] * (cellEdge[idx] > 20 ? 1.15 : 0.85);
        cnt++;
      }
      if (cnt > 0 && sum / cnt > maxSeg) {
        maxSeg = sum / cnt;
      }
    }
    return maxSeg;
  };

  const topRow: number[] = [];
  const bottomRow: number[] = [];
  const leftCol: number[] = [];
  const rightCol: number[] = [];
  for (let gx = 0; gx < gridW; gx++) {
    topRow.push(gx);
    bottomRow.push((gridH - 1) * gridW + gx);
  }
  for (let gy = 0; gy < gridH; gy++) {
    leftCol.push(gy * gridW);
    rightCol.push(gy * gridW + (gridW - 1));
  }

  const peakBorderSal = Math.max(
    checkSidePeakSal(topRow),
    checkSidePeakSal(leftCol),
    checkSidePeakSal(rightCol),
    mode === 'food' ? checkSidePeakSal(bottomRow) : checkSidePeakSal(bottomRow) * 0.72,
  );
  const edgeCrowdingRatio = peakBorderSal / Math.max(0.18, innerBgMeanSal + 0.14);

  // Bright corner distractors (e.g., bright lamp/window edge pulling the eye out of frame)
  const cornerCoords = [
    [0, 0],
    [gridW - 1, 0],
    [0, gridH - 1],
    [gridW - 1, gridH - 1],
  ];
  let brightCornerDistractor = false;
  for (const [cx, cy] of cornerCoords) {
    const cIdx = cy * gridW + cx;
    if (subjectMask[cIdx] === 0 && cellL[cIdx] > 86 && cellL[cIdx] - innerBgMeanL > 30) {
      brightCornerDistractor = true;
      break;
    }
  }

  // 5. Subject scale / distance check
  const minIdealArea = mode === 'landscape' ? 0.025 : mode === 'architecture' ? 0.04 : 0.042;
  const isSubjectTooFar =
    !isEmptyScene &&
    hasClearSubject &&
    subjectAreaRatio < minIdealArea &&
    clutterScore > 0.22;

  const isSubjectCramped =
    !isEmptyScene &&
    totalSubjectCells > 0 &&
    subjectAreaRatio > 0.68 &&
    subjectCutSides >= 2;

  const isHeadroomExcessive =
    mode === 'portrait' && hasClearSubject && subjectBox.minY > 0.36 && focalY > 0.54;

  const isExtremeMargin =
    hasClearSubject &&
    (focalX < 0.16 || focalX > 0.84 || focalY < 0.14 || focalY > 0.86);

  const isSymmetryFriendly =
    (mode === 'architecture' || mode === 'portrait' || mode === 'food') &&
    symmetryScore > 0.72 &&
    Math.hypot(focalX - 0.5, focalY - 0.48) < 0.18 &&
    (globalCoherence > 0.5 || clutterScore < 0.35);

  // 6. Calibrated Realistic Scoring (baseline 5.6; earn high scores, penalize clutter & cuts strictly)
  let score = 5.6;

  if (isEmptyScene) {
    score = clamp(2.5 + labContrastSpread * 0.12, 2.2, 3.8);
  } else {
    // A. Figure-ground separation vs clutter
    if (clutterScore < 0.28 && (hasClearSubject || isCleanArchitecturalSymmetry)) {
      score += 1.55 * (1 - clutterScore / 0.34);
    } else if (clutterScore < 0.4) {
      score += 0.35 * (1 - (clutterScore - 0.28) / 0.12);
    } else {
      score -= clamp((clutterScore - 0.35) * 4.5, 0, 2.9);
    }

    if (!hasClearSubject && !isCleanArchitecturalSymmetry) {
      score -= 0.75;
    }

    // B. Subject scale / framing distance
    if (isSubjectTooFar) {
      score -= 1.35;
    } else if (isSubjectCramped) {
      score -= 1.25;
    } else if (hasClearSubject && subjectAreaRatio >= minIdealArea && subjectAreaRatio <= 0.55) {
      score += 0.35;
    }

    // C. Edge cut-offs and border distractors
    if (subjectCutSides > 0 || isExtremeMargin) {
      score -= clamp(1.3 + subjectCutSides * 0.65 + (isExtremeMargin ? 0.6 : 0), 1.4, 2.7);
    } else if (edgeCrowdingRatio > 1.38) {
      score -= clamp((edgeCrowdingRatio - 1.38) * 1.4, 0.3, 1.4);
    } else if (brightCornerDistractor) {
      score -= 0.75;
    } else {
      score += 0.4;
    }

    // D. Subject placement (Rule of Thirds / Symmetry) — ONLY if scene isn't chaotic!
    if ((hasClearSubject || isCleanArchitecturalSymmetry) && clutterScore < 0.52) {
      if (isSymmetryFriendly) {
        score += 1.05;
      } else if (minDist <= 0.1) {
        score += 0.95;
      } else if (minDist <= 0.15) {
        score += 0.45;
      } else if (minDist > 0.21) {
        score -= clamp((minDist - 0.21) * 4.8, 0, 1.35);
      }
    }

    // E. Portrait headroom & left-right visual balance
    if (isHeadroomExcessive) {
      score -= 1.0;
    }

    const lrImbalance =
      leftMass + rightMass > 0 ? Math.abs(leftMass - rightMass) / (leftMass + rightMass) : 0;
    if (lrImbalance > 0.58 && minDist > 0.16 && !isSymmetryFriendly) {
      score -= 0.65;
    }

    // F. Negative space / breathing room reward
    if (negativeSpaceRatio >= 0.2 && clutterScore < 0.38) {
      score += 0.35;
    }
  }

  score = round1(clamp(score, 1, 9.2));

  // 7. Actionable Italian tips prioritized by real-world impact
  const tips: CoachingTip[] = [];
  let summary = 'Buon equilibrio visivo e soggetto ben isolato dallo sfondo.';
  let strength: string | undefined;

  if (isEmptyScene) {
    summary = 'Scena vuota o priva di un soggetto riconoscibile.';
    tips.push({
      id: 'comp-empty',
      metric: 'composition',
      priority: 'high',
      shortLiveHint: 'Inquadra un soggetto chiaro',
      problem: 'La scena non presenta un punto di interesse evidente',
      whyItMatters:
        'Senza un soggetto principale che emerga, la foto appare vuota o casuale e l’occhio non sa dove posarsi.',
      howToFix:
        'Avvicinati all’elemento che vuoi raccontare oppure cambia angolazione per farlo staccare nettamente dallo sfondo.',
    });
  } else {
    if (clutterScore >= 0.44 || (!hasClearSubject && !isCleanArchitecturalSymmetry)) {
      const severe = clutterScore >= 0.58 || (!hasClearSubject && clutterScore >= 0.45);
      summary = severe
        ? 'Sfondo troppo caotico: manca un soggetto che emerga chiaramente.'
        : 'Sfondo un po’ affollato: vari elementi competono con il soggetto.';
      tips.push({
        id: 'comp-clutter',
        metric: 'composition',
        priority: severe ? 'high' : 'medium',
        shortLiveHint: severe
          ? 'Sfondo caotico — semplifica o avvicinati'
          : 'Ripulisci lo sfondo cambiando angolo',
        problem: severe
          ? 'Sfondo disordinato e troppi elementi che distraggono dal soggetto'
          : 'Lo sfondo è visivamente affollato e riduce l’impatto del soggetto',
        whyItMatters:
          'Quando soggetto e sfondo hanno la stessa complessità visiva, lo scatto appare confuso e amatoriale.',
        howToFix:
          'Avvicinati al soggetto, spostati lateralmente per cercare una parete o uno sfondo più uniforme alle sue spalle, oppure rimuovi gli oggetti superflui.',
      });
    }

    if (subjectCutSides > 0 || isExtremeMargin || edgeCrowdingRatio > 1.48 || brightCornerDistractor) {
      const cutDirection = subjectCutTop
        ? 'in alto'
        : subjectCutLeft
          ? 'a sinistra'
          : subjectCutRight
            ? 'a destra'
            : subjectCutBottom
              ? 'in basso'
              : 'sui bordi';
      const severeCut = subjectCutSides > 0 || isExtremeMargin;
      if (tips.length === 0) {
        summary = severeCut
          ? `Soggetto tagliato o troppo schiacciato ${cutDirection}.`
          : 'Elementi di disturbo o macchie chiare sui bordi dell’inquadratura.';
      }
      tips.push({
        id: 'comp-edges',
        metric: 'composition',
        priority: severeCut ? 'high' : 'medium',
        shortLiveHint: severeCut
          ? `Tagliato ${cutDirection} — fai un passo indietro`
          : 'Ripulisci i bordi da oggetti di disturbo',
        problem: severeCut
          ? `Il soggetto principale risulta tagliato o schiacciato ${cutDirection}`
          : 'Elementi luminosi o oggetti tagliati sui margini distraggono lo sguardo',
        whyItMatters:
          'Tagli involontari o distrattori vicino ai bordi danno subito l’impressione di una foto scattata di fretta.',
        howToFix:
          'Fai un passo indietro per lasciare respiro attorno al soggetto e ruota leggermente la camera per escludere gli oggetti tagliati ai margini.',
      });
    } else if (isSubjectTooFar) {
      if (tips.length === 0) {
        summary = 'Soggetto troppo piccolo e lontano rispetto al resto della scena.';
      }
      tips.push({
        id: 'comp-too-far',
        metric: 'composition',
        priority: 'medium',
        shortLiveHint: 'Avvicinati — soggetto troppo piccolo',
        problem: 'Il soggetto principale occupa una porzione troppo piccola della foto',
        whyItMatters:
          'Un soggetto lontano si perde nello sfondo e riduce forza e leggibilità dello scatto.',
        howToFix:
          'Avvicinati fisicamente di qualche passo (meglio dello zoom digitale) in modo che il soggetto riempia meglio l’inquadratura.',
      });
    } else if (isSubjectCramped) {
      if (tips.length === 0) {
        summary = 'Inquadratura troppo stretta: il soggetto soffoca nei margini.';
      }
      tips.push({
        id: 'comp-cramped',
        metric: 'composition',
        priority: 'medium',
        shortLiveHint: 'Allontanati — inquadratura troppo stretta',
        problem: 'Il soggetto è troppo vicino ai margini e manca spazio intorno',
        whyItMatters:
          'Un minimo di aria intorno al soggetto rende la composizione molto più ordinata e leggibile.',
        howToFix: 'Fai un passo indietro per dare margine pulito attorno al soggetto.',
      });
    }

    if (isHeadroomExcessive) {
      tips.push({
        id: 'comp-headroom',
        metric: 'composition',
        priority: 'medium',
        shortLiveHint: 'Troppo vuoto sopra — abbassa il telefono',
        problem: 'C’è troppo spazio vuoto sopra la testa del soggetto',
        whyItMatters:
          'Lasciare metà inquadratura vuota sopra un ritratto sbilancia la composizione e rimpicciolisce il soggetto.',
        howToFix:
          'Inclina leggermente verso il basso portando il volto vicino alla linea superiore della griglia dei terzi.',
      });
    } else if (
      tips.length === 0 &&
      hasClearSubject &&
      !isSymmetryFriendly &&
      minDist > 0.19
    ) {
      const dx = nearestPoint.x - focalX;
      const dy = nearestPoint.y - focalY;
      let directionHint = 'Allinea il soggetto alla griglia dei terzi';
      let moveAction =
        'Usa la griglia 3×3 e porta il soggetto principale vicino a uno dei quattro incroci.';

      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx > 0.06) {
          directionHint = 'Sposta l’inquadratura un po’ a sinistra';
          moveAction =
            'Ruota o sposta leggermente la fotocamera verso sinistra per portare il soggetto sull’incrocio della regola dei terzi.';
        } else if (dx < -0.06) {
          directionHint = 'Sposta l’inquadratura un po’ a destra';
          moveAction =
            'Ruota o sposta leggermente la fotocamera verso destra per collocare il soggetto su un punto di forza dei terzi.';
        }
      } else if (dy > 0.06) {
        directionHint = 'Alza leggermente l’inquadratura';
        moveAction =
          'Inclina o solleva leggermente il telefono per bilanciare meglio il soggetto nella parte superiore.';
      } else if (dy < -0.06) {
        directionHint = 'Abbassa leggermente l’inquadratura';
        moveAction =
          'Inclina leggermente verso il basso per collocare il soggetto su una linea dei terzi più armoniosa.';
      }

      summary = 'Soggetto pulito ma posizionabile in modo più dinamico.';
      tips.push({
        id: 'comp-thirds',
        metric: 'composition',
        priority: 'low',
        shortLiveHint: directionHint,
        problem: 'Posizionamento del soggetto migliorabile rispetto ai punti di forza',
        whyItMatters:
          'Collocare il soggetto vicino agli incroci della regola dei terzi rende la foto più equilibrata e piacevole.',
        howToFix: moveAction,
      });
    }

    if (tips.length === 0 && score >= 7.6) {
      strength = isSymmetryFriendly
        ? 'Composizione simmetrica ordinata e pulita senza disturbi.'
        : 'Soggetto ben isolato dallo sfondo e posizionato con margini puliti.';
    } else if (tips.length === 0) {
      summary = 'Composizione discreta, migliorabile semplificando ulteriormente lo sfondo.';
    }
  }

  return {
    metric: {
      key: 'composition',
      label: 'Composizione',
      score,
      status: scoreToStatus(score),
      summary,
    },
    focalPoint: { x: round1(focalX * 100) / 100, y: round1(focalY * 100) / 100 },
    subjectBox: {
      minX: round1(subjectBox.minX * 100) / 100,
      maxX: round1(subjectBox.maxX * 100) / 100,
      minY: round1(subjectBox.minY * 100) / 100,
      maxY: round1(subjectBox.maxY * 100) / 100,
    },
    ruleOfThirdsDistance: round1(minDist * 100) / 100,
    edgeCrowdingRatio: round1(edgeCrowdingRatio),
    symmetryScore: round1(symmetryScore),
    clutterScore: round1(clutterScore * 100) / 100,
    clutterLevel,
    hasClearSubject,
    tips,
    strength,
  };
}
