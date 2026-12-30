import { ChevronRight, Compass, Grid3x3, ImagePlus, Images, RefreshCw, Settings, SwitchCamera, X, Zap, ZapOff } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Point } from '../ai/faces';
import type { FrameGeometry, LiveResult } from '../ai/protocol';
import { toUpright, visibleCrop } from '../camera/framing';
import { facingPose, type Attitude } from '../camera/gravity';
import type { Advice } from '../coach/techniques';
import { useCamera } from '../hooks/useCamera';
import { useDeviceLevel, useScreenQuarter } from '../hooks/useDeviceLevel';
import { useEngine } from '../hooks/useEngine';
import { useLiveCoach } from '../hooks/useLiveCoach';
import { useObjectUrl } from '../hooks/useObjectUrl';
import type { PhonePose } from '../scene/types';
import type { AppSettings } from '../types/settings';
import type { RetakeContext, Shot } from '../types/shot';
import { BeautyMeter } from './BeautyMeter';
import { EngineCard } from './EngineCard';
import { GROUP_LABEL, points, sceneInWords, signed } from './format';
import { PencilCircle, PencilFrame } from './PencilMarks';
import { TechniqueSketch } from './TechniqueSketch';

export interface CaptureInput {
  source: ImageBitmap;
  geometry: FrameGeometry;
  pose: PhonePose | null;
  tap: Point | null;
}

interface CameraViewProps {
  settings: AppSettings;
  lastShot: Shot | null;
  retake: RetakeContext | null;
  onToggle: (key: 'showGrid' | 'showLevel') => void;
  onOpenSettings: () => void;
  onOpenHistory: () => void;
  onOpenAdvice: (advice: Advice) => void;
  onDismissRetake: () => void;
  onCapture: (input: CaptureInput) => Promise<void>;
  onPickFile: (file: File) => Promise<void>;
}

/** Il punto toccato vale finche' l'inquadratura non cambia davvero. */
const TAP_SURVIVES_MOTION = 900;

/** Prima del primo tocco il browser rifiuta la vibrazione. */
function buzz(milliseconds: number): void {
  const { userActivation } = navigator as { userActivation?: { hasBeenActive: boolean } };
  if (userActivation?.hasBeenActive !== false) navigator.vibrate?.(milliseconds);
}

function useLandscape(): boolean {
  const query = '(orientation: landscape)';
  const [landscape, setLandscape] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const onChange = () => setLandscape(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return landscape;
}

export function CameraView({
  settings, lastShot, retake, onToggle, onOpenSettings, onOpenHistory, onOpenAdvice, onDismissRetake, onCapture, onPickFile,
}: CameraViewProps) {
  const engine = useEngine();
  const camera = useCamera(true);
  const level = useDeviceLevel(true);
  const quarter = useScreenQuarter(level.attitude);
  const aspect = useLandscape() ? 4 / 3 : 3 / 4;
  const front = camera.facing === 'user';

  const [tap, setTap] = useState<Point | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const live = useLiveCoach({
    enabled: settings.liveCoachingEnabled && camera.status === 'ready' && engine.phase === 'ready',
    videoRef: camera.videoRef, aspect, front, quarter, sensors: level.latest, tap,
    ghost: settings.showGhost, forceCpu: settings.compatibility,
  });

  // Ricomponendo, il punto toccato non indica piu' il soggetto.
  const moving = live?.moving ?? false;
  useEffect(() => {
    if (!moving || !tap) return;
    const timer = setTimeout(() => setTap(null), TAP_SURVIVES_MOTION);
    return () => clearTimeout(timer);
  }, [moving, tap]);
  useEffect(() => setTap(null), [front, quarter]);

  const ready = live?.ready ?? false;
  useEffect(() => {
    if (ready && settings.hapticFeedback) buzz(18);
  }, [ready, settings.hapticFeedback]);

  const askSensors = () => {
    if (level.access === 'needs-tap') void level.requestAccess();
  };

  const onTouch = (event: PointerEvent<HTMLDivElement>) => {
    askSensors();
    const video = camera.videoRef.current;
    if (camera.status !== 'ready' || !video?.videoWidth) return;
    const area = event.currentTarget.getBoundingClientRect();
    const point = { x: (event.clientX - area.left) / area.width, y: (event.clientY - area.top) / area.height };
    setTap(point);
    // Dal mirino al video: la fotocamera frontale e' specchiata e il mirino mostra solo un ritaglio.
    const crop = visibleCrop({ width: video.videoWidth, height: video.videoHeight }, aspect);
    void camera.focusAt({
      x: (crop.x + (front ? 1 - point.x : point.x) * crop.width) / video.videoWidth,
      y: (crop.y + point.y * crop.height) / video.videoHeight,
    });
  };

  const shoot = async () => {
    if (busy) return;
    askSensors();
    setBusy(true);
    setProblem(null);
    if (settings.hapticFeedback) buzz(25);
    const attitude = level.latest.current.attitude;
    try {
      const { source, crop } = await camera.capture(aspect);
      await onCapture({
        source,
        geometry: { crop, mirror: front, quarter },
        pose: attitude ? facingPose(attitude, front) : null,
        tap: tap ? toUpright(tap, quarter) : null,
      });
    } catch {
      setProblem('Scatto non riuscito. Riprova.');
      camera.resume();
    } finally {
      setBusy(false);
    }
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      await onPickFile(file);
    } catch {
      setProblem('Non riesco ad aprire questa immagine. Prova con una foto JPEG.');
    } finally {
      setBusy(false);
    }
  };

  // Senza immagine non c'e' un voto dal vivo; il primo download invece serve anche per la galleria.
  const reading = camera.error && engine.phase === 'ready' ? null : (
    <Reading live={live} retake={retake} enabled={settings.liveCoachingEnabled} engineReady={engine.phase === 'ready'} onOpen={onOpenAdvice} onStart={askSensors} />
  );
  const sideways = quarter === 90 || quarter === -90;

  return (
    <div className="flex h-[100dvh] flex-col bg-ink select-none landscape:grid landscape:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)] landscape:grid-rows-[auto_minmax(0,1fr)]">
      <input
        ref={picker}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void pick(file);
        }}
      />

      <header className="flex items-center justify-between gap-3 px-4 pb-1.5 safe-pt landscape:col-start-2 landscape:row-start-1">
        <p className="min-w-0 truncate text-sm text-soft" aria-live="off">
          {live?.scene ? sceneInWords(live.scene.kind, live.scene.light) : 'ScattoCoach'}
        </p>
        <div className="flex shrink-0 items-center">
          <IconButton label="Griglia dei terzi" pressed={settings.showGrid} onClick={() => onToggle('showGrid')} turn={quarter}>
            <Grid3x3 className="h-5 w-5" />
          </IconButton>
          {level.access !== 'missing' ? (
            <IconButton
              label="Livella"
              pressed={settings.showLevel && level.access === 'granted'}
              turn={quarter}
              onClick={() => (level.access === 'granted' ? onToggle('showLevel') : void level.requestAccess())}
            >
              <Compass className="h-5 w-5" />
            </IconButton>
          ) : null}
          {camera.torch.supported ? (
            <IconButton label="Torcia" pressed={camera.torch.on} onClick={() => void camera.toggleTorch()} turn={quarter}>
              {camera.torch.on ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />}
            </IconButton>
          ) : null}
        </div>
      </header>

      <main className="viewfinder-stage min-h-0 flex-1 landscape:row-span-2 landscape:row-start-1 landscape:h-full">
        <div className="viewfinder bg-panel" onPointerDown={onTouch}>
          <video
            ref={camera.videoRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 h-full w-full object-cover ${front ? '-scale-x-100' : ''} ${camera.status === 'ready' ? '' : 'invisible'}`}
          />
          {camera.status === 'ready' ? (
            <>
              <div className="viewfinder-hud" data-quarter={quarter}>
                {settings.showGrid ? <Thirds /> : null}
                {settings.showLevel && level.attitude ? <Level attitude={level.attitude} /> : null}
                {live && !live.moving && !busy ? <Marks live={live} /> : null}
                {sideways ? (
                  <div className="pointer-events-auto absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/85 via-ink/60 to-transparent px-5 pt-10 pb-3" onPointerDown={(e) => e.stopPropagation()}>
                    {reading}
                  </div>
                ) : null}
              </div>
              {tap ? <span className="pointer-events-none absolute h-16 w-16 -translate-x-1/2 -translate-y-1/2 border-2 border-paper/80" style={{ left: `${tap.x * 100}%`, top: `${tap.y * 100}%` }} /> : null}
            </>
          ) : (
            <CameraNotice status={camera.status} error={camera.error} onRetry={camera.restart} onPick={() => picker.current?.click()} />
          )}
        </div>
      </main>

      <section className="flex flex-col gap-3 px-4 pt-3 safe-pb landscape:col-start-2 landscape:row-start-2 landscape:justify-end">
        {problem ? <p className="text-sm text-flaw" role="alert">{problem}</p> : null}
        {retake ? <RetakeStrip retake={retake} shown={live?.tip?.hint ?? null} onDismiss={onDismissRetake} /> : null}
        {sideways ? null : reading}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex items-center gap-1">
            <HistoryButton shot={lastShot} onClick={onOpenHistory} turn={quarter} />
            <IconButton label="Valuta una foto della galleria" onClick={() => picker.current?.click()} turn={quarter}>
              <ImagePlus className="h-6 w-6" />
            </IconButton>
          </div>
          <button
            type="button"
            onClick={() => void shoot()}
            disabled={camera.status !== 'ready' || busy}
            aria-label="Scatta"
            className={`h-18 w-18 rounded-full border-4 p-1 transition active:scale-95 disabled:opacity-40 ${ready ? 'shutter-ready border-good' : 'border-paper'}`}
          >
            <span className={`block h-full w-full rounded-full ${busy ? 'bg-soft' : 'bg-paper'}`} />
          </button>
          <div className="flex items-center justify-end gap-1">
            <IconButton label={front ? 'Usa la fotocamera posteriore' : 'Usa la fotocamera frontale'} onClick={camera.switchCamera} turn={quarter}>
              <SwitchCamera className="h-6 w-6" />
            </IconButton>
            <IconButton label="Impostazioni" onClick={onOpenSettings} turn={quarter}>
              <Settings className="h-6 w-6" />
            </IconButton>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Cosa provare rispetto allo scatto di prima, senza ripetere il consiglio gia' sullo schermo. */
function RetakeStrip({ retake, shown, onDismiss }: { retake: RetakeContext; shown: string | null; onDismiss: () => void }) {
  const reminder = retake.reminders.find((hint) => hint !== shown);
  return (
    <p className="flex items-start justify-between gap-3 text-sm leading-snug">
      <span>
        <strong className="mr-2 font-semibold text-pencil">{reminder ? 'Da provare' : 'Da battere'}</strong>
        {reminder ?? points(retake.parentScore)}
      </span>
      <button type="button" onClick={onDismiss} aria-label="Nascondi il promemoria" className="-m-2 p-2 text-soft">
        <X className="h-4 w-4" />
      </button>
    </p>
  );
}

/** Voto e consiglio del momento, sotto il mirino o sopra l'immagine se il telefono e' girato. */
function Reading({ live, retake, enabled, engineReady, onOpen, onStart }: {
  live: LiveResult | null;
  retake: RetakeContext | null;
  enabled: boolean;
  engineReady: boolean;
  onOpen: (advice: Advice) => void;
  onStart: () => void;
}) {
  if (!engineReady) return <EngineCard onStart={onStart} />;
  if (!enabled) return <p className="text-sm text-soft">Il coach dal vivo è spento: voto e consigli arrivano dopo lo scatto.</p>;
  return (
    <div className="space-y-3">
      <BeautyMeter size="live" score={live?.score ?? null} from={retake?.parentScore ?? null} held={live?.moving ?? false} />
      <CoachStrip live={live} onOpen={onOpen} />
    </div>
  );
}

function CoachStrip({ live, onOpen }: { live: LiveResult | null; onOpen: (advice: Advice) => void }) {
  const box = 'flex min-h-16 w-full items-center gap-3 text-left';
  if (live?.tip && !live.moving) {
    const { tip } = live;
    return (
      <button type="button" className={box} onClick={() => onOpen(tip)}>
        <TechniqueSketch kind={tip.sketch} className="h-14 w-[4.6rem] shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-soft">{tip.idea ? 'Uno spunto' : GROUP_LABEL[tip.group]}</span>
          <span className="block text-[1.05rem] font-semibold leading-tight">{tip.hint}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-soft" aria-hidden />
      </button>
    );
  }
  const [text, tone] = !live || live.score === null
    ? ['Guardo la scena…', 'text-soft']
    : live.moving
      ? ['Componi con calma: il voto torna quando ti fermi.', 'text-soft']
      : live.ready
        ? ['Inquadratura forte: scatta.', 'text-good font-semibold']
        : live.ghost
          ? [`Prova il taglio giallo: ${signed(live.ghost.gain)}`, '']
          : [live.score >= 6.5 ? 'Nessun difetto evidente: scatta quando vuoi.' : 'Nessun difetto evidente, cerco uno spunto…', 'text-soft'];
  return <p className={`${box} text-[1.05rem] leading-tight ${tone}`}>{text}</p>;
}

function Marks({ live }: { live: LiveResult }) {
  const { ghost, tip, subject } = live;
  return (
    <>
      {ghost ? <PencilFrame key={`${ghost.box.x}-${ghost.box.y}`} box={ghost.box} label={signed(ghost.gain)} /> : null}
      {!ghost && tip?.target ? (
        <div key={tip.id} className="absolute inset-0"><PencilCircle at={tip.target} /></div>
      ) : null}
      {!ghost && !tip?.target && subject ? <Corners box={subject} /> : null}
    </>
  );
}

/** Dove l'app pensa che sia il soggetto: se sbaglia, basta toccare quello giusto. */
function Corners({ box }: { box: { x: number; y: number; width: number; height: number } }) {
  const corner = 'absolute h-3.5 w-3.5 border-paper/70';
  return (
    <div className="absolute transition-all duration-300" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}>
      <span className={`${corner} left-0 top-0 border-l-2 border-t-2`} />
      <span className={`${corner} right-0 top-0 border-r-2 border-t-2`} />
      <span className={`${corner} bottom-0 left-0 border-b-2 border-l-2`} />
      <span className={`${corner} bottom-0 right-0 border-b-2 border-r-2`} />
    </div>
  );
}

function Thirds() {
  return (
    <div className="absolute inset-0" aria-hidden>
      {['left-1/3 inset-y-0 w-px', 'left-2/3 inset-y-0 w-px', 'top-1/3 inset-x-0 h-px', 'top-2/3 inset-x-0 h-px'].map((line) => (
        <span key={line} className={`absolute bg-paper/30 ${line}`} />
      ))}
    </div>
  );
}

/** Indicatore discreto: compare quando la scena pende, mai come consiglio. */
function Level({ attitude }: { attitude: Attitude }) {
  const { roll } = attitude;
  const tilt = Math.abs(roll);
  if (attitude.overhead) {
    const straight = 90 - Math.abs(attitude.pitch);
    if (straight > 18) return null;
    return (
      <div className="absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2" aria-hidden>
        <span className={`absolute inset-0 rounded-full border ${straight < 2 ? 'border-good' : 'border-paper/60'}`} />
        <span className={`absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${straight < 2 ? 'bg-good' : 'bg-paper'}`} style={{ marginTop: `${straight * 1.6}px` }} />
      </div>
    );
  }
  if (tilt > 25) return null;
  const straight = tilt < 0.8;
  return (
    <div className={`absolute inset-x-0 top-1/2 flex items-center justify-center gap-2 transition-opacity duration-500 ${straight ? 'opacity-0 delay-700' : ''}`} aria-hidden>
      <span className="h-px w-5 bg-paper/70" />
      <span className={`h-0.5 w-24 ${straight ? 'bg-good' : 'bg-paper'}`} style={{ transform: `rotate(${-roll}deg)` }} />
      <span className="h-px w-5 bg-paper/70" />
    </div>
  );
}

function CameraNotice({ status, error, onRetry, onPick }: {
  status: string;
  error: { title: string; message: string } | null;
  onRetry: () => void;
  onPick: () => void;
}) {
  if (!error) return <p className="absolute inset-0 grid place-items-center text-soft">{status === 'requesting' ? 'Apro la fotocamera…' : ''}</p>;
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-5 p-6" onPointerDown={(event) => event.stopPropagation()}>
      <div>
        <h2 className="text-xl font-semibold">{error.title}</h2>
        <p className="mt-2 max-w-[46ch] text-soft">{error.message}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={onPick} className="flex items-center gap-2 rounded-lg bg-paper px-4 py-3 font-semibold text-ink">
          <ImagePlus className="h-5 w-5" />
          Scegli una foto
        </button>
        <button type="button" onClick={onRetry} className="flex items-center gap-2 rounded-lg border border-line px-4 py-3 font-semibold">
          <RefreshCw className="h-5 w-5" />
          Riprova
        </button>
      </div>
    </div>
  );
}

function IconButton({ label, pressed, turn, onClick, children }: {
  label: string;
  pressed?: boolean;
  turn: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`rounded-full p-2.5 transition active:scale-95 ${pressed === false ? 'text-soft/70' : 'text-paper'}`}
    >
      <span className="block transition-transform duration-300" style={{ transform: `rotate(${-turn}deg)` }}>
        {children}
      </span>
    </button>
  );
}

function HistoryButton({ shot, onClick, turn }: { shot: Shot | null; onClick: () => void; turn: number }) {
  const url = useObjectUrl(shot?.thumbnail);
  return (
    <button type="button" onClick={onClick} aria-label="Apri i provini" title="Provini" className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-raised transition active:scale-95">
      <span className="block h-full w-full transition-transform duration-300" style={{ transform: `rotate(${-turn}deg)` }}>
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <Images className="m-3 h-6 w-6 text-soft" />}
      </span>
      {shot?.review ? <span className="dial absolute bottom-0 right-0 bg-ink/80 px-1 text-xs font-bold">{points(shot.review.score)}</span> : null}
    </button>
  );
}
