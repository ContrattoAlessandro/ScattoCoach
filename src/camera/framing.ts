/** Il mirino e' sempre 3:4 in verticale: cio' che si vede e' cio' che si analizza e si salva. */
export const VIEW_ASPECT = 3 / 4;

export interface Size {
  width: number;
  height: number;
}

export interface Crop extends Size {
  x: number;
  y: number;
}

/** Zona di una sorgente visibile in un riquadro con `object-fit: cover`. */
export function visibleCrop({ width, height }: Size, aspect = VIEW_ASPECT): Crop {
  if (width / height > aspect) {
    const visible = height * aspect;
    return { x: (width - visible) / 2, y: 0, width: visible, height };
  }
  const visible = width / aspect;
  return { x: 0, y: (height - visible) / 2, width, height: visible };
}

/**
 * La foto a piena risoluzione puo' avere proporzioni diverse dal video, che ne e' un ritaglio
 * centrale: prima si ritrova il video dentro la foto, poi la zona visibile dentro il video.
 */
export function photoCrop(photo: Size, video: Size, aspect = VIEW_ASPECT): Crop {
  const inside = visibleCrop(photo, video.width / video.height);
  const seen = visibleCrop(video, aspect);
  const scale = inside.width / video.width;
  return {
    x: inside.x + seen.x * scale,
    y: inside.y + seen.y * scale,
    width: seen.width * scale,
    height: seen.height * scale,
  };
}

/** Video e foto devono essere orientati allo stesso modo, altrimenti il ritaglio non combacia. */
export function sameOrientation(a: Size, b: Size): boolean {
  return a.width === a.height || b.width === b.height || a.width > a.height === b.width > b.height;
}

/** Punto sullo schermo (0..1 nel mirino) -> punto sull'immagine raddrizzata secondo la gravita'. */
export function toUpright(point: { x: number; y: number }, quarter: number): { x: number; y: number } {
  const { x, y } = point;
  if (quarter === 90) return { x: 1 - y, y: x };
  if (quarter === -90) return { x: y, y: 1 - x };
  if (quarter === 180) return { x: 1 - x, y: 1 - y };
  return { x, y };
}
