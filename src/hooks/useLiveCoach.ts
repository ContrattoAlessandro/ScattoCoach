import { useEffect, useRef, useState, type RefObject } from 'react';
import { engineClient } from '../ai/client';
import type { Point } from '../ai/faces';
import type { LiveResult } from '../ai/protocol';
import { toUpright, visibleCrop } from '../camera/framing';
import { facingPose, type Attitude } from '../camera/gravity';

export interface LiveOptions {
  enabled: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  aspect: number;
  front: boolean;
  quarter: Attitude['quarter'];
  sensors: RefObject<{ attitude: Attitude | null; spin: number | null }>;
  /** Punto toccato nel mirino (0..1, come lo vede l'utente). */
  tap: Point | null;
  ghost: boolean;
  forceCpu: boolean;
}

/** Lato lungo del fotogramma mandato al motore: basta il doppio di cio' che guarda il giudice. */
const FRAME_SIDE = 896;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ciclo dal vivo: un fotogramma alla volta, con una pausa proporzionale al lavoro fatto. Un telefono
 * lento riceve meno fotogrammi invece di scaldarsi, uno veloce arriva a circa quattro al secondo.
 */
export function useLiveCoach(options: LiveOptions): LiveResult | null {
  const [result, setResult] = useState<LiveResult | null>(null);
  const current = useRef(options);
  current.current = options;
  const { enabled, front, aspect, quarter } = options;

  useEffect(() => {
    if (!enabled) {
      setResult(null);
      return;
    }
    let stopped = false;
    const run = async () => {
      let failures = 0;
      await engineClient.call('resetLive').catch(() => undefined);
      while (!stopped) {
        const started = performance.now();
        let pause = 160;
        const video = current.current.videoRef.current;
        if (video && !document.hidden && !video.paused && video.readyState >= 2 && video.videoWidth > 0) {
          try {
            const answer = await look(video, current.current);
            if (stopped) break;
            setResult(answer);
            failures = 0;
            const spent = performance.now() - started;
            pause = Math.max(answer.moving ? 90 : 220 - spent, spent * 0.45);
          } catch {
            if (stopped) break;
            // Di solito e' la GPU tolta all'app dal sistema: si riparte con i modelli gia' scaricati.
            if (++failures >= 3) {
              void engineClient.restart(current.current.forceCpu).catch(() => undefined);
              break;
            }
            pause = 500;
          }
        }
        await sleep(pause);
      }
    };
    void run();
    return () => {
      stopped = true;
    };
  }, [enabled, front, aspect, quarter]);

  return enabled ? result : null;
}

async function look(video: HTMLVideoElement, { aspect, front, quarter, sensors, tap, ghost }: LiveOptions): Promise<LiveResult> {
  const crop = visibleCrop({ width: video.videoWidth, height: video.videoHeight }, aspect);
  const ratio = Math.min(1, FRAME_SIDE / Math.max(crop.width, crop.height));
  const frame = await createImageBitmap(video, Math.round(crop.x), Math.round(crop.y), Math.round(crop.width), Math.round(crop.height), {
    resizeWidth: Math.round(crop.width * ratio),
    resizeHeight: Math.round(crop.height * ratio),
    resizeQuality: 'medium',
  });
  const { attitude, spin } = sensors.current ?? { attitude: null, spin: null };
  return engineClient.call(
    'live',
    {
      frame,
      geometry: { crop: null, mirror: front, quarter },
      pose: attitude ? facingPose(attitude, front) : null,
      tap: tap ? toUpright(tap, quarter) : null,
      spin,
      at: performance.now(),
      coach: true,
      ghost,
    },
    [frame],
  );
}
