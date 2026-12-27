import React, { useState } from 'react';
import {
  ArrowLeft,
  GitCompareArrows,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { PHOTO_MODES, type AnalyzedShot } from '../types/analysis';
import { getScoreColorClasses } from './ScoreRing';

interface HistoryViewProps {
  shots: AnalyzedShot[];
  onClose: () => void;
  onSelectShot: (shot: AnalyzedShot) => void;
  onDeleteShot: (id: string) => void;
  onCompareShots: (beforeShot: AnalyzedShot, afterShot: AnalyzedShot) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  shots,
  onClose,
  onSelectShot,
  onDeleteShot,
  onCompareShots,
}) => {
  const [compareMode, setCompareMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  };

  const handleConfirmCompare = () => {
    if (selectedIds.length !== 2) return;
    const first = shots.find((s) => s.id === selectedIds[0]);
    const second = shots.find((s) => s.id === selectedIds[1]);
    if (!first || !second) return;
    // Order chronologically (older = Prima, newer = Dopo)
    const [before, after] =
      first.createdAt <= second.createdAt ? [first, second] : [second, first];
    onCompareShots(before, after);
  };

  const formatTime = (ts: number) =>
    new Intl.DateTimeFormat('it-IT', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));

  return (
    <div className="flex min-h-[100dvh] flex-col bg-zinc-950 text-zinc-50">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-white/10 bg-zinc-950/90 px-4 py-3 backdrop-blur-lg safe-pt">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15"
        >
          <ArrowLeft className="h-4 w-4" />
          Indietro
        </button>

        <h1 className="text-sm font-bold text-white">Storico scatti ({shots.length})</h1>

        {shots.length >= 2 ? (
          <button
            type="button"
            onClick={() => {
              setCompareMode((prev) => !prev);
              setSelectedIds([]);
            }}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              compareMode
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-white/10 text-zinc-200 hover:bg-white/15'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            {compareMode ? 'Annulla' : 'Confronta'}
          </button>
        ) : (
          <div className="w-16" />
        )}
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-24 pt-4">
        {compareMode ? (
          <div className="mb-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100">
            Seleziona <strong>2 foto</strong> da confrontare fianco a fianco ({selectedIds.length}
            /2 selezionate).
          </div>
        ) : null}

        {shots.length === 0 ? (
          <div className="mt-16 text-center">
            <p className="text-sm font-semibold text-zinc-200">Nessuno scatto salvato</p>
            <p className="mt-1 text-xs text-zinc-400">
              Scatta una foto o caricane una dalla galleria per vedere voto, consigli e progressi.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {shots.map((shot) => {
              const colors = getScoreColorClasses(shot.finalScore);
              const isSelected = selectedIds.includes(shot.id);
              const modeLabel = PHOTO_MODES.find((m) => m.id === shot.mode)?.label ?? 'Auto';

              return (
                <div
                  key={shot.id}
                  onClick={() => (compareMode ? toggleSelect(shot.id) : onSelectShot(shot))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (compareMode) toggleSelect(shot.id);
                      else onSelectShot(shot);
                    }
                  }}
                  className={`group relative overflow-hidden rounded-2xl border bg-zinc-900 transition active:scale-[0.98] ${
                    isSelected
                      ? 'border-emerald-400 ring-2 ring-emerald-400/50'
                      : 'border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="aspect-[3/4] w-full overflow-hidden bg-black">
                    <img
                      src={shot.thumbnailDataUrl}
                      alt="Miniatura scatto"
                      className="h-full w-full object-cover"
                    />
                  </div>

                  {/* Score Badge */}
                  <div
                    className={`absolute left-2 top-2 flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-extrabold backdrop-blur-md ${colors.bg} ${colors.text} ${colors.border}`}
                  >
                    {shot.finalScore.toFixed(1)}
                    {shot.aiAnalysis ? <Sparkles className="h-3 w-3" /> : null}
                  </div>

                  {/* Delete Button (hidden during compare selection) */}
                  {!compareMode ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteShot(shot.id);
                      }}
                      className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-zinc-300 backdrop-blur-md transition hover:bg-rose-500/80 hover:text-white"
                      aria-label="Elimina scatto"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}

                  {/* Footer metadata */}
                  <div className="p-2.5">
                    <div className="truncate text-xs font-semibold text-white">
                      {shot.aiAnalysis?.verdict ?? shot.localAnalysis.verdict}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[10px] text-zinc-400">
                      <span>{modeLabel}</span>
                      <span>{formatTime(shot.createdAt)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {compareMode && selectedIds.length === 2 ? (
        <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-zinc-950/90 px-4 pt-3 backdrop-blur-lg safe-pb">
          <button
            type="button"
            onClick={handleConfirmCompare}
            className="mx-auto flex w-full max-w-md items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3.5 text-sm font-bold text-zinc-950 transition hover:bg-emerald-400"
          >
            <GitCompareArrows className="h-4.5 w-4.5" />
            Confronta Prima / Dopo
          </button>
        </footer>
      ) : null}
    </div>
  );
};
