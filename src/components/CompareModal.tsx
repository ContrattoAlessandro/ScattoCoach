import React from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { AnalyzedShot, MetricKey } from '../types/analysis';
import { getScoreColorClasses } from './ScoreRing';

interface CompareModalProps {
  beforeShot: AnalyzedShot;
  afterShot: AnalyzedShot;
  onClose: () => void;
}

const METRIC_KEYS: MetricKey[] = ['composition', 'exposure', 'sharpness', 'color', 'horizon'];

export const CompareModal: React.FC<CompareModalProps> = ({
  beforeShot,
  afterShot,
  onClose,
}) => {
  const delta = Math.round((afterShot.finalScore - beforeShot.finalScore) * 10) / 10;
  const beforeColors = getScoreColorClasses(beforeShot.finalScore);
  const afterColors = getScoreColorClasses(afterShot.finalScore);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-zinc-950 sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-white">Confronto Prima / Dopo</h2>
            <p className="text-xs text-zinc-400">
              Variazione punteggio:{' '}
              <strong
                className={
                  delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-rose-400' : 'text-zinc-200'
                }
              >
                {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} punti
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-white/10 p-2 text-zinc-200 hover:bg-white/20"
            aria-label="Chiudi confronto"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4">
          {/* Side by side images */}
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'PRIMA', shot: beforeShot, colors: beforeColors },
              { label: 'DOPO', shot: afterShot, colors: afterColors },
            ].map(({ label, shot, colors }) => (
              <div key={label} className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
                <div className="relative aspect-[3/4] bg-black">
                  <img
                    src={shot.imageDataUrl}
                    alt={label}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold tracking-wider text-zinc-200">
                    {label}
                  </span>
                  <span
                    className={`absolute right-2 top-2 rounded-full border px-2 py-0.5 text-xs font-extrabold backdrop-blur-md ${colors.bg} ${colors.text} ${colors.border}`}
                  >
                    {shot.finalScore.toFixed(1)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Per-metric delta table */}
          <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-zinc-300">
              Dettaglio miglioramenti
            </h3>
            <div className="space-y-2.5">
              {METRIC_KEYS.map((key) => {
                const b = beforeShot.localAnalysis.metrics[key];
                const a = afterShot.localAnalysis.metrics[key];
                const diff = Math.round((a.score - b.score) * 10) / 10;

                return (
                  <div
                    key={key}
                    className="flex items-center justify-between border-b border-white/5 pb-2 text-xs last:border-0 last:pb-0"
                  >
                    <span className="font-medium text-zinc-200">{b.label}</span>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="text-zinc-400">{b.score.toFixed(1)}</span>
                      <ArrowRight className="h-3 w-3 text-zinc-500" />
                      <span className="font-bold text-white">{a.score.toFixed(1)}</span>
                      <span
                        className={`min-w-11 rounded-full px-1.5 py-0.5 text-center text-[11px] font-bold ${
                          diff > 0
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : diff < 0
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-white/5 text-zinc-400'
                        }`}
                      >
                        {diff > 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
