import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Grid3x3,
  History,
  ImagePlus,
  RefreshCw,
  Settings,
  Sparkles,
  SwitchCamera,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import { analyzeFrame } from '../engine/analyzeFrame';
import { LiveCoachStabilizer, type StabilizedLiveFeedback } from '../engine/coachStabilizer';
import { computeMotionStability, prepareFrameBuffers } from '../engine/imageUtils';
import { useCamera, type CapturedPhotoPayload } from '../hooks/useCamera';
import { useDeviceLevel } from '../hooks/useDeviceLevel';
import {
  PHOTO_MODES,
  type AppSettings,
  type MetricKey,
  type PhotoMode,
  type RetakeContext,
} from '../types/analysis';
import { generateDemoShot, processImageFile } from '../utils/canvasHelpers';
import { ScoreRing } from './ScoreRing';

interface CameraViewProps {
  active: boolean;
  mode: PhotoMode;
  settings: AppSettings;
  historyCount: number;
  retakeContext: RetakeContext | null;
  onModeChange: (mode: PhotoMode) => void;
  onToggleGrid: () => void;
  onToggleLevel: () => void;
  onOpenSettings: () => void;
  onOpenHistory: () => void;
  onDismissRetake: () => void;
  onCaptureReady: (payload: CapturedPhotoPayload, tiltDegrees: number | null) => void;
}

const METRIC_ORDER: MetricKey[] = ['composition', 'exposure', 'sharpness', 'color', 'horizon'];

export const CameraView: React.FC<CameraViewProps> = ({
  active,
  mode,
  settings,
  historyCount,
  retakeContext,
  onModeChange,
  onToggleGrid,
  onToggleLevel,
  onOpenSettings,
  onOpenHistory,
  onDismissRetake,
  onCaptureReady,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stabilizerRef = useRef<LiveCoachStabilizer>(new LiveCoachStabilizer());
  const prevGrayRef = useRef<Float32Array | null>(null);
  const lastHapticRef = useRef<number>(0);
  const wasSweetSpotRef = useRef<boolean>(false);
  const tiltRef = useRef<number | null>(null);

  const [liveFeedback, setLiveFeedback] = useState<StabilizedLiveFeedback | null>(null);
  const [showLiveMetrics, setShowLiveMetrics] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const camera = useCamera(active);
  const deviceLevel = useDeviceLevel(active && settings.showLevel);

  useEffect(() => {
    tiltRef.current = deviceLevel.tiltDegrees;
  }, [deviceLevel.tiltDegrees]);

  // Reset stabilizer when photo mode changes
  useEffect(() => {
    stabilizerRef.current.reset();
    prevGrayRef.current = null;
  }, [mode, active]);

  // Real-time ~4 FPS viewfinder analysis loop
  useEffect(() => {
    if (!active || camera.status !== 'ready' || !settings.liveCoachingEnabled) {
      if (!settings.liveCoachingEnabled) {
        setLiveFeedback(null);
      }
      return;
    }

    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const frame = camera.grabLiveFrame();
      if (frame) {
        const buffers = prepareFrameBuffers(frame);
        const stability = computeMotionStability(prevGrayRef.current, buffers.gray);
        prevGrayRef.current = buffers.gray;

        const raw = analyzeFrame(frame, {
          mode,
          gyroTiltDegrees: tiltRef.current,
          stabilityScore: stability,
          buffers,
        });

        const stabilized = stabilizerRef.current.update(raw, Date.now());
        setLiveFeedback(stabilized);

        // Gentle haptic pulse when entering sweet-spot framing
        const now = Date.now();
        if (
          settings.hapticFeedback &&
          stabilized.analysis.isSweetSpot &&
          !wasSweetSpotRef.current &&
          now - lastHapticRef.current > 4000 &&
          typeof navigator !== 'undefined' &&
          typeof navigator.vibrate === 'function'
        ) {
          navigator.vibrate(18);
          lastHapticRef.current = now;
        }
        wasSweetSpotRef.current = stabilized.analysis.isSweetSpot;
      }
    };

    const intervalId = window.setInterval(tick, 240);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    active,
    camera.status,
    camera.grabLiveFrame,
    mode,
    settings.liveCoachingEnabled,
    settings.hapticFeedback,
  ]);

  const handleShutter = () => {
    const payload = camera.capturePhoto();
    if (!payload) return;

    setShutterFlash(true);
    if (
      settings.hapticFeedback &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(25);
    }

    window.setTimeout(() => {
      setShutterFlash(false);
      onCaptureReady(payload, tiltRef.current);
    }, 110);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    try {
      const payload = await processImageFile(file);
      onCaptureReady(payload, null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Errore nel caricamento della foto.');
    }
  };

  const handleDemoShot = (variant: 'flawed' | 'great') => {
    const payload = generateDemoShot(variant);
    onCaptureReady(payload, null);
  };

  const handleLevelToggle = async () => {
    if (deviceLevel.needsPermission && !settings.showLevel) {
      await deviceLevel.requestPermission();
    } else if (deviceLevel.needsPermission && settings.showLevel) {
      await deviceLevel.requestPermission();
      return;
    }
    onToggleLevel();
  };

  const activeTilt = deviceLevel.tiltDegrees ?? liveFeedback?.analysis.tiltDegrees ?? 0;
  const absTilt = Math.abs(activeTilt);
  const isLevelStraight = absTilt <= 2.2;
  const isSweetSpot = Boolean(liveFeedback?.analysis.isSweetSpot);
  const liveScore = liveFeedback?.analysis.overallScore ?? null;
  const focalPoint = liveFeedback?.analysis.focalPoint ?? { x: 0.5, y: 0.5 };

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-zinc-950 select-none">
      {/* Hidden file picker for gallery upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Fullscreen Live Camera Stream */}
      <video
        ref={camera.videoRef}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
          camera.status === 'ready' ? 'opacity-100' : 'opacity-0'
        } ${camera.facing === 'user' ? '-scale-x-100' : ''}`}
      />

      {/* Subtle vignette for HUD readability */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/75" />

      {/* Shutter flash effect */}
      {shutterFlash ? (
        <div className="pointer-events-none absolute inset-0 z-50 bg-white/80 transition-opacity" />
      ) : null}

      {/* Rule of Thirds Grid + Focal Indicator Overlay */}
      {camera.status === 'ready' && settings.showGrid ? (
        <div className="pointer-events-none absolute inset-0 z-10">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/20" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/20" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/20" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/20" />

          {/* Four Rule-of-Thirds Power Points */}
          {[
            { left: '33.333%', top: '33.333%' },
            { left: '66.666%', top: '33.333%' },
            { left: '33.333%', top: '66.666%' },
            { left: '66.666%', top: '66.666%' },
          ].map((pos, idx) => (
            <span
              key={idx}
              style={pos}
              className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/45 ring-2 ring-black/25"
            />
          ))}

          {/* Detected Focal Subject Reticle */}
          {liveFeedback ? (
            <div
              style={{
                left: `${focalPoint.x * 100}%`,
                top: `${focalPoint.y * 100}%`,
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-300 ease-out"
            >
              <div
                className={`h-8 w-8 rounded-full border-2 ${
                  isSweetSpot
                    ? 'border-emerald-400/90 shadow-[0_0_12px_rgba(52,211,153,0.5)]'
                    : 'border-amber-300/75'
                }`}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Center Dynamic Horizon Level */}
      {camera.status === 'ready' && settings.showLevel ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="relative flex items-center justify-center">
            {/* Fixed outer reference ticks */}
            <div className="h-[1.5px] w-6 bg-white/45" />
            <div className="mx-2 relative flex h-10 w-24 items-center justify-center">
              <div
                style={{ transform: `rotate(${-activeTilt}deg)` }}
                className={`h-[2px] w-20 rounded-full transition-colors duration-200 ${
                  isLevelStraight
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                    : absTilt > 6
                      ? 'bg-rose-400'
                      : 'bg-amber-300'
                }`}
              />
              {!isLevelStraight && absTilt >= 2.8 ? (
                <span className="absolute -top-5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-amber-200 tabular-nums">
                  {activeTilt > 0 ? '+' : ''}
                  {Math.round(activeTilt)}°
                </span>
              ) : null}
            </div>
            <div className="h-[1.5px] w-6 bg-white/45" />
          </div>
        </div>
      ) : null}

      {/* TOP HUD BAR */}
      <header className="relative z-20 flex items-center justify-between px-4 safe-pt">
        {/* Left: Live Score Button */}
        <button
          type="button"
          onClick={() => setShowLiveMetrics((prev) => !prev)}
          className="glass-pill flex items-center gap-2.5 rounded-full py-1 pl-1.5 pr-3.5 text-left transition active:scale-95"
          aria-label="Dettaglio punteggi live"
        >
          {liveScore !== null ? (
            <>
              <ScoreRing score={liveScore} size="sm" />
              <div className="leading-tight">
                <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  Live
                </div>
                <div className="text-xs font-semibold text-white">
                  {isSweetSpot
                    ? 'Ottima!'
                    : liveScore >= 6.2
                      ? 'Discreta'
                      : 'Migliorabile'}
                </div>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 px-2 py-1.5">
              <Camera className="h-4 w-4 text-emerald-400" />
              <span className="text-sm font-bold tracking-tight text-white">ScattoCoach</span>
            </div>
          )}
        </button>

        {/* Center Quick Tools */}
        <div className="glass-pill flex items-center gap-1 rounded-full p-1">
          <button
            type="button"
            onClick={onToggleGrid}
            className={`rounded-full p-2 transition ${
              settings.showGrid ? 'bg-white/20 text-white' : 'text-zinc-400 hover:text-white'
            }`}
            title="Griglia Regola dei Terzi"
            aria-label="Attiva o disattiva griglia"
          >
            <Grid3x3 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleLevelToggle()}
            className={`rounded-full p-2 transition ${
              settings.showLevel ? 'bg-white/20 text-white' : 'text-zinc-400 hover:text-white'
            }`}
            title={
              deviceLevel.needsPermission
                ? 'Attiva livella (richiede permesso sensori iOS)'
                : 'Livella orizzonte'
            }
            aria-label="Attiva o disattiva livella"
          >
            <Compass className="h-4 w-4" />
          </button>

          {camera.torchSupported ? (
            <button
              type="button"
              onClick={() => void camera.toggleTorch()}
              className={`rounded-full p-2 transition ${
                camera.torchEnabled
                  ? 'bg-amber-400/25 text-amber-300'
                  : 'text-zinc-400 hover:text-white'
              }`}
              title="Torcia / Flash"
              aria-label="Attiva o disattiva torcia"
            >
              {camera.torchEnabled ? <Zap className="h-4 w-4" /> : <ZapOff className="h-4 w-4" />}
            </button>
          ) : null}
        </div>

        {/* Right: History & Settings */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenHistory}
            className="glass-pill relative flex h-10 w-10 items-center justify-center rounded-full text-zinc-100 transition active:scale-95"
            aria-label="Storico scatti"
          >
            <History className="h-4.5 w-4.5" />
            {historyCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-zinc-950">
                {historyCount > 99 ? '99+' : historyCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="glass-pill flex h-10 w-10 items-center justify-center rounded-full text-zinc-100 transition active:scale-95"
            aria-label="Impostazioni"
          >
            <Settings className="h-4.5 w-4.5" />
          </button>
        </div>
      </header>

      {/* Expandable Live Metrics Popover */}
      {showLiveMetrics && liveFeedback ? (
        <div className="relative z-30 mx-4 mt-2 max-w-sm rounded-2xl p-3.5 glass-panel">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Metriche live
            </span>
            <button
              type="button"
              onClick={() => setShowLiveMetrics(false)}
              className="rounded-full p-1 text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-2">
            {METRIC_ORDER.map((key) => {
              const m = liveFeedback.analysis.metrics[key];
              const barColor =
                m.status === 'good'
                  ? 'bg-emerald-400'
                  : m.status === 'warn'
                    ? 'bg-amber-400'
                    : 'bg-rose-400';
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-200">{m.label}</span>
                    <span className="font-semibold tabular-nums text-white">
                      {m.score.toFixed(1)}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${m.score * 10}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Retake Reminder Banner */}
      {retakeContext ? (
        <div className="relative z-20 mx-4 mt-2.5">
          <div className="glass-panel mx-auto flex max-w-md items-start justify-between gap-2.5 rounded-2xl border-emerald-500/35 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                Rifacciamo meglio (precedente {retakeContext.parentScore.toFixed(1)}/10)
              </div>
              <p className="mt-0.5 text-xs leading-snug text-zinc-100">
                {retakeContext.reminders[0] ?? 'Applica i suggerimenti e prova una nuova inquadratura.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onDismissRetake}
              className="rounded-full p-1 text-zinc-400 hover:text-white"
              aria-label="Chiudi promemoria"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* MIDDLE AREA: Camera Error / Loading Fallback OR Clear Viewfinder */}
      <main className="relative z-20 flex flex-1 flex-col items-center justify-center px-5">
        {camera.status === 'requesting' ? (
          <div className="glass-panel flex flex-col items-center gap-3 rounded-3xl px-6 py-6 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
            <p className="text-sm font-medium text-zinc-200">Avvio fotocamera in corso…</p>
          </div>
        ) : null}

        {camera.status === 'error' && camera.error ? (
          <div className="glass-panel w-full max-w-sm rounded-3xl p-5 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-white">{camera.error.title}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">{camera.error.message}</p>

            {uploadError ? (
              <p className="mt-2 rounded-xl bg-rose-500/15 px-3 py-1.5 text-xs text-rose-300">
                {uploadError}
              </p>
            ) : null}

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 active:scale-[0.98]"
              >
                <ImagePlus className="h-4 w-4" />
                Carica una foto da analizzare
              </button>

              <button
                type="button"
                onClick={camera.restartCamera}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/15"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Riprova fotocamera
              </button>

              <div className="mt-1 border-t border-white/10 pt-3">
                <p className="mb-2 text-[11px] font-medium text-zinc-400">
                  Oppure testa subito il motore con una foto demo:
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleDemoShot('flawed')}
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
                  >
                    Demo: Scatto da migliorare
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDemoShot('great')}
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20"
                  >
                    Demo: Scatto riuscito
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </main>

      {/* BOTTOM CONTROLS AREA */}
      <footer className="relative z-20 flex flex-col items-center gap-3 px-4 safe-pb">
        {/* Live Coaching Hint Pill */}
        {camera.status === 'ready' && settings.liveCoachingEnabled && liveFeedback ? (
          <div className="flex max-w-md justify-center">
            {liveFeedback.readyMessage ? (
              <div className="flex items-center gap-2 rounded-full border border-emerald-400/45 bg-emerald-950/80 px-4 py-2 text-xs font-semibold text-emerald-200 shadow-lg backdrop-blur-md">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{liveFeedback.readyMessage}</span>
              </div>
            ) : liveFeedback.activeTip ? (
              <div
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
                  liveFeedback.activeTip.priority === 'high'
                    ? 'border-rose-400/45 bg-rose-950/80 text-rose-100'
                    : 'border-amber-400/40 bg-zinc-950/80 text-amber-100'
                }`}
              >
                <AlertTriangle
                  className={`h-3.5 w-3.5 shrink-0 ${
                    liveFeedback.activeTip.priority === 'high'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                  }`}
                />
                <span>{liveFeedback.activeTip.shortLiveHint}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Photo Mode Selector Strip */}
        <div className="no-scrollbar flex w-full max-w-md items-center justify-start gap-1.5 overflow-x-auto px-1 py-0.5 sm:justify-center">
          {PHOTO_MODES.map((m) => {
            const selected = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onModeChange(m.id)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  selected
                    ? 'bg-white text-zinc-950 shadow'
                    : 'bg-black/45 text-zinc-300 hover:bg-black/65 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Shutter Row */}
        <div className="flex w-full max-w-sm items-center justify-between px-4 pt-1">
          {/* Upload / Gallery Button */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="glass-pill flex h-12 w-12 items-center justify-center rounded-2xl text-zinc-100 transition active:scale-95"
            title="Analizza una foto dalla galleria"
            aria-label="Carica foto dalla galleria"
          >
            <ImagePlus className="h-5 w-5" />
          </button>

          {/* Main Shutter Button */}
          <button
            type="button"
            onClick={handleShutter}
            disabled={camera.status !== 'ready'}
            aria-label="Scatta e valuta la foto"
            className={`relative flex h-20 w-20 items-center justify-center rounded-full border-4 transition active:scale-90 disabled:opacity-35 ${
              isSweetSpot
                ? 'border-emerald-400 shutter-ready'
                : liveScore !== null && liveScore < 5.2
                  ? 'border-rose-400/85'
                  : 'border-white/90'
            }`}
          >
            <span
              className={`h-15 w-15 rounded-full transition-colors ${
                isSweetSpot ? 'bg-emerald-300' : 'bg-white'
              }`}
            />
          </button>

          {/* Flip Camera Button */}
          <button
            type="button"
            onClick={camera.switchCamera}
            disabled={camera.status !== 'ready'}
            className="glass-pill flex h-12 w-12 items-center justify-center rounded-2xl text-zinc-100 transition active:scale-95 disabled:opacity-35"
            title="Cambia fotocamera (anteriore/posteriore)"
            aria-label="Cambia fotocamera"
          >
            <SwitchCamera className="h-5 w-5" />
          </button>
        </div>
      </footer>
    </div>
  );
};
