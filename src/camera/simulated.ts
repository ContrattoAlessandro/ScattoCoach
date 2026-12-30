/**
 * Fotocamera finta, solo in sviluppo: mostra una foto con il tremolio di una mano vera.
 * Uso: /?sim=http://localhost:5199/foto.jpg oppure ?sim=a.jpg|b.jpg per cambiare scena ogni 9 secondi.
 * Con &pan=0.3 ricompone: ogni 4,5 secondi si sposta in un secondo su un'altra inquadratura.
 */
export function simulatedSource(): string[] | null {
  if (!import.meta.env.DEV) return null;
  const value = new URLSearchParams(window.location.search).get('sim');
  return value ? value.split('|') : null;
}

const STOPS = [0, 1, -0.6, 0.45, -1];

/** Spostamento laterale (-1..1): fermo quasi sempre, con passaggi morbidi da una sosta all'altra. */
function recomposed(time: number): number {
  const step = Math.floor(time / 4.5);
  const t = Math.min(1, time / 4.5 - step < 0.22 ? (time / 4.5 - step) / 0.22 : 1);
  const from = STOPS[(step + STOPS.length - 1) % STOPS.length];
  const to = STOPS[step % STOPS.length];
  return from + (to - from) * t * t * (3 - 2 * t);
}

export async function openSimulatedStream(sources: readonly string[]): Promise<MediaStream> {
  const photos = await Promise.all(
    sources.map(async (url) => createImageBitmap(await (await fetch(url)).blob())),
  );
  const canvas = document.createElement('canvas');
  // Come un sensore 4:3 tenuto in verticale (o in orizzontale su PC).
  const upright = window.innerHeight > window.innerWidth;
  [canvas.width, canvas.height] = upright ? [1080, 1440] : [1440, 1080];
  const context = canvas.getContext('2d')!;
  const stream = canvas.captureStream(30);
  const [track] = stream.getVideoTracks();
  const started = performance.now();
  let sway = { x: 0, y: 0 };
  const reach = Number(new URLSearchParams(window.location.search).get('pan') ?? 0);
  const draw = () => {
    if (track.readyState === 'ended') return;
    const time = (performance.now() - started) / 1000;
    const photo = photos[Math.floor(time / 9) % photos.length];
    // Deriva lenta piu' tremolio veloce, circa lo 0,4% della larghezza.
    sway = { x: sway.x * 0.97 + (Math.random() - 0.5) * 1.4, y: sway.y * 0.97 + (Math.random() - 0.5) * 1.4 };
    const scale = Math.max(canvas.width / photo.width, canvas.height / photo.height) * 1.03;
    const pan = reach * recomposed(time) * canvas.width;
    context.setTransform(1, 0, 0, 1, canvas.width / 2 + sway.x + pan + Math.sin(time * 0.9) * 2, canvas.height / 2 + sway.y + Math.cos(time * 0.7) * 2);
    context.rotate(Math.sin(time * 0.6) * 0.002);
    context.drawImage(photo, (-photo.width * scale) / 2, (-photo.height * scale) / 2, photo.width * scale, photo.height * scale);
    requestAnimationFrame(draw);
  };
  draw();
  return stream;
}
