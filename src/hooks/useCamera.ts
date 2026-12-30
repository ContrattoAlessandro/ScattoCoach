import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraFacing = 'environment' | 'user';
export type CameraStatus = 'idle' | 'requesting' | 'ready' | 'error';

export interface CameraErrorInfo {
  code: 'insecure-context' | 'permission-denied' | 'not-found' | 'unsupported' | 'unknown';
  title: string;
  message: string;
}

export interface CapturedPhotoPayload {
  imageDataUrl: string;
  thumbnailDataUrl: string;
  analysisImageData: ImageData;
  highResAnalysisImageData?: ImageData;
  width: number;
  height: number;
}

export function useCamera(active: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<CameraErrorInfo | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchEnabled(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (targetFacing: CameraFacing) => {
      stopStream();
      setError(null);
      setStatus('requesting');

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStatus('error');
        setError({
          code: 'insecure-context',
          title: 'Serve una connessione HTTPS',
          message:
            'Su telefono i browser bloccano la fotocamera in HTTP. Avvia con "npm run dev:mobile" (HTTPS) oppure carica una foto dalla galleria.',
        });
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setError({
          code: 'unsupported',
          title: 'Fotocamera non supportata',
          message:
            'Questo browser non espone l’API fotocamera. Puoi comunque caricare qualsiasi foto dalla galleria per valutarla.',
        });
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });

        streamRef.current = stream;

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps.torch));
        } else {
          setTorchSupported(false);
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {
            // Safari sometimes requires a brief wait before play resolves
          });
        }

        setStatus('ready');
      } catch (err) {
        const domErr = err as DOMException | undefined;
        const name = domErr?.name ?? '';
        setStatus('error');

        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError({
            code: 'permission-denied',
            title: 'Permesso fotocamera negato',
            message:
              'Consenti l’accesso alla fotocamera nelle impostazioni del browser e premi Riprova, oppure carica una foto dalla galleria.',
          });
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError({
            code: 'not-found',
            title: 'Nessuna fotocamera rilevata',
            message:
              'Non è stata trovata una fotocamera attiva su questo dispositivo. Puoi provare subito l’app caricando una foto o usando una foto demo.',
          });
        } else {
          setError({
            code: 'unknown',
            title: 'Fotocamera non disponibile',
            message:
              'Impossibile avviare il flusso video (potrebbe essere in uso da un’altra app). Puoi riprovare o caricare una foto.',
          });
        }
      }
    },
    [stopStream],
  );

  useEffect(() => {
    if (!active) {
      stopStream();
      setStatus('idle');
      return;
    }

    void startCamera(facing);

    const handleVisibility = () => {
      if (document.hidden) {
        stopStream();
      } else if (active) {
        void startCamera(facing);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopStream();
    };
  }, [active, facing, startCamera, stopStream]);

  const switchCamera = useCallback(() => {
    setFacing((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }, []);

  const restartCamera = useCallback(() => {
    void startCamera(facing);
  }, [facing, startCamera]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchEnabled, torchSupported]);

  /**
   * Grabs a downsampled frame (240px wide) for ultra-fast live analysis (< 5 ms).
   */
  const grabLiveFrame = useCallback((): ImageData | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const targetW = 240;
    const targetH = Math.max(120, Math.round((video.videoHeight / video.videoWidth) * targetW));

    if (!liveCanvasRef.current) {
      liveCanvasRef.current = document.createElement('canvas');
    }
    const canvas = liveCanvasRef.current;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, targetW, targetH);
    return ctx.getImageData(0, 0, targetW, targetH);
  }, []);

  /**
   * Captures a high-quality JPEG photo, thumbnail, and 480px analysis ImageData from the video stream.
   */
  const capturePhoto = useCallback((): CapturedPhotoPayload | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;

    // 1. Full/display JPEG (capped at 1280px max side for fast mobile storage + Gemini Vision upload)
    const maxDisplaySide = 1280;
    const displayScale = Math.min(1, maxDisplaySide / Math.max(srcW, srcH));
    const dispW = Math.round(srcW * displayScale);
    const dispH = Math.round(srcH * displayScale);

    const displayCanvas = document.createElement('canvas');
    displayCanvas.width = dispW;
    displayCanvas.height = dispH;
    const displayCtx = displayCanvas.getContext('2d', { willReadFrequently: true });
    if (!displayCtx) return null;

    if (facing === 'user') {
      displayCtx.translate(dispW, 0);
      displayCtx.scale(-1, 1);
    }
    displayCtx.drawImage(video, 0, 0, dispW, dispH);
    const imageDataUrl = displayCanvas.toDataURL('image/jpeg', 0.86);
    const highResAnalysisImageData = displayCtx.getImageData(0, 0, dispW, dispH);

    // 2. Thumbnail (320px wide)
    const thumbW = 320;
    const thumbH = Math.max(180, Math.round((dispH / dispW) * thumbW));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const thumbCtx = thumbCanvas.getContext('2d');
    thumbCtx?.drawImage(displayCanvas, 0, 0, thumbW, thumbH);
    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

    // 3. Analysis buffer (420px wide for detailed shot metrics)
    const anW = 420;
    const anH = Math.max(200, Math.round((dispH / dispW) * anW));
    const anCanvas = document.createElement('canvas');
    anCanvas.width = anW;
    anCanvas.height = anH;
    const anCtx = anCanvas.getContext('2d', { willReadFrequently: true });
    if (!anCtx) return null;
    anCtx.drawImage(displayCanvas, 0, 0, anW, anH);
    const analysisImageData = anCtx.getImageData(0, 0, anW, anH);

    return {
      imageDataUrl,
      thumbnailDataUrl,
      analysisImageData,
      highResAnalysisImageData,
      width: dispW,
      height: dispH,
    };
  }, [facing]);

  return {
    videoRef,
    facing,
    status,
    error,
    torchSupported,
    torchEnabled,
    switchCamera,
    restartCamera,
    toggleTorch,
    grabLiveFrame,
    capturePhoto,
  };
}
