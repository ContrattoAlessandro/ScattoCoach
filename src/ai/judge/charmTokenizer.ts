import { toPlanes, type Pixels } from '../pixels';

/**
 * Preparazione dell'immagine per il giudice estetico Charm.
 *
 * Adattato da github.com/Miosp/charm-onnx (Apache-2.0), port NumPy di "Charm: The Missing Piece
 * in ViT fine-tuning for Image Aesthetic Assessment" (CVPR 2025, github.com/FBehrad/Charm,
 * Apache-2.0). Conserva proporzioni e dettaglio: le 64 zone piu' ricche restano a piena
 * risoluzione, le altre vengono dimezzate. Verificato contro tools/ai/charm_ref.py.
 */
export const PATCH = 14;
const REGION = 2 * PATCH;
const HIGH_RES_REGIONS = 64;
const MAX_TOKENS = 1025;
const PATCH_VALUES = 3 * PATCH * PATCH;
const BICUBIC_A = -0.75;
const OFFSET = 0.1;

export interface JudgeTokens {
  count: number;
  patches: Float32Array; // [count, 3, 14, 14]
  posEmbed: Float32Array; // [count, dim]
  scaleIds: BigInt64Array; // [count] 0 = ridotta, 1 = piena risoluzione
}

function cubicWeights(t: number): [number, number, number, number] {
  const near = (x: number) => ((BICUBIC_A + 2) * x - (BICUBIC_A + 3)) * x * x + 1;
  const far = (x: number) =>
    ((BICUBIC_A * x - 5 * BICUBIC_A) * x + 8 * BICUBIC_A) * x - 4 * BICUBIC_A;
  return [far(t + 1), near(t), near(1 - t), far(2 - t)];
}

function axisSamples(input: number, output: number, ratio: number) {
  const index = new Int32Array(output * 4);
  const weight = new Float64Array(output * 4);
  for (let i = 0; i < output; i++) {
    const source = (i + 0.5) * ratio - 0.5;
    const base = Math.floor(source);
    const w = cubicWeights(source - base);
    for (let k = 0; k < 4; k++) {
      index[i * 4 + k] = Math.min(input - 1, Math.max(0, base - 1 + k));
      weight[i * 4 + k] = w[k];
    }
  }
  return { index, weight };
}

/** Tabella delle posizioni (griglia quadrata) interpolata alla griglia della foto, come in PyTorch. */
export class PositionTable {
  readonly dim: number;
  private readonly table: Float32Array;
  private readonly side: number;
  private readonly cache = new Map<string, Float32Array>();

  constructor(table: Float32Array, dim = 384) {
    this.table = table;
    this.dim = dim;
    this.side = Math.round(Math.sqrt(table.length / dim - 1));
  }

  get cls(): Float32Array {
    return this.table.subarray(0, this.dim);
  }

  /** [rows * cols, dim] */
  grid(rows: number, cols: number): Float32Array {
    const key = `${rows}x${cols}`;
    const known = this.cache.get(key);
    if (known) return known;
    const { side, dim, table } = this;
    const horizontal = axisSamples(side, cols, side / (cols + OFFSET));
    const vertical = axisSamples(side, rows, side / (rows + OFFSET));
    const middle = new Float64Array(side * cols * dim);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < cols; x++) {
        const out = (y * cols + x) * dim;
        for (let k = 0; k < 4; k++) {
          const w = horizontal.weight[x * 4 + k];
          const from = (1 + y * side + horizontal.index[x * 4 + k]) * dim;
          for (let d = 0; d < dim; d++) middle[out + d] += table[from + d] * w;
        }
      }
    }
    const result = new Float32Array(rows * cols * dim);
    const line = new Float64Array(dim);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        line.fill(0);
        for (let k = 0; k < 4; k++) {
          const w = vertical.weight[y * 4 + k];
          const from = (vertical.index[y * 4 + k] * cols + x) * dim;
          for (let d = 0; d < dim; d++) line[d] += middle[from + d] * w;
        }
        result.set(line, (y * cols + x) * dim);
      }
    }
    if (this.cache.size > 24) this.cache.clear();
    this.cache.set(key, result);
    return result;
  }
}

interface Planes {
  width: number;
  height: number;
  data: Float32Array; // [3, height, width]
}

function reshapeTo(planes: Planes, width: number, height: number): Planes {
  if (width === planes.width && height === planes.height) return planes;
  const data = new Float32Array(3 * width * height);
  const copyWidth = Math.min(width, planes.width);
  const copyHeight = Math.min(height, planes.height);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < copyHeight; y++) {
      const from = (c * planes.height + y) * planes.width;
      data.set(planes.data.subarray(from, from + copyWidth), (c * height + y) * width);
    }
  }
  return { width, height, data };
}

const up = (value: number, multiple: number) => Math.ceil(value / multiple) * multiple;
const down = (value: number, multiple: number) => Math.floor(value / multiple) * multiple;

function padOrCrop(planes: Planes, multiple: number): Planes {
  const { width, height } = planes;
  const crop = Math.max(height % multiple, 1) * Math.max(width % multiple, 1);
  const missing = (value: number) => (multiple - (value % multiple)) % multiple || 1;
  const pad = missing(height) * missing(width);
  return pad > crop
    ? reshapeTo(planes, down(width, multiple), down(height, multiple))
    : reshapeTo(planes, up(width, multiple), up(height, multiple));
}

const COS = new Float64Array(REGION * REGION);
const SIN = new Float64Array(REGION * REGION);
for (let f = 0; f < REGION; f++) {
  for (let x = 0; x < REGION; x++) {
    COS[f * REGION + x] = Math.cos((2 * Math.PI * f * x) / REGION);
    SIN[f * REGION + x] = Math.sin((2 * Math.PI * f * x) / REGION);
  }
}
const HALF = REGION / 2 + 1;
const rowRe = new Float64Array(REGION * HALF);
const rowIm = new Float64Array(REGION * HALF);

/** Media di log|FFT2| della zona sui tre canali: quanto dettaglio contiene. */
function regionDetail(planes: Planes, left: number, top: number): number {
  let total = 0;
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < REGION; y++) {
      const from = (c * planes.height + top + y) * planes.width + left;
      for (let f = 0; f < HALF; f++) {
        let re = 0;
        let im = 0;
        const t = f * REGION;
        for (let x = 0; x < REGION; x++) {
          const v = planes.data[from + x];
          re += v * COS[t + x];
          im -= v * SIN[t + x];
        }
        rowRe[y * HALF + f] = re;
        rowIm[y * HALF + f] = im;
      }
    }
    // Simmetria hermitiana: le colonne 1..13 valgono doppio, 0 e 14 una volta.
    for (let f = 0; f < HALF; f++) {
      const times = f === 0 || f === HALF - 1 ? 1 : 2;
      for (let g = 0; g < REGION; g++) {
        let re = 0;
        let im = 0;
        const t = g * REGION;
        for (let y = 0, i = f; y < REGION; y++, i += HALF) {
          const cos = COS[t + y];
          const sin = SIN[t + y];
          re += rowRe[i] * cos + rowIm[i] * sin;
          im += rowIm[i] * cos - rowRe[i] * sin;
        }
        total += times * Math.log(re * re + im * im);
      }
    }
  }
  return total;
}

function copyPatch(planes: Planes, left: number, top: number, out: Float32Array, token: number): void {
  let o = token * PATCH_VALUES;
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < PATCH; y++, o += PATCH) {
      const from = (c * planes.height + top + y) * planes.width + left;
      out.set(planes.data.subarray(from, from + PATCH), o);
    }
  }
}

const HALVE = cubicWeights(0.5);
const halveMiddle = new Float64Array(REGION * PATCH);

function copyHalved(planes: Planes, left: number, top: number, out: Float32Array, token: number): void {
  let o = token * PATCH_VALUES;
  const clampIndex = (i: number) => (i < 0 ? 0 : i > REGION - 1 ? REGION - 1 : i);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < REGION; y++) {
      const from = (c * planes.height + top + y) * planes.width + left;
      for (let x = 0; x < PATCH; x++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += planes.data[from + clampIndex(2 * x - 1 + k)] * HALVE[k];
        halveMiddle[y * PATCH + x] = sum;
      }
    }
    for (let y = 0; y < PATCH; y++) {
      for (let x = 0; x < PATCH; x++, o++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += halveMiddle[clampIndex(2 * y - 1 + k) * PATCH + x] * HALVE[k];
        out[o] = sum;
      }
    }
  }
}

/** `image` deve gia' avere il lato lungo massimo voluto (1024 allo scatto, 336-448 dal vivo). */
export function tokenize(image: Pixels, positions: PositionTable): JudgeTokens {
  const { dim } = positions;
  let planes: Planes = { width: image.width, height: image.height, data: toPlanes(image) };
  const single = Math.ceil(image.height / PATCH) * Math.ceil(image.width / PATCH) <= MAX_TOKENS;

  const allocate = (count: number): JudgeTokens => {
    const tokens = {
      count,
      patches: new Float32Array(count * PATCH_VALUES), // il posto 0 (CLS) resta a zero
      posEmbed: new Float32Array(count * dim),
      scaleIds: new BigInt64Array(count),
    };
    tokens.posEmbed.set(positions.cls, 0);
    return tokens;
  };

  if (single) {
    planes = reshapeTo(planes, up(image.width, PATCH), up(image.height, PATCH));
    const rows = planes.height / PATCH;
    const cols = planes.width / PATCH;
    const tokens = allocate(rows * cols + 1);
    for (let i = 0; i < rows * cols; i++) {
      copyPatch(planes, (i % cols) * PATCH, Math.floor(i / cols) * PATCH, tokens.patches, i + 1);
    }
    tokens.posEmbed.set(positions.grid(rows, cols), dim);
    return tokens;
  }

  planes = padOrCrop(planes, REGION);
  const rows = planes.height / REGION;
  const cols = planes.width / REGION;
  const total = rows * cols;
  const detail = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    detail[i] = regionDetail(planes, (i % cols) * REGION, Math.floor(i / cols) * REGION);
  }
  const order = Array.from({ length: total }, (_, i) => i).sort((a, b) =>
    detail[a] === detail[b] ? a - b : detail[a] < detail[b] ? -1 : 1,
  );
  const isHigh = new Uint8Array(total);
  for (const i of order.slice(-HIGH_RES_REGIONS)) isHigh[i] = 1;
  const highCount = Math.min(HIGH_RES_REGIONS, total);
  const lowCount = total - highCount;
  const tokens = allocate(1 + lowCount + highCount * 4);

  const coarse = positions.grid(rows, cols);
  const fine = positions.grid(rows * 2, cols * 2);
  let low = 1;
  let high = 1 + lowCount;
  for (let i = 0; i < total; i++) {
    const left = (i % cols) * REGION;
    const top = Math.floor(i / cols) * REGION;
    if (!isHigh[i]) {
      copyHalved(planes, left, top, tokens.patches, low);
      tokens.posEmbed.set(coarse.subarray(i * dim, (i + 1) * dim), low * dim);
      low++;
      continue;
    }
    for (let part = 0; part < 4; part++, high++) {
      copyPatch(planes, left + (part & 1) * PATCH, top + (part >> 1) * PATCH, tokens.patches, high);
      tokens.scaleIds[high] = 1n;
    }
  }
  // Come nell'originale, le posizioni delle zone nitide seguono l'ordine della griglia fine.
  let slot = 1 + lowCount;
  for (let y = 0; y < rows * 2; y++) {
    for (let x = 0; x < cols * 2; x++) {
      if (!isHigh[(y >> 1) * cols + (x >> 1)]) continue;
      const cell = y * cols * 2 + x;
      tokens.posEmbed.set(fine.subarray(cell * dim, (cell + 1) * dim), slot * dim);
      slot++;
    }
  }
  return tokens;
}
