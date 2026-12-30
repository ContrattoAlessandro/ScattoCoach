import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point } from '../ai/faces';
import { photoCrop, sameOrientation, visibleCrop, type Crop } from '../camera/framing';
import { openSimulatedStream, simulatedSource } from '../camera/simulated';

export type CameraFacing = 'environment' | 'user';
export type CameraStatus = 'idle' | 'requesting' | 'ready' | 'error';

export interface CameraErrorInfo {
  title: string;
  message: string;
}

/** Fotogramma o foto a piena risoluzione, con la zona che si vedeva nel mirino. */
export interface Captured {
  source: ImageBitmap;
  crop: Crop;
}

/** Funzioni non ancora presenti nei tipi standard del DOM. */
interface PhotoCapabilitiesLike {
  imageWidth?: { max: number };
  imageHeight?: { max: number };
  fillLightMode?: string[];
}
interface ImageCaptureLike {
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number; fillLightMode?: string }): Promise<Blob>;
  getPhotoCapabilities(): Promise<PhotoCapabilitiesLike>;
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;
type ExtraCapabilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[]; exposureMode?: string[] };

const PHOTO_TIMEOUT = 3500;
/** Circa 12 megapixel: oltre, molti telefoni esauriscono la memoria del browser. */
const PHOTO_LIMIT = { width: 4096, height: 3072 };

function explain(error: unknown): CameraErrorInfo {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') {
    return {
      title: 'Permesso fotocamera negato',
      message: 'Tocca il lucchetto accanto all’indirizzo, consenti la fotocamera e poi premi Riprova.',
    };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { title: 'Nessuna fotocamera trovata', message: 'Su questo dispositivo puoi comunque valutare e migliorare le foto della galleria.' };
  }
  return { title: 'Fotocamera non disponibile', message: 'Forse la sta usando un’altra app: chiudila e premi Riprova.' };
}

const timeout = <T,>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tempo scaduto')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

export function useCamera(active: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const attempt = useRef(0);
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<CameraErrorInfo | null>(null);
  const [torch, setTorch] = useState<{ supported: boolean; on: boolean }>({ supported: false, on: false });

  const stop = useCallback(() => {
    attempt.current++;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorch({ supported: false, on: false });
  }, []);

  const start = useCallback(
    async (target: CameraFacing) => {
      stop();
      const mine = attempt.current;
      setError(null);
      setStatus('requesting');
      const simulated = simulatedSource();
      if (!simulated && !navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError(
          window.isSecureContext
            ? { title: 'Fotocamera non supportata', message: 'Questo browser non dà accesso alla fotocamera. Puoi comunque usare le foto della galleria.' }
            : { title: 'Serve una connessione HTTPS', message: 'Dal telefono apri l’app con l’indirizzo https:// mostrato da "npm run dev:mobile".' },
        );
        return;
      }
      try {
        const stream = simulated
          ? await openSimulatedStream(simulated)
          : await navigator.mediaDevices.getUserMedia({
              audio: false,
              // 4:3 come il sensore: il mirino mostra tutto il campo della fotocamera.
              video: { facingMode: { ideal: target }, width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } },
            });
        if (mine !== attempt.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const capabilities = (track.getCapabilities?.() ?? {}) as ExtraCapabilities;
        setTorch({ supported: Boolean(capabilities.torch), on: false });
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        if (mine === attempt.current) setStatus('ready');
      } catch (problem) {
        if (mine !== attempt.current) return;
        setStatus('error');
        setError(explain(problem));
      }
    },
    [stop],
  );

  useEffect(() => {
    if (!active) return;
    void start(facing);
    // In background la fotocamera va liberata per le altre app.
    const onVisibility = () => (document.hidden ? stop() : void start(facing));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
      setStatus('idle');
    };
  }, [active, facing, start, stop]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const on = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch({ supported: true, on });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }, [torch.on]);

  /** Mette a fuoco ed espone sul punto toccato (0..1 nel video), dove il telefono lo permette. */
  const focusAt = useCallback(async (point: Point) => {
    const track = streamRef.current?.getVideoTracks()[0];
    const capabilities = (track?.getCapabilities?.() ?? {}) as ExtraCapabilities;
    const advanced: Record<string, unknown> = {};
    const pick = (modes: string[] | undefined) => ['single-shot', 'continuous'].find((mode) => modes?.includes(mode));
    const focusMode = pick(capabilities.focusMode);
    const exposureMode = pick(capabilities.exposureMode);
    if (!track || (!focusMode && !exposureMode)) return;
    advanced.pointsOfInterest = [point];
    if (focusMode) advanced.focusMode = focusMode;
    if (exposureMode) advanced.exposureMode = exposureMode;
    await track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] }).catch(() => undefined);
  }, []);

  /** Foto alla massima risoluzione utile; se il telefono non collabora, il fotogramma del video. */
  const capture = useCallback(async (aspect: number): Promise<Captured> => {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!video || !track || video.videoWidth === 0) throw new Error('La fotocamera non è pronta');
    const seen = { width: video.videoWidth, height: video.videoHeight };
    const frame = createImageBitmap(video);
    // L'anteprima si ferma sul fotogramma scelto: conferma lo scatto prima ancora della foto.
    video.pause();
    const Capture = (window as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
    if (Capture && !simulatedSource()) {
      try {
        const camera = new Capture(track);
        const limits = await timeout(camera.getPhotoCapabilities(), 800).catch((): PhotoCapabilitiesLike => ({}));
        const blob = await timeout(
          camera.takePhoto({
            ...(limits.imageWidth?.max ? { imageWidth: Math.min(PHOTO_LIMIT.width, limits.imageWidth.max) } : {}),
            ...(limits.imageHeight?.max ? { imageHeight: Math.min(PHOTO_LIMIT.height, limits.imageHeight.max) } : {}),
            ...(limits.fillLightMode?.includes('off') ? { fillLightMode: 'off' } : {}),
          }),
          PHOTO_TIMEOUT,
        );
        const photo = await createImageBitmap(blob);
        if (sameOrientation(photo, seen) && photo.width * photo.height > seen.width * seen.height) {
          (await frame).close();
          return { source: photo, crop: photoCrop(photo, seen, aspect) };
        }
        photo.close();
      } catch {
        // si usa il fotogramma del video
      }
    }
    return { source: await frame, crop: visibleCrop(seen, aspect) };
  }, []);

  const resume = useCallback(() => void videoRef.current?.play().catch(() => undefined), []);

  return {
    videoRef, facing, status, error, torch, capture, resume, focusAt, toggleTorch,
    switchCamera: useCallback(() => setFacing((now) => (now === 'environment' ? 'user' : 'environment')), []),
    restart: useCallback(() => void start(facing), [facing, start]),
  };
}
