import type { CoachingTip, MetricResult, PhotoMode } from '../types/analysis';
import { clamp, round1, scoreToStatus, type FrameBuffers } from './imageUtils';

export interface CompositionAnalysis {
  metric: MetricResult;
  focalPoint: { x: number; y: number };
  ruleOfThirdsDistance: number;
  edgeCrowdingRatio: number;
  symmetryScore: number;
  tips: CoachingTip[];
  strength?: string;
}

const POWER_POINTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 1 / 3 },
  { x: 1 / 3, y: 2 / 3 },
  { x: 2 / 3, y: 2 / 3 },
];

export function analyzeComposition(buffers: FrameBuffers, mode: PhotoMode): CompositionAnalysis {
  const { width, height, rgba, gray, gradMag } = buffers;
  const total = width * height;

  // Global mean luminance for local contrast term
  let sumLum = 0;
  for (let i = 0; i < total; i++) sumLum += gray[i];
  const meanLum = total > 0 ? sumLum / total : 128;

  // Build saliency map on a 6x6 grid + pixel-level border crowding
  const gridN = 6;
  const cellEnergy = new Float32Array(gridN * gridN);
  const cellXSum = new Float32Array(gridN * gridN);
  const cellYSum = new Float32Array(gridN * gridN);

  const borderX = Math.max(2, Math.floor(width * 0.07));
  const borderY = Math.max(2, Math.floor(height * 0.07));

  let totalEnergy = 0;
  let borderEnergy = 0;
  let borderPixels = 0;
  let innerPixels = 0;

  let leftBorderEnergy = 0;
  let rightBorderEnergy = 0;
  let topBorderEnergy = 0;
  let bottomBorderEnergy = 0;
  let leftBorderPx = 0;
  let rightBorderPx = 0;
  let topBorderPx = 0;
  let bottomBorderPx = 0;

  let leftEnergy = 0;
  let rightEnergy = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    const gyIdx = Math.min(gridN - 1, Math.floor((y / height) * gridN));
    const isTopBorder = y < borderY;
    const isBottomBorder = y >= height - borderY;

    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      const edgeTerm = Math.min(gradMag[idx] / 260, 2.0);
      const contrastTerm = Math.abs(gray[idx] - meanLum) / 140;
      const saliency = edgeTerm * 0.62 + contrastTerm * 0.24 + sat * 0.35;

      const gxIdx = Math.min(gridN - 1, Math.floor((x / width) * gridN));
      const cellIdx = gyIdx * gridN + gxIdx;

      cellEnergy[cellIdx] += saliency;
      cellXSum[cellIdx] += saliency * (x / width);
      cellYSum[cellIdx] += saliency * (y / height);
      totalEnergy += saliency;

      const isLeftBorder = x < borderX;
      const isRightBorder = x >= width - borderX;
      const isBorder = isTopBorder || isBottomBorder || isLeftBorder || isRightBorder;
      if (isBorder) {
        borderEnergy += saliency;
        borderPixels++;
        if (isLeftBorder) {
          leftBorderEnergy += saliency;
          leftBorderPx++;
        }
        if (isRightBorder) {
          rightBorderEnergy += saliency;
          rightBorderPx++;
        }
        if (isTopBorder) {
          topBorderEnergy += saliency;
          topBorderPx++;
        }
        if (isBottomBorder) {
          bottomBorderEnergy += saliency;
          bottomBorderPx++;
        }
      } else {
        innerPixels++;
      }

      if (x < width / 2) leftEnergy += saliency;
      else rightEnergy += saliency;
    }
  }

  // Find salient subject centroid from peak cells significantly above background energy
  const cellList = Array.from(cellEnergy, (energy, idx) => ({ idx, energy }));
  cellList.sort((a, b) => b.energy - a.energy);
  const peakEnergy = cellList[0]?.energy ?? 0;
  const salientThreshold = peakEnergy * 0.55;
  const topCells = cellList
    .filter((c) => c.energy >= salientThreshold && c.energy > 0)
    .slice(0, 4);

  let topEnergySum = 0;
  let focalX = 0.5;
  let focalY = 0.5;

  if (topCells.length > 0) {
    let wx = 0;
    let wy = 0;
    for (const c of topCells) {
      topEnergySum += c.energy;
      wx += cellXSum[c.idx];
      wy += cellYSum[c.idx];
    }
    if (topEnergySum > 0) {
      focalX = clamp(wx / topEnergySum, 0.04, 0.96);
      focalY = clamp(wy / topEnergySum, 0.04, 0.96);
    }
  }

  // Horizontal symmetry score (0..1)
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
  const symmetryScore = symSamples > 0 ? clamp(1 - symDiff / symSamples / 95, 0, 1) : 0;

  // Distance to nearest Rule-of-Thirds power point
  let nearestPoint = POWER_POINTS[0];
  let minDist = Infinity;
  for (const pt of POWER_POINTS) {
    const d = Math.hypot(focalX - pt.x, focalY - pt.y);
    if (d < minDist) {
      minDist = d;
      nearestPoint = pt;
    }
  }

  // Border crowding ratio: check both overall border and worst single margin (detects cut-off subject on one side)
  const avgBorder = borderPixels > 0 ? borderEnergy / borderPixels : 0;
  const avgInner = innerPixels > 0 ? (totalEnergy - borderEnergy) / innerPixels : 0.0001;
  const maxSideBorder = Math.max(
    leftBorderPx > 0 ? leftBorderEnergy / leftBorderPx : 0,
    rightBorderPx > 0 ? rightBorderEnergy / rightBorderPx : 0,
    topBorderPx > 0 ? topBorderEnergy / topBorderPx : 0,
    bottomBorderPx > 0 ? bottomBorderEnergy / bottomBorderPx : 0,
  );
  const edgeCrowdingRatio =
    avgInner > 0.0001 ? Math.max(avgBorder / avgInner, (maxSideBorder / avgInner) * 0.85) : 0;

  // Subject distinctiveness (is the frame totally empty/uniform?)
  const avgCellEnergy = totalEnergy / (gridN * gridN);
  const peakConcentration = avgCellEnergy > 0.001 ? topCells[0].energy / avgCellEnergy : 1;
  const meanEnergyPerPixel = total > 0 ? totalEnergy / total : 0;

  // Compute score
  let score = 8.4;

  const isSymmetryFriendly =
    (mode === 'architecture' || mode === 'portrait') &&
    symmetryScore > 0.72 &&
    Math.hypot(focalX - 0.5, focalY - 0.45) < 0.16;

  if (meanEnergyPerPixel < 0.06) {
    // Almost blank/uniform wall or lens covered
    score = 3.0;
  } else {
    if (isSymmetryFriendly) {
      score += 1.0;
    } else {
      // Reward proximity to rule of thirds power point (max good dist ~0.12)
      if (minDist <= 0.11) {
        score += 1.0;
      } else if (minDist <= 0.2) {
        score += 0.2;
      } else {
        score -= clamp((minDist - 0.2) * 8.0, 0, 2.6);
      }
    }

    // Penalize heavy border crowding (subject cut off or cluttered frame edges)
    if (edgeCrowdingRatio > 1.12) {
      score -= clamp((edgeCrowdingRatio - 1.12) * 3.6, 0, 2.8);
    }

    // Penalize focal point pushed into extreme margin
    if (focalX < 0.15 || focalX > 0.85 || focalY < 0.15 || focalY > 0.85) {
      score -= 1.8;
    }

    // Slight penalty for extreme left/right imbalance unless clearly intentional
    const lrRatio =
      leftEnergy + rightEnergy > 0
        ? Math.abs(leftEnergy - rightEnergy) / (leftEnergy + rightEnergy)
        : 0;
    if (lrRatio > 0.58 && minDist > 0.16) {
      score -= 0.9;
    }

    // Reward clear focal separation
    if (peakConcentration > 1.45 && edgeCrowdingRatio < 1.0) {
      score += 0.4;
    }
  }

  score = round1(clamp(score, 1, 10));

  const tips: CoachingTip[] = [];
  let summary = 'Buon equilibrio visivo e posizionamento del soggetto.';
  let strength: string | undefined;

  if (meanEnergyPerPixel < 0.06) {
    summary = 'Manca un soggetto ben riconoscibile nella scena.';
    tips.push({
      id: 'comp-empty',
      metric: 'composition',
      priority: 'high',
      shortLiveHint: 'Inquadra un soggetto più chiaro',
      problem: 'La scena non presenta un punto di interesse evidente',
      whyItMatters:
        'Senza un soggetto principale ben distinto, l’occhio di chi guarda non sa dove posarsi.',
      howToFix:
        'Avvicinati all’elemento che vuoi fotografare o scegli un punto di vista in cui il soggetto stacchi chiaramente dallo sfondo.',
    });
  } else if (edgeCrowdingRatio > 1.18 || focalX < 0.15 || focalX > 0.85 || focalY < 0.15 || focalY > 0.85) {
    summary = 'Soggetto troppo vicino ai bordi o margini affollati.';
    tips.push({
      id: 'comp-edges',
      metric: 'composition',
      priority: 'high',
      shortLiveHint: 'Allontanati — bordi troppo affollati',
      problem: 'Elementi importanti sono schiacciati contro i bordi dell’inquadratura',
      whyItMatters:
        'I soggetti tagliati o i dettagli di disturbo sui margini creano tensione visiva e fanno sembrare lo scatto frettoloso.',
      howToFix:
        'Fai un passo indietro per dare “respiro” intorno al soggetto e sposta leggermente la camera per ripulire i bordi da oggetti tagliati.',
    });
  } else if (!isSymmetryFriendly && minDist > 0.19) {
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
        'Inclina o solleva leggermente il telefono per dare più aria nella parte superiore e bilanciare il soggetto.';
    } else if (dy < -0.06) {
      directionHint = 'Abbassa leggermente l’inquadratura';
      moveAction =
        'Inclina leggermente verso il basso per collocare il soggetto su una linea dei terzi più armoniosa.';
    }

    summary = 'Il soggetto può essere posizionato in modo più armonioso.';
    tips.push({
      id: 'comp-thirds',
      metric: 'composition',
      priority: 'medium',
      shortLiveHint: directionHint,
      problem: 'Posizionamento del soggetto poco equilibrato rispetto ai punti di forza',
      whyItMatters:
        'Collocare il soggetto vicino agli incroci della regola dei terzi rende la foto più dinamica e naturale da osservare.',
      howToFix: moveAction,
    });
  } else if (score >= 7.8) {
    strength = isSymmetryFriendly
      ? 'Composizione simmetrica pulita e molto ordinata.'
      : 'Soggetto ben posizionato vicino ai punti di forza della regola dei terzi, con margini puliti.';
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
    ruleOfThirdsDistance: round1(minDist * 100) / 100,
    edgeCrowdingRatio: round1(edgeCrowdingRatio),
    symmetryScore: round1(symmetryScore),
    tips,
    strength,
  };
}
