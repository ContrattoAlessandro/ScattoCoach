import type { FrameGeometry } from './protocol';
import { resizePixels, type Pixels } from './pixels';

/**
 * Porta un fotogramma o una foto nell'orientamento giusto: ritaglio del mirino, specchio della
 * fotocamera frontale, poi rotazione perche' l'alto della scena sia in alto.
 */
export function drawUpright(source: ImageBitmap, geometry: FrameGeometry, maxSide = Infinity): OffscreenCanvas {
  const crop = geometry.crop ?? { x: 0, y: 0, width: source.width, height: source.height };
  const ratio = Math.min(1, maxSide / Math.max(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * ratio));
  const height = Math.max(1, Math.round(crop.height * ratio));
  const turned = geometry.quarter === 90 || geometry.quarter === -90;
  const canvas = new OffscreenCanvas(turned ? height : width, turned ? width : height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas non disponibile');
  context.imageSmoothingQuality = 'high';
  context.translate(canvas.width / 2, canvas.height / 2);
  // Telefono ruotato in senso orario: la scena appare girata al contrario e va riportata dritta.
  context.rotate((geometry.quarter * Math.PI) / 180);
  if (geometry.mirror) context.scale(-1, 1);
  context.drawImage(source, crop.x, crop.y, crop.width, crop.height, -width / 2, -height / 2, width, height);
  return canvas;
}

export function readPixels(canvas: OffscreenCanvas): Pixels {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas non disponibile');
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Foto intera in pixel, senza trasformazioni (l'orientamento EXIF e' gia' applicato dal browser). */
export async function decodePhoto(blob: Blob, maxSide = Infinity): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob);
  try {
    return readPixels(drawUpright(bitmap, { crop: null, mirror: false, quarter: 0 }, maxSide));
  } finally {
    bitmap.close();
  }
}

export function toCanvas(image: Pixels): OffscreenCanvas {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas non disponibile');
  const { data } = image;
  const pixels = data.buffer instanceof ArrayBuffer ? (data as Uint8ClampedArray<ArrayBuffer>) : new Uint8ClampedArray(data);
  context.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
  return canvas;
}

export const encodeJpeg = (canvas: OffscreenCanvas, quality: number) => canvas.convertToBlob({ type: 'image/jpeg', quality });

/** Riduzione con filtro proprio: quello del canvas ammorbidisce e sposta il voto di 0,2 punti. */
export function shrink(image: Pixels, maxSide: number): Pixels {
  const ratio = maxSide / Math.max(image.width, image.height);
  if (ratio >= 1) return image;
  return resizePixels(image, Math.max(1, Math.round(image.width * ratio)), Math.max(1, Math.round(image.height * ratio)));
}
