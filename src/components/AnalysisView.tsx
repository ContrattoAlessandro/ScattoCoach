import { ArrowLeft, Camera, ChevronDown, Download, Loader2, Settings, Share2, Trash2, WandSparkles } from 'lucide-react';
import { useState } from 'react';
import type { Review } from '../ai/protocol';
import { ATTRIBUTE_KEYS } from '../ai/sceneEncoder';
import type { Advice } from '../coach/techniques';
import { useEngine } from '../hooks/useEngine';
import { useObjectUrl } from '../hooks/useObjectUrl';
import type { Shot } from '../types/shot';
import { canSharePhoto, downloadPhoto, photoName, sharePhoto } from '../utils/canvasHelpers';
import { AdviceDetail } from './AdviceDetail';
import { BeautyMeter } from './BeautyMeter';
import { EngineCard } from './EngineCard';
import { aimInWords, ATTRIBUTE_LABEL, GROUP_LABEL, LIGHT_LABEL, points, ranking, SCENE_LABEL, verdict } from './format';
import { ofPercent } from '../utils/italian';
import { PencilCircle } from './PencilMarks';
import { PhotoStage, PLANE_COLORS, PlanesOverlay, SplitView } from './PhotoStage';
import { TechniqueSketch } from './TechniqueSketch';

interface AnalysisViewProps {
  shot: Shot;
  /** Scatto da confrontare: quello rifatto o l'originale di una copia corretta. */
  reference: Shot | null;
  reviewError: string | null;
  hasGeminiKey: boolean;
  opinionLoading: boolean;
  opinionError: string | null;
  onBack: () => void;
  onRetryReview: () => void;
  onRetake: (shot: Shot) => void;
  onEdit: (shot: Shot) => void;
  onAskOpinion: (shot: Shot) => void;
  onOpenSettings: () => void;
  onCompare: (before: Shot, after: Shot) => void;
  onDelete: (shot: Shot) => void;
}

type Layer = 'photo' | 'planes' | 'tones';
const LAYERS: { id: Layer; label: string }[] = [
  { id: 'photo', label: 'Foto' },
  { id: 'planes', label: 'Distanze' },
  { id: 'tones', label: 'Luci e ombre' },
];

export function AnalysisView({
  shot, reference, reviewError, hasGeminiKey, opinionLoading, opinionError,
  onBack, onRetryReview, onRetake, onEdit, onAskOpinion, onOpenSettings, onCompare, onDelete,
}: AnalysisViewProps) {
  const [layer, setLayer] = useState<Layer>('photo');
  const [confirming, setConfirming] = useState(false);
  const url = useObjectUrl(shot.photo);
  const { review } = shot;
  const name = photoName(shot.createdAt, shot.edit ? '-corretta' : '');
  // I segni sulla foto portano lo stesso numero della tecnica a cui si riferiscono.
  const marks = review?.advice.flatMap((advice, i) => (advice.target ? [{ at: advice.target, label: String(i + 1) }] : [])) ?? [];

  return (
    <div className="flex min-h-[100dvh] flex-col bg-panel">
      <header className="sticky top-0 z-10 bg-ink safe-pt">
        <div className="flex items-center justify-between px-2 pb-1.5">
          <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-lg px-3 py-2.5 font-medium">
            <ArrowLeft className="h-5 w-5" />
            Indietro
          </button>
          <div className="flex">
            <button type="button" aria-label="Elimina" title="Elimina" aria-expanded={confirming} onClick={() => setConfirming(!confirming)} className="rounded-full p-3 text-soft hover:text-paper">
              <Trash2 className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Scarica" title="Scarica" onClick={() => downloadPhoto(shot.photo, name)} className="rounded-full p-3">
              <Download className="h-5 w-5" />
            </button>
            {canSharePhoto(shot.photo) ? (
              <button type="button" aria-label="Condividi" title="Condividi" onClick={() => void sharePhoto(shot.photo, name)} className="rounded-full p-3">
                <Share2 className="h-5 w-5" />
              </button>
            ) : null}
          </div>
        </div>
        {/* Dentro la testata fissa: si vede anche a pagina scorsa. */}
        {confirming ? (
          <div className="flex items-center justify-between gap-4 bg-raised px-5 py-3" role="alertdialog" aria-label="Conferma eliminazione">
            <p className="text-sm">Eliminare questa foto? Non si può recuperare.</p>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={() => setConfirming(false)} className="rounded-lg px-3 py-2 text-sm font-semibold">Tienila</button>
              <button type="button" onClick={() => onDelete(shot)} className="rounded-lg bg-flaw px-3 py-2 text-sm font-semibold text-ink">Elimina</button>
            </div>
          </div>
        ) : null}
      </header>

      <SplitView
        stage={
          <>
            <PhotoStage src={url} width={shot.width} height={shot.height} alt="La tua foto" imageClass={layer === 'planes' ? 'grayscale' : ''}>
              {review && layer === 'photo' ? marks.map((mark) => <PencilCircle key={mark.label} at={mark.at} label={mark.label} />) : null}
              {review && layer === 'planes' ? <PlanesOverlay planes={review.planes} /> : null}
              {review && layer === 'tones' ? <Histogram bins={review.histogram} /> : null}
            </PhotoStage>
            {review ? (
              <div className="flex justify-center gap-1 bg-ink pb-2 pt-1.5" role="group" aria-label="Cosa mostrare sulla foto">
                {LAYERS.map(({ id, label }) => (
                  <button key={id} type="button" aria-pressed={layer === id} onClick={() => setLayer(id)} className={`rounded-full px-4 py-2 text-sm ${layer === id ? 'bg-raised font-semibold' : 'text-soft'}`}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        }
      >
        {review ? (
          <Report
            shot={shot} review={review} reference={reference} hasGeminiKey={hasGeminiKey} opinionLoading={opinionLoading} opinionError={opinionError}
            onCompare={onCompare} onAskOpinion={onAskOpinion} onOpenSettings={onOpenSettings}
          />
        ) : reviewError ? (
          <div className="flex items-center justify-between gap-4">
            <p>
              <strong className="block font-semibold">Non sono riuscito a valutare questa foto</strong>
              <span className="text-sm text-soft">{reviewError}</span>
            </p>
            <button type="button" onClick={onRetryReview} className="shrink-0 rounded-lg bg-paper px-4 py-3 font-semibold text-ink">Riprova</button>
          </div>
        ) : (
          <Waiting />
        )}
      </SplitView>

      <footer className="fixed inset-x-0 bottom-0 border-t border-line bg-panel px-5 pt-3 safe-pb">
        <div className="mx-auto grid max-w-2xl grid-cols-2 gap-3">
          <button type="button" onClick={() => onRetake(shot)} className="flex items-center justify-center gap-2 rounded-lg border border-line px-4 py-3.5 font-semibold active:scale-[0.98]">
            <Camera className="h-5 w-5" />
            Rifai la foto
          </button>
          <button type="button" onClick={() => onEdit(shot)} disabled={!review} className="flex items-center justify-center gap-2 rounded-lg bg-paper px-4 py-3.5 font-semibold text-ink active:scale-[0.98] disabled:opacity-40">
            <WandSparkles className="h-5 w-5" />
            Migliora la foto
          </button>
        </div>
      </footer>
    </div>
  );
}

function Waiting() {
  const { phase } = useEngine();
  if (phase !== 'ready') return <EngineCard />;
  return (
    <p className="flex items-center gap-3 text-soft" aria-live="polite">
      <Loader2 className="h-5 w-5 animate-spin" />
      Guardo la foto…
    </p>
  );
}

function Report({ shot, review, reference, hasGeminiKey, opinionLoading, opinionError, onCompare, onAskOpinion, onOpenSettings }: {
  review: Review;
} & Pick<AnalysisViewProps, 'shot' | 'reference' | 'hasGeminiKey' | 'opinionLoading' | 'opinionError' | 'onCompare' | 'onAskOpinion' | 'onOpenSettings'>) {
  return (
    <div className="space-y-10">
      <section>
        <BeautyMeter score={review.score} from={reference?.review?.score ?? null} caption={`${verdict(review.score)}. ${ranking(review.percentile)}.`} />
        {review.flaws.length ? (
          <ul className="mt-5 space-y-3">
            {review.flaws.map((flaw) => (
              <li key={flaw.id} className="flex gap-4 text-sm leading-snug">
                <span className="dial w-10 shrink-0 text-lg font-bold leading-tight text-flaw">−{points(flaw.penalty)}</span>
                <span>
                  <strong className="font-semibold">{flaw.label}.</strong> <span className="text-soft">{flaw.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {reference?.review ? (
          <button type="button" onClick={() => onCompare(reference, shot)} className="mt-4 rounded-lg border border-line px-4 py-2.5 text-sm font-semibold">
            {shot.edit ? 'Confronta con l’originale' : 'Confronta con lo scatto precedente'}
          </button>
        ) : null}
      </section>

      {review.advice.length ? (
        <section>
          <h2 className="text-xl font-semibold">Per rifarla più forte</h2>
          <ol className="mt-3 divide-y divide-line">
            {review.advice.map((advice, i) => (
              <AdviceRow key={advice.id} advice={advice} number={i + 1} startOpen={i === 0} />
            ))}
          </ol>
        </section>
      ) : null}

      {review.strengths.length ? (
        <section>
          <h2 className="text-xl font-semibold">Da tenere</h2>
          <ul className="mt-3 space-y-2 border-l-2 border-good pl-4">
            {review.strengths.map((strength) => (
              <li key={strength}>{strength}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h2 className="text-xl font-semibold">Pagella</h2>
        <p className="mt-1 text-sm text-soft">Ogni segno dice dove cade la tua foto rispetto alle altre del campione.</p>
        <dl className="mt-4 space-y-3.5">
          {ATTRIBUTE_KEYS.map((key) => (
            <div key={key} className="grid grid-cols-[minmax(0,10.5rem)_1fr] items-center gap-4">
              <dt className="text-sm">{ATTRIBUTE_LABEL[key]}</dt>
              <dd className="relative h-4" aria-label={`meglio ${ofPercent(review.attributes[key])}`}>
                <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                <span className="absolute left-1/2 top-1/2 h-2.5 w-px -translate-y-1/2 bg-soft/60" />
                <span className="absolute top-0 h-4 w-[3px] -translate-x-1/2 bg-paper" style={{ left: `${2 + review.attributes[key] * 96}%` }} />
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <Facts review={review} />
      <Opinion shot={shot} hasKey={hasGeminiKey} loading={opinionLoading} error={opinionError} onAsk={onAskOpinion} onOpenSettings={onOpenSettings} />
    </div>
  );
}

function AdviceRow({ advice, number, startOpen }: { advice: Advice; number: number; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((now) => !now)} className="flex w-full items-center gap-4 py-4 text-left">
        <TechniqueSketch kind={advice.sketch} className="h-14 w-[4.6rem] shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-soft">
            {advice.target ? <span className="dial font-bold text-pencil">{number} </span> : null}
            {advice.idea ? 'Uno spunto' : GROUP_LABEL[advice.group]}
          </span>
          <span className="block text-[1.05rem] font-semibold leading-snug">{advice.title}</span>
        </span>
        <ChevronDown className={`h-5 w-5 shrink-0 text-soft transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open ? (
        <div className="pb-5">
          <AdviceDetail advice={advice} />
        </div>
      ) : null}
    </li>
  );
}

function Facts({ review }: { review: Review }) {
  const { facts } = review;
  const light = [review.light && LIGHT_LABEL[review.light], facts.lightFrom].filter(Boolean).join(', ');
  const rows: [string, string][] = [
    ['Scena', SCENE_LABEL[review.kind]],
    ...(light ? ([['Luce', light]] as [string, string][]) : []),
    ...(facts.pitch === null ? [] : ([['Obiettivo', aimInWords(facts.pitch, facts.pitchMeasured)]] as [string, string][])),
    ...(facts.separation === null ? [] : ([['Soggetto', facts.separation > 0.55 ? 'Ben staccato dallo sfondo' : facts.separation > 0.32 ? 'Abbastanza staccato dallo sfondo' : 'Quasi attaccato allo sfondo']] as [string, string][])),
  ];
  const planes = [
    { label: 'Vicino', share: facts.near, color: PLANE_COLORS.near },
    { label: 'A metà', share: facts.middle, color: PLANE_COLORS.middle },
    { label: 'Lontano', share: facts.far, color: PLANE_COLORS.far },
  ];
  return (
    <section>
      <h2 className="text-xl font-semibold">Cosa ha capito l’app</h2>
      <dl className="mt-3 space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[6.5rem_1fr] gap-3">
            <dt className="text-soft">{label}</dt>
            <dd className="first-letter:uppercase">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex h-3 gap-0.5" aria-hidden>
        {planes.map(({ label, share, color }) => (share > 0.005 ? <span key={label} style={{ flexGrow: share, backgroundColor: color }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {planes.map(({ label, share, color }) => (
          <li key={label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5" style={{ backgroundColor: color }} />
            {label} {Math.round(share * 100)}%
          </li>
        ))}
      </ul>
    </section>
  );
}

function Opinion({ shot, hasKey, loading, error, onAsk, onOpenSettings }: {
  shot: Shot;
  hasKey: boolean;
  loading: boolean;
  error: string | null;
  onAsk: (shot: Shot) => void;
  onOpenSettings: () => void;
}) {
  const { opinion } = shot;
  return (
    <section>
      <h2 className="text-xl font-semibold">Secondo parere</h2>
      {opinion ? (
        <div className="mt-3 space-y-4">
          <p>
            <span className="dial mr-3 text-3xl font-bold">{points(opinion.score)}</span>
            <strong className="font-semibold">{opinion.verdict}</strong>
          </p>
          <p className="text-soft">{opinion.summary}</p>
          {opinion.techniques.map((technique) => (
            <div key={technique.title} className="border-l-2 border-line pl-4">
              <h3 className="font-semibold">{technique.title}</h3>
              <p className="mt-1">{technique.how}</p>
              <p className="mt-1 text-sm text-soft">{technique.why}</p>
            </div>
          ))}
          <p className="text-sm text-soft">Voto di {opinion.model}: non cambia quello dell’app.</p>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-soft">
            {hasKey
              ? 'Gemini guarda la foto e propone altre tecniche. La foto viene inviata a Google; il voto dell’app non cambia.'
              : 'Con una chiave gratuita di Google, Gemini può commentare la foto. Facoltativo: tutto il resto funziona senza rete.'}
          </p>
          {error ? <p className="mt-3 text-sm text-flaw" role="alert">{error}</p> : null}
          <button
            type="button"
            disabled={loading}
            onClick={() => (hasKey ? onAsk(shot) : onOpenSettings())}
            className="mt-4 flex items-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : hasKey ? null : <Settings className="h-4 w-4" />}
            {loading ? 'Gemini sta guardando…' : hasKey ? 'Chiedi a Gemini' : 'Aggiungi la chiave'}
          </button>
        </>
      )}
    </section>
  );
}

function Histogram({ bins }: { bins: number[] }) {
  return (
    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/90 to-transparent px-4 pb-3 pt-10">
      <div className="flex h-20 items-end gap-px" aria-hidden>
        {bins.map((value, i) => (
          <span key={i} className="flex-1 bg-paper" style={{ height: `${Math.max(1, value * 100)}%`, opacity: 0.35 + (i / bins.length) * 0.65 }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-soft">
        <span>nero</span>
        <span>bianco</span>
      </div>
    </div>
  );
}
