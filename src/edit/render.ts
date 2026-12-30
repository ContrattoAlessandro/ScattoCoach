import type { DepthMap } from '../ai/depth';
import { resizePixels, fitWithin, type Pixels } from '../ai/pixels';
import type { Point } from '../ai/faces';
import { boxBlur, guidedFilter, softBlur } from './filters';
import { frameFor, samplePlane, warpPixels, warpPlane, type Plane } from './geometry';
import type { EditRecipe } from './types';

/** Mappe a bassa risoluzione, nelle coordinate della foto originale, calcolate una volta sola. */
export interface EditMaps {
  /** 0 = soggetto o primo piano, 1 = sfondo. */
  background: Plane;
  /** Luce sui volumi: positivo dove la superficie guarda verso la luce. */
  shade: Plane;
  /** Punto attorno a cui si concentra lo sguardo. */
  focus: Point;
}

export interface MapInput {
  image: Pixels; // foto, lato lungo circa 1024
  depth: DepthMap;
  /** Vicinanza del soggetto; null se non c'e' un soggetto chiaro (paesaggi). */
  subjectNear: number | null;
  focus: Point;
  /** Direzione da cui arriva la luce (x destra, y basso), se riconosciuta. */
  light: { x: number; y: number } | null;
}

const MAP_SIDE = 640;
const smoothstep = (value: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function lumaPlane(image: Pixels): Plane {
  const data = new Float32Array(image.width * image.height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (image.data[p] * 0.299 + image.data[p + 1] * 0.587 + image.data[p + 2] * 0.114) / 255;
  }
  return { width: image.width, height: image.height, data };
}

export function buildMaps({ image, depth, subjectNear, focus, light }: MapInput): EditMaps {
  const { width, height } = fitWithin(image.width, image.height, MAP_SIDE);
  const guide = lumaPlane(resizePixels(image, width, height));
  const raw: Plane = { width, height, data: new Float32Array(width * height) };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      raw.data[y * width + x] = samplePlane(depth, ((x + 0.5) * depth.width) / width - 0.5, ((y + 0.5) * depth.height) / height - 0.5);
    }
  }
  const near = guidedFilter(guide, raw, Math.max(2, width / 90), 2e-4);
  const background: Plane = {
    width, height,
    data: near.data.map((d) =>
      subjectNear !== null && subjectNear > 0.05 ? smoothstep(1 - d / subjectNear, 0.12, 0.5) : smoothstep(1 - d, 0.35, 0.92),
    ),
  };

  // Orientamento delle superfici da una profondita' lisciata, poi prodotto con la direzione della luce.
  const smooth = softBlur(raw, Math.max(2, width / 60));
  const lx = light?.x ?? -0.55;
  const ly = light?.y ?? -0.45;
  const size = Math.hypot(lx, ly) || 1;
  const shade = new Float32Array(width * height);
  const reach = Math.max(1, Math.round(width / 110));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (cx: number, cy: number) => smooth.data[Math.min(height - 1, Math.max(0, cy)) * width + Math.min(width - 1, Math.max(0, cx))];
      const d = Math.max(0.08, at(x, y));
      const gx = ((at(x + reach, y) - at(x - reach, y)) * width) / (2 * reach * d);
      const gy = ((at(x, y + reach) - at(x, y - reach)) * width) / (2 * reach * d);
      // Dove la vicinanza cala verso destra, la superficie guarda a destra.
      shade[y * width + x] = Math.tanh((-gx * (lx / size) - gy * (ly / size)) * 0.22);
    }
  }
  return { background, shade: softBlur({ width, height, data: shade }, Math.max(2, width / 100)), focus };
}

const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const u = i / 255;
  TO_LINEAR[i] = u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4;
}
/** Lineare 0..2 -> 0..1 codificato, con le alte luci che si comprimono invece di bruciare. */
const ENCODE_SIZE = 4096;
const ENCODE = new Float32Array(ENCODE_SIZE + 2);
for (let i = 0; i < ENCODE.length; i++) {
  let x = (i / ENCODE_SIZE) * 2;
  if (x > 0.86) x = 0.86 + 0.14 * (1 - Math.exp(-(x - 0.86) / 0.14));
  ENCODE[i] = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
}
const encode = (x: number) => ENCODE[x <= 0 ? 0 : x >= 2 ? ENCODE_SIZE : (x * (ENCODE_SIZE / 2)) | 0];

interface RowReader {
  read(y: number): void;
  at(x: number): number;
}

/** Interpolazione per righe: le mappe sono piccole, l'immagine grande. */
function rowReader(plane: Plane, width: number, height: number): RowReader {
  const line = new Float32Array(plane.width + 1);
  const index = new Int32Array(width);
  const share = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.min(plane.width - 1, Math.max(0, ((x + 0.5) * plane.width) / width - 0.5));
    index[x] = Math.min(plane.width - 2, fx | 0);
    share[x] = fx - index[x];
  }
  return {
    read(y) {
      const fy = Math.min(plane.height - 1, Math.max(0, ((y + 0.5) * plane.height) / height - 0.5));
      const y0 = Math.min(plane.height - 2, fy | 0);
      const t = fy - y0;
      const a = y0 * plane.width;
      const b = a + plane.width;
      for (let x = 0; x < plane.width; x++) line[x] = plane.data[a + x] * (1 - t) + plane.data[b + x] * t;
    },
    at: (x) => line[index[x]] * (1 - share[x]) + line[index[x] + 1] * share[x],
  };
}

/** Sfondo sfocato senza che i colori del soggetto vi sbavino dentro. */
function softBackground(image: Pixels, background: Plane, radius: number): [Plane, Plane, Plane] {
  const { width, height } = background;
  const small = resizePixels(image, width, height);
  const weight = background.data.map((v) => v * v + 0.002);
  const total = softBlur({ width, height, data: weight }, radius).data;
  return [0, 1, 2].map((c) => {
    const data = new Float32Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = small.data[i * 4 + c] * weight[i];
    const blurred = softBlur({ width, height, data }, radius);
    return { width, height, data: blurred.data.map((v, i) => v / total[i]) };
  }) as [Plane, Plane, Plane];
}

/** Applica luce, colore e profondita' a un'immagine gia' ritagliata; modifica `image` sul posto. */
export function gradeImage(image: Pixels, maps: { background: Plane; shade: Plane; focus: Point }, recipe: EditRecipe): Pixels {
  const { light, color, depth } = recipe;
  const { width, height, data } = image;
  const mapSize = { width: maps.background.width, height: maps.background.height };
  const small = resizePixels(image, mapSize.width, mapSize.height);
  const luma = lumaPlane(small);
  const base = guidedFilter(luma, luma, Math.max(3, mapSize.width / 28), 0.008);
  const wide = boxBlur(luma, Math.max(3, mapSize.width / 34));

  const background = rowReader(maps.background, width, height);
  const shade = rowReader(maps.shade, width, height);
  const local = rowReader(base, width, height);
  const around = rowReader(wide, width, height);
  const soften = depth.soften > 0.01;
  const soft = soften ? softBackground(image, maps.background, Math.max(1, (mapSize.width * depth.soften) / 55)).map((p) => rowReader(p, width, height)) : null;

  const exposure = 2 ** light.exposure;
  // Bilanciamento: guadagni in luce lineare, compensati perche' la luminosita' non cambi.
  let gainR = 1 + 0.13 * color.warmth + 0.05 * color.tint;
  let gainG = 1 - 0.06 * color.tint + 0.012 * color.warmth;
  let gainB = 1 - 0.16 * color.warmth + 0.05 * color.tint;
  const balance = 0.2126 * gainR + 0.7152 * gainG + 0.0722 * gainB;
  gainR *= exposure / balance;
  gainG *= exposure / balance;
  gainB *= exposure / balance;
  const { x: focusX, y: focusY } = maps.focus;
  const diagonal = Math.hypot(1, 1);

  for (let y = 0; y < height; y++) {
    background.read(y);
    shade.read(y);
    local.read(y);
    around.read(y);
    if (soft) for (const channel of soft) channel.read(y);
    const dy = (y + 0.5) / height - focusY;
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      let r = data[p];
      let g = data[p + 1];
      let b = data[p + 2];
      const own = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const behind = Math.min(1, Math.max(0, background.at(x)));
      if (soft) {
        const share = behind * behind * (3 - 2 * behind);
        r += (soft[0].at(x) - r) * share;
        g += (soft[1].at(x) - g) * share;
        b += (soft[2].at(x) - b) * share;
      }

      const level = local.at(x);
      let gain = 1;
      if (light.shadows !== 0 && level < 0.55) gain += light.shadows * 1.5 * ((0.55 - level) / 0.55) ** 1.4;
      if (light.highlights !== 0 && level > 0.55) {
        // Il bianco pieno non nasconde dettagli: scurirlo darebbe una macchia grigia (es. il sole).
        const full = Math.max(level, own);
        const fade = full < 0.86 ? 1 : full > 0.985 ? 0 : (0.985 - full) / 0.125;
        gain -= light.highlights * 0.62 * ((level - 0.55) / 0.45) ** 1.3 * fade;
      }
      if (depth.darken !== 0) {
        const dx = (x + 0.5) / width - focusX;
        const away = Math.min(1, Math.hypot(dx, dy) / (diagonal * 0.62));
        gain *= 1 - depth.darken * (0.62 * behind + 0.3 * behind * away * away + 0.12 * away * away);
      }
      if (depth.relight !== 0) gain *= 1 + depth.relight * 0.75 * shade.at(x) * (1 - behind * 0.75);

      const cool = depth.cool * behind;
      const lr = TO_LINEAR[r | 0] * gainR * gain * (1 - 0.13 * cool);
      const lg = TO_LINEAR[g | 0] * gainG * gain;
      const lb = TO_LINEAR[b | 0] * gainB * gain * (1 + 0.17 * cool);
      let er = encode(lr);
      let eg = encode(lg);
      let eb = encode(lb);

      const before = 0.299 * er + 0.587 * eg + 0.114 * eb;
      let after = before;
      if (light.contrast !== 0) {
        const curve = before * before * (3 - 2 * before);
        after += (curve - before) * light.contrast;
      }
      if (depth.crisp !== 0) {
        const detail = own - around.at(x);
        const capped = detail > 0.16 ? 0.16 : detail < -0.16 ? -0.16 : detail;
        after += capped * depth.crisp * 0.55 * (1 - behind);
      }
      if (after !== before) {
        const ratio = Math.max(0, after) / Math.max(0.012, before);
        er *= ratio;
        eg *= ratio;
        eb *= ratio;
      }

      if (color.vibrance !== 0) {
        const max = er > eg ? (er > eb ? er : eb) : eg > eb ? eg : eb;
        const min = er < eg ? (er < eb ? er : eb) : eg < eb ? eg : eb;
        const saturation = max > 0.001 ? (max - min) / max : 0;
        // La pelle (rosso > verde > blu, saturazione media) si muove la meta'.
        const skin = er > eg && eg > eb && saturation > 0.12 && saturation < 0.6 ? 0.5 : 1;
        const boost = 1 + color.vibrance * (color.vibrance > 0 ? 1 - saturation * 0.85 : 1) * skin;
        const grey = 0.299 * er + 0.587 * eg + 0.114 * eb;
        er = grey + (er - grey) * boost;
        eg = grey + (eg - grey) * boost;
        eb = grey + (eb - grey) * boost;
      }
      if (color.split !== 0) {
        const tone = (after - 0.48) * color.split * 0.13;
        er += tone;
        eg += tone * 0.12;
        eb -= tone;
      }
      data[p] = er * 255 + 0.5;
      data[p + 1] = eg * 255 + 0.5;
      data[p + 2] = eb * 255 + 0.5;
    }
  }
  return image;
}

/** Foto finale dalla ricetta. Le mappe valgono per qualunque risoluzione della stessa foto. */
export function renderEdit(source: Pixels, maps: EditMaps, recipe: EditRecipe, maxSide = Infinity): Pixels {
  const frame = frameFor(source.width, source.height, recipe.rotate, recipe.crop, maxSide);
  const shrink = Math.max(frame.stepXx, frame.stepYy);
  let image: Pixels;
  if (shrink > 1.6 && Math.abs(recipe.rotate) < 1e-6) {
    image = resizePixels(source, frame.width, frame.height, {
      x: frame.originX, y: frame.originY, width: frame.stepXx * frame.width, height: frame.stepYy * frame.height,
    });
    if (image === source) image = { ...source, data: source.data.slice() };
  } else {
    image = warpPixels(source, frame);
  }
  const mapSide = fitWithin(frame.width, frame.height, MAP_SIDE);
  const warp = (plane: Plane) => warpPlane(plane, frame, source.width, source.height, mapSide.width, mapSide.height);
  // Il punto d'interesse si sposta con il ritaglio.
  const px = maps.focus.x * source.width - frame.originX;
  const py = maps.focus.y * source.height - frame.originY;
  const det = frame.stepXx * frame.stepYy - frame.stepYx * frame.stepXy;
  const focus = {
    x: Math.min(1, Math.max(0, (px * frame.stepYy - py * frame.stepYx) / det / frame.width)),
    y: Math.min(1, Math.max(0, (py * frame.stepXx - px * frame.stepXy) / det / frame.height)),
  };
  return gradeImage(image, { background: warp(maps.background), shade: warp(maps.shade), focus }, recipe);
}
