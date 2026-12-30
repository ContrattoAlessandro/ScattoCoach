import type { Box } from '../scene/types';
import { capital, thePercent } from '../utils/italian';
import type { Pixels } from './pixels';
import type { TechnicalFlaw } from './protocol';

/**
 * Larghezza dei bordi piu' netti, in quota del lato lungo: 0,0008 = nitidissimo, oltre 0,003 =
 * mosso o sfocato. Si confronta quanto cresce il gradiente riducendo la foto: un bordo netto e'
 * gia' massimo a piena risoluzione, uno impastato cresce finche' il passo non supera la sfocatura.
 */
export function edgeWidth(image: Pixels, region: Box | null): number | null {
  const zone = region ?? { x: 0, y: 0, width: 1, height: 1 };
  const left = Math.max(0, Math.floor(zone.x * image.width));
  const top = Math.max(0, Math.floor(zone.y * image.height));
  const width = Math.min(image.width - left, Math.ceil(zone.width * image.width));
  const height = Math.min(image.height - top, Math.ceil(zone.height * image.height));
  if (width < 48 || height < 48) return null;
  // Finestre sparse sulla zona: bastano poche centinaia di righe anche su foto da 12 megapixel.
  const tile = 48;
  const columns = Math.min(16, Math.floor(width / tile));
  const rows = Math.min(16, Math.floor(height / tile));
  const widths: { width: number; strength: number }[] = [];
  const gray = new Float32Array(tile * tile);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x0 = left + Math.floor(((c + 0.5) * width) / columns - tile / 2);
      const y0 = top + Math.floor(((r + 0.5) * height) / rows - tile / 2);
      for (let y = 0; y < tile; y++) {
        for (let x = 0, p = ((y0 + y) * image.width + x0) * 4; x < tile; x++, p += 4) {
          gray[y * tile + x] = image.data[p] * 0.299 + image.data[p + 1] * 0.587 + image.data[p + 2] * 0.114;
        }
      }
      const result = tileEdge(gray, tile);
      if (result) widths.push(result);
    }
  }
  if (widths.length < 3) return null;
  // Contano i dettagli piu' netti fra quelli con contrasto sufficiente.
  widths.sort((a, b) => a.width - b.width);
  const pick = widths[Math.floor(widths.length * 0.12)];
  return pick.width / Math.max(image.width, image.height);
}

/** Larghezza (10-90%) del bordo piu' forte della finestra, lungo la riga o la colonna che lo attraversa. */
function tileEdge(gray: Float32Array, size: number): { width: number; strength: number } | null {
  let best = { swing: 0, at: 0, vertical: false };
  const reach = 6;
  for (let y = reach; y < size - reach; y += 3) {
    for (let x = reach; x < size - reach; x += 3) {
      const i = y * size + x;
      const across = Math.abs(gray[i + reach] - gray[i - reach]);
      const down = Math.abs(gray[i + reach * size] - gray[i - reach * size]);
      if (across > best.swing) best = { swing: across, at: i, vertical: false };
      if (down > best.swing) best = { swing: down, at: i, vertical: true };
    }
  }
  if (best.swing < 34) return null;
  const step = best.vertical ? size : 1;
  const position = best.vertical ? Math.floor(best.at / size) : best.at % size;
  const from = Math.max(-position, -20);
  const to = Math.min(size - 1 - position, 20);
  // Profilo medio su tre linee parallele, meno sensibile al rumore.
  const side = best.vertical ? 1 : size;
  const line: number[] = [];
  for (let k = from; k <= to; k++) {
    const i = best.at + k * step;
    line.push((gray[Math.max(0, i - side)] + gray[i] + gray[Math.min(gray.length - 1, i + side)]) / 3);
  }
  const center = -from;
  const rising = line[Math.min(line.length - 1, center + reach)] > line[Math.max(0, center - reach)];
  // Dal centro si sale e si scende finche' il profilo resta monotono.
  let low = center;
  let high = center;
  const value = (i: number) => (rising ? line[i] : -line[i]);
  while (low > 0 && value(low - 1) < value(low) + 0.8) low--;
  while (high < line.length - 1 && value(high + 1) > value(high) - 0.8) high++;
  const floor = value(low);
  const span = value(high) - floor;
  if (span < 30) return null;
  const crossing = (level: number) => {
    for (let i = low; i < high; i++) {
      const a = (value(i) - floor) / span;
      const b = (value(i + 1) - floor) / span;
      if (a <= level && b > level) return i + (level - a) / Math.max(1e-6, b - a);
    }
    return high;
  };
  return { width: Math.max(0.8, crossing(0.85) - crossing(0.15)), strength: span };
}

/** Quota di pixel completamente bianchi, senza alcun dettaglio. */
export function blownShare(image: Pixels, region: Box | null): number {
  const zone = region ?? { x: 0, y: 0, width: 1, height: 1 };
  const x0 = Math.max(0, Math.floor(zone.x * image.width));
  const x1 = Math.min(image.width, Math.ceil((zone.x + zone.width) * image.width));
  const y0 = Math.max(0, Math.floor(zone.y * image.height));
  const y1 = Math.min(image.height, Math.ceil((zone.y + zone.height) * image.height));
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 60000)));
  let white = 0;
  let count = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const p = (y * image.width + x) * 4;
      if (image.data[p] > 251 && image.data[p + 1] > 251 && image.data[p + 2] > 251) white++;
      count++;
    }
  }
  return count ? white / count : 0;
}

export interface FlawInput {
  /** Foto alla massima risoluzione disponibile. */
  image: Pixels;
  /** Zona che deve essere nitida: il volto o il soggetto. */
  subject: Box | null;
  face: Box | null;
}

const LIMIT = 1.5;

/** Solo difetti gravi e misurabili tolgono punti, al massimo 1,5 in tutto e sempre spiegati. */
export function findFlaws({ image, subject, face }: FlawInput): TechnicalFlaw[] {
  const flaws: TechnicalFlaw[] = [];
  const width = edgeWidth(image, subject) ?? edgeWidth(image, null);
  const everywhere = width !== null && subject ? edgeWidth(image, null) : width;
  if (width !== null && width > 0.0044) {
    const elsewhere = everywhere !== null && everywhere < width * 0.55;
    flaws.push({
      id: 'blur',
      label: elsewhere ? 'Fuoco fuori dal soggetto' : 'Foto mossa o sfocata',
      detail: elsewhere
        ? 'Lo sfondo è più nitido del soggetto: tocca il soggetto prima di scattare.'
        : 'Anche i dettagli migliori sono impastati: appoggia i gomiti o aspetta più luce.',
      penalty: Math.min(1.2, 0.35 + (width - 0.0044) / 0.0045),
    });
  }
  const faceBlown = face ? blownShare(image, face) : 0;
  const blown = blownShare(image, null);
  if (faceBlown > 0.08 || blown > 0.1) {
    flaws.push({
      id: 'blown',
      label: faceBlown > 0.08 ? 'Viso bruciato' : 'Bianchi bruciati',
      detail:
        faceBlown > 0.08
          ? 'Parte della pelle è bianco puro e non si recupera: tocca il viso per abbassare l’esposizione.'
          : `${capital(thePercent(blown))} della foto è bianco puro, senza dettaglio: tocca la zona chiara prima di scattare.`,
      penalty: Math.min(0.8, faceBlown > 0.08 ? 0.3 + faceBlown * 1.6 : 0.2 + (blown - 0.1) * 1.8),
    });
  }
  const total = flaws.reduce((sum, f) => sum + f.penalty, 0);
  return total > LIMIT ? flaws.map((f) => ({ ...f, penalty: (f.penalty * LIMIT) / total })) : flaws;
}
