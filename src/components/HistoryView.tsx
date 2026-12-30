import { ArrowLeft, ImagePlus } from 'lucide-react';
import { useState } from 'react';
import { useObjectUrl } from '../hooks/useObjectUrl';
import type { Shot } from '../types/shot';
import { points } from './format';

interface HistoryViewProps {
  shots: Shot[];
  onBack: () => void;
  onOpen: (shot: Shot) => void;
  onDelete: (ids: string[]) => void;
  onCompare: (before: Shot, after: Shot) => void;
  onPickFile: (file: File) => void;
}

const dayAndHour = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Foglio di provini: tutte le prove una accanto all'altra, la migliore cerchiata a matita. */
export function HistoryView({ shots, onBack, onOpen, onDelete, onCompare, onPickFile }: HistoryViewProps) {
  const [selected, setSelected] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const best = shots.reduce<Shot | null>((top, shot) => (shot.review && shot.review.score > (top?.review?.score ?? 0) ? shot : top), null);

  const toggle = (id: string) => {
    setConfirming(false);
    setSelected((now) => (now?.includes(id) ? now.filter((other) => other !== id) : [...(now ?? []), id]));
  };
  const stop = () => {
    setSelected(null);
    setConfirming(false);
  };
  const compare = () => {
    const pair = shots.filter((shot) => selected?.includes(shot.id)).sort((a, b) => a.createdAt - b.createdAt);
    if (pair.length === 2) onCompare(pair[0], pair[1]);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-ink">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-ink px-2 pb-1.5 safe-pt">
        <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-lg px-3 py-2.5 font-medium">
          <ArrowLeft className="h-5 w-5" />
          Indietro
        </button>
        {shots.length ? (
          <button type="button" onClick={() => (selected ? stop() : setSelected([]))} className="rounded-lg px-3 py-2.5 font-medium">
            {selected ? 'Annulla' : 'Seleziona'}
          </button>
        ) : null}
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-3 pb-28">
        <h1 className="px-1 pb-4 pt-2 text-2xl font-semibold">Provini</h1>
        {shots.length ? (
          <ul className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-4 lg:grid-cols-5">
            {shots.map((shot) => (
              <Frame
                key={shot.id} shot={shot} best={shot === best && shots.length > 2} selected={selected?.includes(shot.id) ?? null}
                onPress={() => (selected ? toggle(shot.id) : onOpen(shot))}
              />
            ))}
          </ul>
        ) : (
          <div className="px-1">
            <p className="max-w-[46ch] text-soft">Qui trovi tutti gli scatti con il loro voto. Fotografa qualcosa, oppure parti da una foto che hai già.</p>
            <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-paper px-4 py-3 font-semibold text-ink">
              <ImagePlus className="h-5 w-5" />
              Scegli una foto
              <input type="file" accept="image/*" className="sr-only" onChange={(event) => event.target.files?.[0] && onPickFile(event.target.files[0])} />
            </label>
          </div>
        )}
      </main>

      {selected ? (
        <footer className="fixed inset-x-0 bottom-0 border-t border-line bg-panel px-5 pt-3 safe-pb">
          <div className="mx-auto grid max-w-2xl grid-cols-2 gap-3">
            <button
              type="button" disabled={selected.length === 0}
              onClick={() => {
                if (!confirming) return setConfirming(true);
                onDelete(selected);
                stop();
              }}
              className={`rounded-lg px-4 py-3.5 font-semibold disabled:opacity-40 ${confirming ? 'bg-flaw text-ink' : 'border border-line'}`}
            >
              {confirming ? `Elimina ${selected.length === 1 ? 'la foto' : `${selected.length} foto`} per sempre` : 'Elimina'}
            </button>
            <button type="button" disabled={selected.length !== 2} onClick={compare} className="rounded-lg bg-paper px-4 py-3.5 font-semibold text-ink disabled:opacity-40">
              {selected.length === 2 ? 'Confronta' : 'Scegline due per confrontarle'}
            </button>
          </div>
        </footer>
      ) : null}
    </div>
  );
}

function Frame({ shot, best, selected, onPress }: { shot: Shot; best: boolean; selected: boolean | null; onPress: () => void }) {
  const url = useObjectUrl(shot.thumbnail);
  const when = dayAndHour.format(shot.createdAt);
  return (
    <li>
      <button
        type="button" onClick={onPress} aria-pressed={selected ?? undefined}
        aria-label={`${shot.edit ? 'Copia corretta' : 'Foto'} del ${when}${shot.review ? `, voto ${points(shot.review.score)}` : ''}${best ? ', la migliore' : ''}`}
        className="block w-full text-left"
      >
        <span className={`block aspect-[3/4] overflow-hidden bg-raised ${selected ? 'outline-3 outline-paper' : ''} ${selected === false ? 'opacity-60' : ''}`}>
          {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
        </span>
        <span className="mt-1.5 flex items-center gap-2 px-0.5">
          <span className="dial relative text-xl font-bold leading-none">
            {shot.review ? points(shot.review.score) : '–'}
            {best ? (
              <svg viewBox="0 0 60 40" className="absolute -inset-x-2 -inset-y-2 h-[calc(100%+1rem)] w-[calc(100%+1rem)] overflow-visible" preserveAspectRatio="none" aria-hidden>
                <path className="pencil-mark" pathLength={1} strokeWidth={2.4} vectorEffect="non-scaling-stroke" d="M36 3 C14 0 2 10 3 21 C4 34 20 39 35 37 C52 35 59 24 55 13 C51 3 33 1 19 6" />
              </svg>
            ) : null}
          </span>
          <span className="min-w-0 truncate text-xs text-soft">{shot.edit ? 'corretta' : when}</span>
        </span>
      </button>
    </li>
  );
}
