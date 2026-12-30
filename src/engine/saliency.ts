import type { SubjectBox } from '../types/analysis';
import { clamp, type FrameBuffers } from './imageUtils';

export interface SubjectMap {
  gridW: number;
  gridH: number;
  cellL: Float32Array;
  cellA: Float32Array;
  cellB: Float32Array;
  cellLum: Float32Array;
  cellEdge: Float32Array;
  cellCoherence: Float32Array;
  cellChroma: Float32Array;
  cellSaliency: Float32Array;
  rawSaliency: Float32Array;
  subjectMask: Uint8Array;
  focalPoint: { x: number; y: number };
  subjectBox: SubjectBox;
  subjectAreaRatio: number;
  subjectProminence: number;
  saliencyEntropy: number;
  fragmentationCount: number;
  bgEdgeMean: number;
  subjectEdgeMean: number;
  bgClutterRatio: number;
  bgChaosRatio: number;
  bgBusyRatio: number;
  saliencyPeakCount: number;
  globalCoherence: number;
  negativeSpaceRatio: number;
  meanRawActivity: number;
  labContrastSpread: number;
  hasClearSubject: boolean;
  isEmptyScene: boolean;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

interface LabTriple {
  l: number;
  a: number;
  b: number;
}

function deltaE(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const dl = l1 - l2;
  const da = a1 - a2;
  const db = b1 - b2;
  return Math.sqrt(dl * dl + da * da + db * db);
}

/**
 * Extracts a perceptual Lab saliency map, primary foreground subject mask,
 * figure-ground separation metrics, and background clutter indicators on a fast ~24xN grid.
 * Shared across composition, exposure, sharpness, and color analyzers.
 */
export function extractSaliencyAndSubject(buffers: FrameBuffers): SubjectMap {
  const { width, height, gray, labL, labA, labB, gradX, gradY, gradMag, noiseSigma } = buffers;

  const gridW = clamp(Math.min(24, Math.floor(width / 4)), 6, 24);
  const gridH = clamp(Math.round((height / Math.max(1, width)) * gridW), 6, 30);
  const cellCount = gridW * gridH;

  const cellL = new Float32Array(cellCount);
  const cellA = new Float32Array(cellCount);
  const cellB = new Float32Array(cellCount);
  const cellLum = new Float32Array(cellCount);
  const cellEdge = new Float32Array(cellCount);
  const cellChroma = new Float32Array(cellCount);
  const cellJxx = new Float32Array(cellCount);
  const cellJyy = new Float32Array(cellCount);
  const cellJxy = new Float32Array(cellCount);
  const cellPxCount = new Uint32Array(cellCount);

  // Noise-adjusted edge floor so high-ISO grain does not register as visual edges
  const noiseEdgeFloor = noiseSigma * 4.2;

  for (let y = 1; y < height - 1; y++) {
    const gy = Math.min(gridH - 1, ((y * gridH) / height) | 0);
    const row = y * width;
    const cellRow = gy * gridW;

    for (let x = 1; x < width - 1; x++) {
      const gx = Math.min(gridW - 1, ((x * gridW) / width) | 0);
      const cIdx = cellRow + gx;
      const idx = row + x;

      const l = labL[idx];
      const a = labA[idx];
      const b = labB[idx];
      const gxx = gradX[idx];
      const gyy = gradY[idx];
      const mag = Math.max(0, gradMag[idx] - noiseEdgeFloor);

      cellL[cIdx] += l;
      cellA[cIdx] += a;
      cellB[cIdx] += b;
      cellLum[cIdx] += gray[idx];
      cellEdge[cIdx] += mag;
      cellChroma[cIdx] += Math.hypot(a, b);
      cellJxx[cIdx] += gxx * gxx;
      cellJyy[cIdx] += gyy * gyy;
      cellJxy[cIdx] += gxx * gyy;
      cellPxCount[cIdx]++;
    }
  }

  const cellCoherence = new Float32Array(cellCount);
  let meanL = 0;
  let meanA = 0;
  let meanB = 0;
  let globalCoherenceNum = 0;
  let globalCoherenceDen = 0;

  for (let i = 0; i < cellCount; i++) {
    const cnt = Math.max(1, cellPxCount[i]);
    cellL[i] /= cnt;
    cellA[i] /= cnt;
    cellB[i] /= cnt;
    cellLum[i] /= cnt;
    cellEdge[i] /= cnt;
    cellChroma[i] /= cnt;

    const jxx = cellJxx[i];
    const jyy = cellJyy[i];
    const jxy = cellJxy[i];
    const trace = jxx + jyy;
    const coh =
      trace > 1e-3 ? Math.hypot(jxx - jyy, 2 * jxy) / trace : 0;
    cellCoherence[i] = clamp(coh, 0, 1);

    meanL += cellL[i];
    meanA += cellA[i];
    meanB += cellB[i];

    if (cellEdge[i] > 18) {
      globalCoherenceNum += cellCoherence[i] * cellEdge[i];
      globalCoherenceDen += cellEdge[i];
    }
  }

  meanL /= cellCount;
  meanA /= cellCount;
  meanB /= cellCount;
  const globalCoherence = globalCoherenceDen > 0 ? globalCoherenceNum / globalCoherenceDen : 0.5;

  // Global Lab contrast spread across cells (helps detect empty/boring flat scenes)
  let labVarSum = 0;
  for (let i = 0; i < cellCount; i++) {
    const de = deltaE(cellL[i], cellA[i], cellB[i], meanL, meanA, meanB);
    labVarSum += de * de;
  }
  const labContrastSpread = Math.sqrt(labVarSum / cellCount);

  // Build 4 robust border prototypes (median Lab per side) to model background
  const buildSidePrototype = (indices: number[]): LabTriple => ({
    l: medianOf(indices.map((i) => cellL[i])),
    a: medianOf(indices.map((i) => cellA[i])),
    b: medianOf(indices.map((i) => cellB[i])),
  });

  const topIdx: number[] = [];
  const bottomIdx: number[] = [];
  const leftIdx: number[] = [];
  const rightIdx: number[] = [];

  for (let gx = 0; gx < gridW; gx++) {
    topIdx.push(gx);
    bottomIdx.push((gridH - 1) * gridW + gx);
  }
  for (let gy = 0; gy < gridH; gy++) {
    leftIdx.push(gy * gridW);
    rightIdx.push(gy * gridW + (gridW - 1));
  }

  const borderPrototypes: LabTriple[] = [
    buildSidePrototype(topIdx),
    buildSidePrototype(bottomIdx),
    buildSidePrototype(leftIdx),
    buildSidePrototype(rightIdx),
  ];

  // Compute multi-feature saliency per cell
  const rawSaliency = new Float32Array(cellCount);
  let maxRawSal = 0;
  let sumRawSal = 0;

  for (let gy = 0; gy < gridH; gy++) {
    const ny = (gy + 0.5) / gridH;
    for (let gx = 0; gx < gridW; gx++) {
      const nx = (gx + 0.5) / gridW;
      const i = gy * gridW + gx;
      const l = cellL[i];
      const a = cellA[i];
      const b = cellB[i];

      // 1. Border background contrast: compare against 4 border side medians AND
      // opposite horizontal border on the same row (prevents sky/sunset/sea horizontal bands
      // from being misclassified as foreground while preserving single-side edge cut-offs!)
      let minBorderDist = Infinity;
      for (let s = 0; s < 4; s++) {
        const bp = borderPrototypes[s];
        const d = deltaE(l, a, b, bp.l, bp.a, bp.b);
        if (d < minBorderDist) minBorderDist = d;
      }
      const oppBorderGx = gx < gridW / 2 ? gridW - 1 : 0;
      const oppIdx = gy * gridW + oppBorderGx;
      const oppRowDist = deltaE(l, a, b, cellL[oppIdx], cellA[oppIdx], cellB[oppIdx]);
      if (oppRowDist < minBorderDist) minBorderDist = oppRowDist;

      // 2. Local 5x5 center-surround Lab contrast
      let surL = 0;
      let surA = 0;
      let surB = 0;
      let surCount = 0;
      const y0 = Math.max(0, gy - 2);
      const y1 = Math.min(gridH - 1, gy + 2);
      const x0 = Math.max(0, gx - 2);
      const x1 = Math.min(gridW - 1, gx + 2);
      for (let sy = y0; sy <= y1; sy++) {
        const sRow = sy * gridW;
        for (let sx = x0; sx <= x1; sx++) {
          if (sx === gx && sy === gy) continue;
          const si = sRow + sx;
          surL += cellL[si];
          surA += cellA[si];
          surB += cellB[si];
          surCount++;
        }
      }
      const localContrast =
        surCount > 0 ? deltaE(l, a, b, surL / surCount, surA / surCount, surB / surCount) : 0;

      // 3. Global contrast
      const globalContrast = deltaE(l, a, b, meanL, meanA, meanB);

      const borderTerm = clamp(minBorderDist / 42, 0, 1.5);
      const localTerm = clamp(localContrast / 36, 0, 1.5);
      const globalTerm = clamp(globalContrast / 45, 0, 1.4);

      // 4. Structured edge term (capped so busy background noise/stripes can't hijack subject)
      const edgeTerm = clamp((cellEdge[i] / 120) * (0.55 + 0.45 * cellCoherence[i]), 0, 1.15);

      // 5. Luminance-safe perceptual chroma (Lab chroma naturally fades to 0 in dark shadows)
      const chromaTerm = clamp(cellChroma[i] / 55, 0, 1.1);

      // Mild photographic center prior (0.82 at corners -> 1.0 at center) so edge cut-offs are STILL captured
      const distFromCenter = Math.hypot((nx - 0.5) * 1.4, (ny - 0.5) * 1.4);
      const centerWeight = 0.82 + 0.18 * Math.exp(-distFromCenter * distFromCenter * 1.2);

      const raw =
        (borderTerm * 0.34 +
          localTerm * 0.24 +
          globalTerm * 0.1 +
          edgeTerm * 0.2 +
          chromaTerm * 0.12) *
        centerWeight;

      rawSaliency[i] = raw;
      sumRawSal += raw;
      if (raw > maxRawSal) maxRawSal = raw;
    }
  }

  const meanRawActivity = sumRawSal / cellCount;

  // Normalize saliency to [0, 1]
  const cellSaliency = new Float32Array(cellCount);
  const normDenom = Math.max(0.18, maxRawSal);
  let sumNormSal = 0;
  for (let i = 0; i < cellCount; i++) {
    const v = clamp(rawSaliency[i] / normDenom, 0, 1);
    cellSaliency[i] = v;
    sumNormSal += v;
  }

  // Compute mean, std, and Shannon entropy of normalized saliency
  const meanNormSal = sumNormSal / cellCount;
  let salVar = 0;
  let entropy = 0;
  const invSumNorm = sumNormSal > 1e-6 ? 1 / sumNormSal : 0;

  for (let i = 0; i < cellCount; i++) {
    const diff = cellSaliency[i] - meanNormSal;
    salVar += diff * diff;
    if (invSumNorm > 0 && cellSaliency[i] > 1e-6) {
      const p = cellSaliency[i] * invSumNorm;
      entropy -= p * Math.log(p);
    }
  }
  const stdNormSal = Math.sqrt(salVar / cellCount);
  const saliencyEntropy =
    cellCount > 1 && sumNormSal > 1e-6 ? clamp(entropy / Math.log(cellCount), 0, 1) : 1;

  // Empty / flat scene check (blank wall, floor, uniform gradient, lens cap).
  // Require BOTH low global activity AND low peak saliency so minimalist shots
  // (a bold small subject on a clean uniform background) are NOT misclassified as empty.
  let meanEdgeAll = 0;
  let maxCellEdge = 0;
  for (let i = 0; i < cellCount; i++) {
    meanEdgeAll += cellEdge[i];
    if (cellEdge[i] > maxCellEdge) maxCellEdge = cellEdge[i];
  }
  meanEdgeAll /= cellCount;

  const isEmptyScene =
    (maxRawSal < 0.24 && meanEdgeAll < 10 && maxCellEdge < 28) ||
    (labContrastSpread < 5.5 && maxRawSal < 0.3 && maxCellEdge < 32);

  // Adaptive threshold + BFS connected component segmentation on grid
  const activeThreshold = clamp(Math.max(meanNormSal + stdNormSal * 0.72, 0.48), 0.35, 0.78);
  const visited = new Uint8Array(cellCount);

  interface Blob {
    cells: number[];
    totalSal: number;
    peakSal: number;
    cx: number;
    cy: number;
  }

  const blobs: Blob[] = [];
  const queue = new Int32Array(cellCount);

  for (let i = 0; i < cellCount; i++) {
    if (visited[i] || cellSaliency[i] < activeThreshold) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    const cells: number[] = [];
    let totalSal = 0;
    let peakSal = 0;
    let wx = 0;
    let wy = 0;

    while (head < tail) {
      const curr = queue[head++];
      cells.push(curr);
      const s = cellSaliency[curr];
      totalSal += s;
      if (s > peakSal) peakSal = s;

      const cgx = curr % gridW;
      const cgy = (curr / gridW) | 0;
      wx += s * ((cgx + 0.5) / gridW);
      wy += s * ((cgy + 0.5) / gridH);

      // 8-connectivity so diagonally touching subject parts stay together
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cgy + dy;
        if (ny < 0 || ny >= gridH) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cgx + dx;
          if (nx < 0 || nx >= gridW) continue;
          const nIdx = ny * gridW + nx;
          if (!visited[nIdx] && cellSaliency[nIdx] >= activeThreshold * 0.85) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    blobs.push({
      cells,
      totalSal,
      peakSal,
      cx: totalSal > 0 ? wx / totalSal : 0.5,
      cy: totalSal > 0 ? wy / totalSal : 0.5,
    });
  }

  blobs.sort((a, b) => b.totalSal - a.totalSal);

  const subjectMask = new Uint8Array(cellCount);
  let primaryCells: number[] = [];

  if (!isEmptyScene && blobs.length > 0) {
    const main = blobs[0];
    primaryCells = [...main.cells];

    // Merge a closely adjacent secondary blob if it belongs to the same visual subject cluster
    for (let b = 1; b < blobs.length; b++) {
      const other = blobs[b];
      const dist = Math.hypot(other.cx - main.cx, other.cy - main.cy);
      if (dist < 0.2 && other.totalSal >= main.totalSal * 0.25) {
        for (const c of other.cells) primaryCells.push(c);
      }
    }

    for (const c of primaryCells) {
      subjectMask[c] = 1;
    }
  }

  // Count distinct competing blobs & local 3x3 saliency peaks (unmasks dense clutter even when blobs touch)
  const primaryPeak = blobs[0]?.peakSal ?? 0;
  let fragmentationCount = 0;
  for (const b of blobs) {
    if (b.cells.length >= 2 && b.peakSal >= primaryPeak * 0.52 && b.totalSal >= (blobs[0]?.totalSal ?? 1) * 0.16) {
      fragmentationCount++;
    }
  }

  let saliencyPeakCount = 0;
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      const val = cellSaliency[idx];
      if (val < 0.48) continue;
      let isLocalMax = true;
      for (let dy = -1; dy <= 1 && isLocalMax; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= gridH) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = gx + dx;
          if (nx < 0 || nx >= gridW) continue;
          if (cellSaliency[ny * gridW + nx] > val) {
            isLocalMax = false;
            break;
          }
        }
      }
      if (isLocalMax) saliencyPeakCount++;
    }
  }

  // Focal point and bounding box of primary subject
  let focalX = 0.5;
  let focalY = 0.5;
  let minX = 0.25;
  let maxX = 0.75;
  let minY = 0.25;
  let maxY = 0.75;

  if (primaryCells.length > 0) {
    let wx = 0;
    let wy = 0;
    let wSum = 0;
    let bMinGx = gridW;
    let bMaxGx = 0;
    let bMinGy = gridH;
    let bMaxGy = 0;

    for (const c of primaryCells) {
      const gx = c % gridW;
      const gy = (c / gridW) | 0;
      const w = cellSaliency[c] * cellSaliency[c];
      wx += w * ((gx + 0.5) / gridW);
      wy += w * ((gy + 0.5) / gridH);
      wSum += w;

      if (gx < bMinGx) bMinGx = gx;
      if (gx > bMaxGx) bMaxGx = gx;
      if (gy < bMinGy) bMinGy = gy;
      if (gy > bMaxGy) bMaxGy = gy;
    }

    if (wSum > 0) {
      focalX = clamp(wx / wSum, 0.03, 0.97);
      focalY = clamp(wy / wSum, 0.03, 0.97);
    }
    minX = clamp(bMinGx / gridW, 0, 1);
    maxX = clamp((bMaxGx + 1) / gridW, 0, 1);
    minY = clamp(bMinGy / gridH, 0, 1);
    maxY = clamp((bMaxGy + 1) / gridH, 0, 1);
  }

  // Compute figure-ground separation and background clutter metrics
  let subSalSum = 0;
  let subEdgeSum = 0;
  let subCount = 0;

  let bgSalSum = 0;
  let bgEdgeSum = 0;
  let bgChaosCount = 0;
  let bgBusyCount = 0;
  let calmBgCount = 0;
  let bgCount = 0;

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const i = gy * gridW + gx;
      if (subjectMask[i] === 1) {
        subSalSum += cellSaliency[i];
        subEdgeSum += cellEdge[i];
        subCount++;
      } else {
        bgSalSum += cellSaliency[i];
        bgEdgeSum += cellEdge[i];
        if (cellEdge[i] > 38 && cellCoherence[i] < 0.62) {
          bgChaosCount++;
        }

        // Measure local Lab jump to right/down neighbor to catch busy straight-edged room clutter
        // (books, furniture, shelves, colorful objects) even when individual edges are straight
        let maxNeighborJump = 0;
        if (gx + 1 < gridW) {
          const ni = i + 1;
          maxNeighborJump = Math.max(
            maxNeighborJump,
            deltaE(cellL[i], cellA[i], cellB[i], cellL[ni], cellA[ni], cellB[ni]),
          );
        }
        if (gy + 1 < gridH) {
          const ni = i + gridW;
          maxNeighborJump = Math.max(
            maxNeighborJump,
            deltaE(cellL[i], cellA[i], cellB[i], cellL[ni], cellA[ni], cellB[ni]),
          );
        }
        if (cellEdge[i] > 42 || maxNeighborJump > 22) {
          bgBusyCount++;
        }

        if (cellEdge[i] < 24 && cellSaliency[i] < 0.34 && maxNeighborJump < 16) {
          calmBgCount++;
        }
        bgCount++;
      }
    }
  }

  const subjectMeanSal = subCount > 0 ? subSalSum / subCount : 0;
  const bgMeanSal = bgCount > 0 ? bgSalSum / bgCount : 0;
  const subjectEdgeMean = subCount > 0 ? subEdgeSum / subCount : 0;
  const bgEdgeMean = bgCount > 0 ? bgEdgeSum / bgCount : 0;

  const subjectAreaRatio = subCount / cellCount;
  const subjectProminence = subCount > 0 ? subjectMeanSal / (bgMeanSal + 0.08) : 0;
  const bgClutterRatio = bgEdgeMean / (subjectEdgeMean + 12);
  const bgChaosRatio = bgCount > 0 ? bgChaosCount / bgCount : 0;
  const bgBusyRatio = bgCount > 0 ? bgBusyCount / bgCount : 0;
  const negativeSpaceRatio = bgCount > 0 ? calmBgCount / bgCount : 0;

  // Determine whether a coherent, distinguishable primary subject exists
  const hasClearSubject =
    !isEmptyScene &&
    subCount >= 2 &&
    subjectAreaRatio <= 0.68 &&
    subjectProminence >= 1.55 &&
    fragmentationCount <= 4 &&
    !(bgBusyRatio > 0.55 && saliencyPeakCount >= 6);

  return {
    gridW,
    gridH,
    cellL,
    cellA,
    cellB,
    cellLum,
    cellEdge,
    cellCoherence,
    cellChroma,
    cellSaliency,
    rawSaliency,
    subjectMask,
    focalPoint: { x: focalX, y: focalY },
    subjectBox: { minX, maxX, minY, maxY },
    subjectAreaRatio,
    subjectProminence,
    saliencyEntropy,
    fragmentationCount,
    bgEdgeMean,
    subjectEdgeMean,
    bgClutterRatio,
    bgChaosRatio,
    bgBusyRatio,
    saliencyPeakCount,
    globalCoherence,
    negativeSpaceRatio,
    meanRawActivity,
    labContrastSpread,
    hasClearSubject,
    isEmptyScene,
  };
}
