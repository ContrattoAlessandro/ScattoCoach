import { ArrowLeft, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { engineClient, type PlanProgress } from '../ai/client';
import type { Developed } from '../ai/protocol';
import { inscribedScale } from '../edit/geometry';
import { isNeutral, NEUTRAL, withAmounts, type EditAmounts, type EditItem, type EditPlan, type EditRecipe } from '../edit/types';
import { useObjectUrl } from '../hooks/useObjectUrl';
import type { Shot } from '../types/shot';
import { BeautyMeter } from './BeautyMeter';
import { signed } from './format';
import { PencilFrame } from './PencilMarks';
import { PhotoStage, SplitView } from './PhotoStage';

interface EditViewProps {
  shot: Shot;
  onBack: () => void;
  onSave: (copy: Developed, items: EditItem[], amounts: EditAmounts) => Promise<void>;
}

const PREVIEW_SIDE = 900;
/** Ritaglio e raddrizzamento valgono per intero o niente. */
const FIXED = new Set<EditItem['id']>(['straighten', 'crop']);

export function EditView({ shot, onBack, onSave }: EditViewProps) {
  const [plan, setPlan] = useState<EditPlan | null>(null);
  const [progress, setProgress] = useState<PlanProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amounts, setAmounts] = useState<EditAmounts>({});
  const [predicted, setPredicted] = useState<number | null>(null);
  const [frames, setFrames] = useState<{ before: ImageBitmap; after: ImageBitmap } | null>(null);
  const [original, setOriginal] = useState(false);
  const [saving, setSaving] = useState(false);
  const url = useObjectUrl(shot.photo);
  const { photo, pose, tap } = shot;

  const search = useCallback(async () => {
    setError(null);
    setPlan(null);
    try {
      const found = await engineClient.call('plan', { photo, pose, tap });
      setAmounts(Object.fromEntries(found.items.map((item) => [item.id, 1])));
      setPredicted(found.after);
      setPlan(found);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Riprova fra un momento.');
    }
  }, [photo, pose, tap]);

  useEffect(() => engineClient.onPlanProgress(setProgress), []);
  useEffect(() => void search(), [search]);

  const recipe = useMemo(() => (plan ? withAmounts(plan.recipe, amounts) : NEUTRAL), [plan, amounts]);

  // Anteprima subito, voto un attimo dopo: conta solo l'ultima modifica.
  const turn = useRef(0);
  useEffect(() => {
    if (!plan) return;
    const mine = ++turn.current;
    const timer = setTimeout(async () => {
      try {
        const geometry: EditRecipe = { ...NEUTRAL, rotate: recipe.rotate, crop: recipe.crop };
        const [before, after] = await Promise.all([
          engineClient.call('preview', { recipe: geometry, maxSide: PREVIEW_SIDE }),
          engineClient.call('preview', { recipe, maxSide: PREVIEW_SIDE }),
        ]);
        if (mine !== turn.current) return;
        setFrames({ before, after });
        const { score } = await engineClient.call('score', { recipe });
        if (mine === turn.current) setPredicted(score);
      } catch {
        // la prossima modifica ci riprova
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [plan, recipe]);

  const start = shot.review?.score ?? plan?.before ?? null;
  // Il giudice confronta copie ridotte: conta la differenza, sommata al voto dello scatto vero.
  const result = plan && predicted !== null && start !== null ? Math.min(10, Math.max(0.5, start + predicted - plan.before)) : null;
  const nothing = isNeutral(recipe);

  const save = async () => {
    if (!plan) return;
    setSaving(true);
    setError(null);
    try {
      const copy = await engineClient.call('exportEdit', { photo, recipe });
      await onSave(copy, plan.items.filter((item) => (amounts[item.id] ?? 0) > 0), amounts);
    } catch {
      setError('Copia non salvata. Riprova.');
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-panel">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-ink px-2 pb-1.5 safe-pt">
        <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-lg px-3 py-2.5 font-medium">
          <ArrowLeft className="h-5 w-5" />
          Indietro
        </button>
        {frames ? (
          <button type="button" aria-pressed={original} onClick={() => setOriginal((now) => !now)} className={`rounded-full px-4 py-2 text-sm ${original ? 'bg-raised font-semibold' : 'text-soft'}`}>
            Mostra l’originale
          </button>
        ) : null}
      </header>

      <SplitView
        stage={
          frames && !original ? (
            <Comparison before={frames.before} after={frames.after} />
          ) : (
            <PhotoStage src={url} width={shot.width} height={shot.height} alt="Foto originale" low>
              {original && recipe.crop ? <PencilFrame box={onOriginal(recipe, shot.width, shot.height)} label="taglio" /> : null}
            </PhotoStage>
          )
        }
      >
        {plan ? (
          <>
            <BeautyMeter
              score={result}
              from={start}
              caption={plan.items.length ? (nothing ? 'Tutto spento: è la foto originale.' : 'Voto previsto con lo stesso metro usato per la foto.') : undefined}
            />
            {plan.items.length ? (
              <ul className="mt-6 divide-y divide-line">
                {plan.items.map((item) => (
                  <ItemRow key={item.id} item={item} amount={amounts[item.id] ?? 0} onChange={(amount) => setAmounts((now) => ({ ...now, [item.id]: amount }))} />
                ))}
              </ul>
            ) : (
              <p className="mt-6">
                <strong className="block font-semibold">La lascerei così</strong>
                <span className="text-soft">Ho provato {plan.tried} versioni fra tagli, luce, colore e profondità: nessuna la migliora davvero. Per salire serve un altro scatto.</span>
              </p>
            )}
          </>
        ) : error ? (
          <div className="flex items-center justify-between gap-4">
            <p>
              <strong className="block font-semibold">Non sono riuscito a preparare le modifiche</strong>
              <span className="text-sm text-soft">{error}</span>
            </p>
            <button type="button" onClick={() => void search()} className="shrink-0 rounded-lg bg-paper px-4 py-3 font-semibold text-ink">Riprova</button>
          </div>
        ) : (
          <div aria-live="polite">
            <p className="text-soft">
              <strong className="block text-base font-semibold text-paper">{progress?.label ?? 'Guardo la foto'}</strong>
              Tengo solo le modifiche che alzano davvero il voto.
            </p>
            <div className="mt-3 h-1 bg-line">
              <div className="h-full origin-left bg-paper transition-transform" style={{ transform: `scaleX(${progress ? progress.done / progress.total : 0.02})` }} />
            </div>
          </div>
        )}
        {plan && error ? <p className="mt-4 text-sm text-flaw" role="alert">{error}</p> : null}
      </SplitView>

      <footer className="fixed inset-x-0 bottom-0 border-t border-line bg-panel px-5 pt-3 safe-pb">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!plan || nothing || saving}
          className="mx-auto flex w-full max-w-2xl items-center justify-center gap-2 rounded-lg bg-paper px-4 py-3.5 font-semibold text-ink active:scale-[0.98] disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
          {saving ? 'Salvo a piena risoluzione…' : 'Salva copia'}
        </button>
      </footer>
    </div>
  );
}

/** Riquadro del ritaglio visto sulla foto originale (la rotazione e' di pochi gradi: si trascura). */
function onOriginal(recipe: EditRecipe, width: number, height: number) {
  const crop = recipe.crop!;
  const keep = inscribedScale(width, height, recipe.rotate);
  const shift = (1 - keep) / 2;
  return { x: shift + crop.x * keep, y: shift + crop.y * keep, width: crop.width * keep, height: crop.height * keep };
}

function ItemRow({ item, amount, onChange }: { item: EditItem; amount: number; onChange: (amount: number) => void }) {
  const on = amount > 0;
  return (
    <li className="py-4">
      <label className="flex cursor-pointer items-start gap-4">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-3">
            <span className="text-[1.05rem] font-semibold">{item.title}</span>
            <span className={`dial font-bold ${on ? 'text-good' : 'text-soft'}`}>{signed(item.gain)}</span>
          </span>
          <span className="mt-0.5 block text-sm text-soft">{item.reason}</span>
        </span>
        <Switch checked={on} onChange={(checked) => onChange(checked ? 1 : 0)} label={item.title} />
      </label>
      {on && !FIXED.has(item.id) ? (
        <input
          type="range" min={0.2} max={1.5} step={0.05} value={amount}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={`Intensità: ${item.title}`}
          className="mt-3 h-6 w-full"
        />
      ) : null}
    </li>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-paper' : 'bg-line'}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full transition-transform ${checked ? 'translate-x-5 bg-ink' : 'bg-soft'}`} />
    </button>
  );
}

function Painted({ frame, className = '' }: { frame: ImageBitmap; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    target.width = frame.width;
    target.height = frame.height;
    target.getContext('2d')?.drawImage(frame, 0, 0);
  }, [frame]);
  return <canvas ref={canvas} className={`absolute inset-0 h-full w-full ${className}`} />;
}

/** Stesso taglio a sinistra senza modifiche e a destra corretto: si trascina la linea. */
function Comparison({ before, after }: { before: ImageBitmap; after: ImageBitmap }) {
  const [split, setSplit] = useState(0.5);
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId);
    else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const area = event.currentTarget.getBoundingClientRect();
    setSplit(Math.min(1, Math.max(0, (event.clientX - area.left) / area.width)));
  };
  return (
    <PhotoStage src={undefined} width={after.width} height={after.height} alt="" low>
      <div className="absolute inset-0 cursor-ew-resize touch-pan-y select-none" onPointerDown={move} onPointerMove={move}>
        <Painted frame={after} />
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }}>
          <Painted frame={before} />
        </div>
        <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-paper" style={{ left: `${split * 100}%` }}>
          <span className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-paper text-ink" aria-hidden>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 6 L4 12 L9 18 M15 6 L20 12 L15 18" />
            </svg>
          </span>
        </span>
        {split > 0.16 ? <span className="absolute bottom-3 left-3 bg-ink/70 px-2 py-0.5 text-sm">Prima</span> : null}
        {split < 0.84 ? <span className="absolute bottom-3 right-3 bg-ink/70 px-2 py-0.5 text-sm">Dopo</span> : null}
      </div>
    </PhotoStage>
  );
}
