import type { ReactNode } from 'react';
import { points } from './format';

interface BeautyMeterProps {
  score: number | null;
  /** Secondo indice: il voto di partenza (correzioni) o dello scatto precedente. */
  from?: number | null;
  /** Il telefono si muove: il voto resta quello dell'ultima inquadratura ferma. */
  held?: boolean;
  /** Riga sotto la scala. */
  caption?: ReactNode;
  size?: 'live' | 'full';
}

const place = (score: number) => `${Math.min(10, Math.max(0, score)) * 10}%`;

/** Il voto letto come su un esposimetro: conta dove cade l'ago rispetto alla foto media. */
export function BeautyMeter({ score, from = null, held = false, caption, size = 'full' }: BeautyMeterProps) {
  const live = size === 'live';
  const gain = score !== null && from !== null ? score - from : 0;
  return (
    <div
      className={`grid w-full grid-cols-[auto_minmax(0,1fr)] items-center ${live ? 'gap-x-4' : 'gap-x-5'}`}
      role="img"
      aria-label={score === null ? 'Voto non ancora disponibile' : `Voto ${points(score)} su 10`}
    >
      <span
        className={`dial min-w-[1.55em] font-bold leading-none transition-opacity ${live ? 'text-[2.6rem]' : 'text-[4rem]'} ${held ? 'opacity-45' : ''}`}
      >
        {score === null ? '–' : points(score)}
      </span>
      <div className="min-w-0 pr-1">
        <div className="relative h-7">
          {Array.from({ length: 21 }, (_, i) => (
            <span
              key={i}
              className={`absolute bottom-0 w-px -translate-x-1/2 ${i % 2 ? 'h-1.5 bg-line' : i === 12 || i === 16 ? 'h-4 bg-paper' : 'h-3 bg-soft/60'}`}
              style={{ left: `${i * 5}%` }}
            />
          ))}
          {score !== null && from !== null && Math.abs(gain) >= 0.05 ? (
            <span
              className={`absolute bottom-0 h-1.5 ${gain > 0 ? 'bg-good' : 'bg-flaw'}`}
              style={{ left: place(Math.min(score, from)), width: `${Math.abs(gain) * 10}%` }}
            />
          ) : null}
          {from !== null ? (
            <span className="absolute bottom-0 h-5 w-[3px] -translate-x-1/2 border border-paper bg-ink" style={{ left: place(from) }} />
          ) : null}
          {score !== null ? (
            <span
              className={`absolute bottom-0 h-7 w-[3px] -translate-x-1/2 bg-paper transition-[left,opacity] duration-300 ease-out ${held ? 'opacity-45' : ''}`}
              style={{ left: place(score) }}
            />
          ) : null}
        </div>
        <div className="relative h-4 text-xs text-soft">
          <span className="absolute -translate-x-1/2 pt-0.5" style={{ left: '60%' }}>
            media
          </span>
          <span className="absolute pt-0.5 whitespace-nowrap" style={{ left: '76.5%' }}>
            migliori 10%
          </span>
        </div>
        {caption ? <p className="mt-1.5 text-sm text-soft">{caption}</p> : null}
      </div>
    </div>
  );
}
