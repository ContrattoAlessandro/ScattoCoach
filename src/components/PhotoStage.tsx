import { useEffect, useRef, type ReactNode } from 'react';
import type { Review } from '../ai/protocol';

interface PhotoStageProps {
  src: string | undefined;
  width: number;
  height: number;
  alt: string;
  /** Lascia piu' posto a cio' che sta sotto. */
  low?: boolean;
  imageClass?: string;
  children?: ReactNode;
}

/** Foto intera su nero; i figli usano percentuali che coincidono con i bordi dell'immagine. */
export function PhotoStage({ src, width, height, alt, low = false, imageClass = '', children }: PhotoStageProps) {
  return (
    <div className={`stage flex justify-center bg-ink ${low ? 'stage-low' : ''}`}>
      <div className="relative overflow-hidden" style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(var(--stage-height) * ${width / height}))` }}>
        {src ? <img src={src} alt={alt} draggable={false} className={`absolute inset-0 h-full w-full ${imageClass}`} /> : null}
        {children}
      </div>
    </div>
  );
}

/** Foto sopra e testo sotto; con lo schermo sdraiato la foto resta ferma a sinistra e il testo scorre a destra. */
export function SplitView({ stage, children }: { stage: ReactNode; children: ReactNode }) {
  return (
    <div className="flex-1 landscape:grid landscape:grid-cols-[minmax(0,1fr)_minmax(20rem,27rem)] landscape:bg-ink">
      <div className="landscape:sticky landscape:top-14 landscape:self-start">{stage}</div>
      <main className="mx-auto w-full max-w-2xl px-5 pb-32 pt-6 landscape:bg-panel">{children}</main>
    </div>
  );
}

/** Colori della prospettiva aerea: caldo cio' che e' vicino, freddo cio' che e' lontano. */
const NEAR = [255, 190, 60];
const MIDDLE = [150, 140, 140];
const FAR = [40, 90, 190];
export const PLANE_COLORS = { near: 'rgb(255 190 60)', middle: 'rgb(150 140 140)', far: 'rgb(40 90 190)' };

/** Mappa dei piani sopra la foto: stesse soglie usate dal coach (meta' e un sesto della distanza minima). */
export function PlanesOverlay({ planes }: { planes: Review['planes'] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const image = context.createImageData(planes.width, planes.height);
    const step = (value: number, at: number, soft: number) => Math.min(1, Math.max(0, (value - at + soft) / (2 * soft)));
    for (let i = 0; i < planes.data.length; i++) {
      const near = planes.data[i] / 255;
      const a = step(near, 1 / 6, 0.05);
      const b = step(near, 0.5, 0.08);
      for (let c = 0; c < 3; c++) {
        const base = FAR[c] + (MIDDLE[c] - FAR[c]) * a;
        image.data[i * 4 + c] = base + (NEAR[c] - base) * b;
      }
      image.data[i * 4 + 3] = 150;
    }
    context.putImageData(image, 0, 0);
  }, [planes]);
  return <canvas ref={canvas} width={planes.width} height={planes.height} className="absolute inset-0 h-full w-full mix-blend-hard-light" aria-label="Mappa delle distanze" />;
}
