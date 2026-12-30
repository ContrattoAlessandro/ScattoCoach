import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Camera,
  CheckCircle2,
  Download,
  GitCompareArrows,
  Grid3x3,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Settings,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  PHOTO_MODES,
  type AnalyzedShot,
  type MetricKey,
  type TipPriority,
} from '../types/analysis';
import { shareOrDownloadPhoto } from '../utils/canvasHelpers';
import { getScoreColorClasses, ScoreRing } from './ScoreRing';

interface AnalysisViewProps {
  shot: AnalyzedShot;
  parentShot: AnalyzedShot | null;
  hasGeminiKey: boolean;
  aiLoading: boolean;
  aiError: string | null;
  onBackToCamera: () => void;
  onRetakeWithTips: (shot: AnalyzedShot) => void;
  onRunAiAnalysis: (shot: AnalyzedShot) => void;
  onOpenSettings: () => void;
  onCompareWithParent: (beforeShot: AnalyzedShot, afterShot: AnalyzedShot) => void;
}

type OverlayMode = 'clean' | 'composition' | 'histogram';

const METRIC_KEYS: MetricKey[] = ['composition', 'exposure', 'sharpness', 'color', 'horizon'];

const PRIORITY_BADGE: Record<TipPriority, { label: string; className: string }> = {
  high: {
    label: 'Priorità alta',
    className: 'bg-rose-500/20 text-rose-300 border-rose-500/35',
  },
  medium: {
    label: 'Da migliorare',
    className: 'bg-amber-500/20 text-amber-300 border-amber-500/35',
  },
  low: {
    label: 'Rifinitura',
    className: 'bg-sky-500/20 text-sky-300 border-sky-500/35',
  },
};

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  shot,
  parentShot,
  hasGeminiKey,
  aiLoading,
  aiError,
  onBackToCamera,
  onRetakeWithTips,
  onRunAiAnalysis,
  onOpenSettings,
  onCompareWithParent,
}) => {
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('clean');
  const [saving, setSaving] = useState(false);

  const { localAnalysis, aiAnalysis } = shot;
  const displayScore = shot.finalScore;
  const displayVerdict = aiAnalysis ? aiAnalysis.verdict : localAnalysis.verdict;
  const modeInfo = PHOTO_MODES.find((m) => m.id === shot.mode);
  const scoreColors = getScoreColorClasses(displayScore);

  const scoreDelta = parentShot ? Math.round((displayScore - parentShot.finalScore) * 10) / 10 : null;

  // Combine actionable issues: show AI issues first when available, supplemented by any high-priority local tips
  const displayedIssues = aiAnalysis
    ? aiAnalysis.issues.map((issue, idx) => ({
        id: `ai-${idx}`,
        source: 'AI' as const,
        problem: issue.problem,
        whyItMatters: issue.whyItMatters,
        howToFix: issue.howToFix,
        priority: issue.priority,
      }))
    : localAnalysis.tips.map((tip) => ({
        id: tip.id,
        source: 'Locale' as const,
        problem: tip.problem,
        whyItMatters: tip.whyItMatters,
        howToFix: tip.howToFix,
        priority: tip.priority,
      }));

  const displayedStrengths = aiAnalysis
    ? aiAnalysis.strengths
    : localAnalysis.strengths.length > 0
      ? localAnalysis.strengths
      : ['Foto acquisita correttamente: segui i consigli qui sotto per far salire subito il voto.'];

  const handleSave = async () => {
    setSaving(true);
    try {
      await shareOrDownloadPhoto(shot.imageDataUrl, displayScore);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-zinc-950 text-zinc-50">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/10 bg-zinc-950/85 px-4 py-3 backdrop-blur-lg safe-pt">
        <button
          type="button"
          onClick={onBackToCamera}
          className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15 active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
          Mirino
        </button>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-300">
            {modeInfo?.label ?? 'Auto'}
          </span>
          {aiAnalysis ? (
            <span className="flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
              <Sparkles className="h-3 w-3" />
              Ibrido AI
            </span>
          ) : (
            <span className="rounded-full bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-300">
              Analisi Locale
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="rounded-full p-2 text-zinc-300 transition hover:bg-white/10 hover:text-white"
          aria-label="Impostazioni"
        >
          <Settings className="h-4.5 w-4.5" />
        </button>
      </header>

      {/* Main Scrollable Content */}
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 pb-28 pt-4">
        {/* Retake Delta Banner */}
        {parentShot && scoreDelta !== null ? (
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 ${
              scoreDelta > 0
                ? 'border-emerald-500/35 bg-emerald-500/10'
                : 'border-amber-500/35 bg-amber-500/10'
            }`}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                {scoreDelta > 0
                  ? `Ottimo miglioramento! +${scoreDelta.toFixed(1)} punti`
                  : scoreDelta === 0
                    ? 'Punteggio invariato rispetto allo scatto precedente'
                    : `Scatto precedente leggermente migliore (${scoreDelta.toFixed(1)})`}
              </div>
              <div className="text-[11px] text-zinc-300">
                Prima: {parentShot.finalScore.toFixed(1)}/10 → Adesso: {displayScore.toFixed(1)}/10
              </div>
            </div>
            <button
              type="button"
              onClick={() => onCompareWithParent(parentShot, shot)}
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              Confronta
            </button>
          </div>
        ) : null}

        {/* Hero Photo Preview + Diagnostic Overlays */}
        <section className="overflow-hidden rounded-3xl border border-white/10 bg-zinc-900/70">
          <div className="relative flex max-h-[54vh] w-full items-center justify-center overflow-hidden bg-black">
            <img
              src={shot.imageDataUrl}
              alt="Foto analizzata"
              className="max-h-[54vh] w-full object-contain"
            />

            {/* Composition Overlay */}
            {overlayMode === 'composition' ? (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/40" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/40" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/40" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/40" />
                {[
                  { left: '33.333%', top: '33.333%' },
                  { left: '66.666%', top: '33.333%' },
                  { left: '33.333%', top: '66.666%' },
                  { left: '66.666%', top: '66.666%' },
                ].map((pos, idx) => (
                  <span
                    key={idx}
                    style={pos}
                    className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80 ring-2 ring-black/50"
                  />
                ))}
                {/* Detected Subject Bounding Box */}
                {localAnalysis.subjectBox ? (
                  <div
                    style={{
                      left: `${localAnalysis.subjectBox.minX * 100}%`,
                      top: `${localAnalysis.subjectBox.minY * 100}%`,
                      width: `${Math.max(4, (localAnalysis.subjectBox.maxX - localAnalysis.subjectBox.minX) * 100)}%`,
                      height: `${Math.max(4, (localAnalysis.subjectBox.maxY - localAnalysis.subjectBox.minY) * 100)}%`,
                    }}
                    className="absolute rounded-xl border border-dashed border-emerald-400/70 bg-emerald-400/5"
                  />
                ) : null}
                {/* Detected Focal Point */}
                <div
                  style={{
                    left: `${localAnalysis.focalPoint.x * 100}%`,
                    top: `${localAnalysis.focalPoint.y * 100}%`,
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-emerald-400 bg-emerald-400/20 shadow-[0_0_16px_rgba(52,211,153,0.7)]">
                    <span className="h-2 w-2 rounded-full bg-emerald-300" />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Histogram Overlay */}
            {overlayMode === 'histogram' ? (
              <div className="absolute inset-x-3 bottom-3 rounded-2xl border border-white/15 bg-zinc-950/85 p-3 backdrop-blur-md">
                <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  <span>Ombre</span>
                  <span>Istogramma Luminanza</span>
                  <span>Luci</span>
                </div>
                <div className="flex h-16 items-end gap-[2px]">
                  {localAnalysis.histogram.map((val, idx) => (
                    <div
                      key={idx}
                      style={{ height: `${Math.max(4, Math.round(val * 100))}%` }}
                      className={`flex-1 rounded-t-sm ${
                        idx < 5
                          ? 'bg-sky-400/80'
                          : idx > 26
                            ? 'bg-amber-300/90'
                            : 'bg-zinc-200/85'
                      }`}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Overlay Switcher Tabs */}
          <div className="flex items-center justify-between border-t border-white/10 px-3 py-2">
            <span className="text-[11px] text-zinc-400">
              {shot.width}×{shot.height}px ·{' '}
              {localAnalysis.horizonVerified === false
                ? 'Orizzonte N.D.'
                : `Orizzonte ${
                    Math.abs(localAnalysis.tiltDegrees) < 1.5
                      ? 'dritto'
                      : `${localAnalysis.tiltDegrees > 0 ? '+' : ''}${Math.round(localAnalysis.tiltDegrees)}°`
                  }`}
            </span>
            <div className="flex items-center gap-1 rounded-xl bg-zinc-950/70 p-1">
              {(
                [
                  { id: 'clean', label: 'Foto', icon: ImageIcon },
                  { id: 'composition', label: 'Terzi', icon: Grid3x3 },
                  { id: 'histogram', label: 'Luce', icon: BarChart3 },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const activeTab = overlayMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOverlayMode(tab.id)}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      activeTab
                        ? 'bg-white text-zinc-950'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Overall Score & AI CTA Card */}
        <section className="rounded-3xl border border-white/10 bg-zinc-900/75 p-5">
          <div className="flex items-center gap-5">
            <ScoreRing score={displayScore} size="lg" />
            <div className="min-w-0 flex-1">
              <div
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${scoreColors.bg} ${scoreColors.text} ${scoreColors.border}`}
              >
                {displayScore >= 7.5
                  ? 'Scatto approvato'
                  : displayScore >= 5.2
                    ? 'Migliorabile'
                    : 'Consigliato rifarla'}
              </div>
              <h1 className="mt-1.5 text-lg font-bold leading-snug text-white">
                {displayVerdict}
              </h1>
              {aiAnalysis ? (
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">{aiAnalysis.summary}</p>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Valutazione calcolata in locale su esposizione, nitidezza, composizione, colori e
                  orizzonte.
                </p>
              )}
            </div>
          </div>

          {aiAnalysis ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3 text-[11px] text-zinc-300">
              <span className="rounded-lg bg-white/5 px-2.5 py-1">
                Soggetto: <strong className="text-white">{aiAnalysis.subjectDetected}</strong>
              </span>
              <span className="rounded-lg bg-white/5 px-2.5 py-1">
                Tecnico locale: <strong className="text-white">{localAnalysis.overallScore.toFixed(1)}</strong>
              </span>
              <span className="rounded-lg bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                Estetico AI: <strong>{aiAnalysis.aiScore.toFixed(1)}</strong>
              </span>
            </div>
          ) : null}

          {/* Gemini Vision Trigger / Loading / Error */}
          {!aiAnalysis ? (
            <div className="mt-4 border-t border-white/10 pt-4">
              {aiLoading ? (
                <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-200">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Gemini Vision sta valutando soggetto, sfondo ed estetica…
                </div>
              ) : (
                <>
                  {aiError ? (
                    <div className="mb-3 flex items-start gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                      <span>{aiError}</span>
                    </div>
                  ) : null}

                  {hasGeminiKey ? (
                    <button
                      type="button"
                      onClick={() => onRunAiAnalysis(shot)}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-lg transition hover:brightness-110 active:scale-[0.99]"
                    >
                      <Sparkles className="h-4 w-4" />
                      Chiedi critica estetica a Gemini AI
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="flex w-full items-center justify-between rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-left transition hover:bg-emerald-500/15"
                    >
                      <div className="flex items-center gap-2.5">
                        <Sparkles className="h-4.5 w-4.5 text-emerald-400" />
                        <div>
                          <div className="text-xs font-bold text-emerald-200">
                            Attiva la critica estetica AI (Gemini Vision)
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            Inserisci una chiave gratuita Google AI Studio nelle Impostazioni
                          </div>
                        </div>
                      </div>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-emerald-300" />
                    </button>
                  )}
                </>
              )}
            </div>
          ) : null}
        </section>

        {/* WHY IT'S NOT GREAT & HOW TO IMPROVE */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 px-1">
            <Wrench className="h-4.5 w-4.5 text-amber-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-200">
              {displayedIssues.length > 0
                ? 'Cosa migliorare & Come rifarla meglio'
                : 'Nessun difetto critico rilevato'}
            </h2>
          </div>

          {displayedIssues.length === 0 ? (
            <div className="rounded-3xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-xs leading-relaxed text-emerald-100">
              Tutti i parametri tecnici risultano su ottimi livelli! Se vuoi un parere artistico su
              posa, sfondo e storytelling, prova l’analisi estetica con Gemini AI.
            </div>
          ) : (
            <div className="space-y-3">
              {displayedIssues.map((item) => {
                const badge = PRIORITY_BADGE[item.priority];
                return (
                  <article
                    key={item.id}
                    className="rounded-3xl border border-white/10 bg-zinc-900/75 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold leading-snug text-white">{item.problem}</h3>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    {item.whyItMatters ? (
                      <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                        <strong className="text-zinc-200">Perché conta:</strong> {item.whyItMatters}
                      </p>
                    ) : null}

                    <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-3">
                      <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                      <div className="text-xs leading-relaxed text-emerald-50">
                        <strong className="text-emerald-300">Cosa fare adesso: </strong>
                        {item.howToFix}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* STRENGTHS */}
        <section className="rounded-3xl border border-white/10 bg-zinc-900/75 p-4">
          <div className="mb-2.5 flex items-center gap-2">
            <CheckCircle2 className="h-4.5 w-4.5 text-emerald-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-200">
              Cosa funziona bene
            </h2>
          </div>
          <ul className="space-y-2">
            {displayedStrengths.map((str, i) => (
              <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-zinc-200">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span>{str}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* CATEGORY SCORECARD */}
        <section className="rounded-3xl border border-white/10 bg-zinc-900/75 p-4">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-zinc-200">
            Pagella Tecnica
          </h2>

          {localAnalysis.diagnostics ? (
            <div className="mb-4 flex flex-wrap gap-1.5 text-[11px]">
              <span
                className={`rounded-lg border px-2 py-0.5 font-medium ${
                  localAnalysis.diagnostics.clutterLevel === 'high'
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
                    : localAnalysis.diagnostics.clutterLevel === 'medium'
                      ? 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                Sfondo:{' '}
                {localAnalysis.diagnostics.clutterLevel === 'high'
                  ? 'Caotico'
                  : localAnalysis.diagnostics.clutterLevel === 'medium'
                    ? 'Affollato'
                    : 'Pulito'}
              </span>
              <span
                className={`rounded-lg border px-2 py-0.5 font-medium ${
                  localAnalysis.diagnostics.subjectDetected
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                }`}
              >
                Soggetto: {localAnalysis.diagnostics.subjectDetected ? 'Isolato' : 'Poco chiaro'}
              </span>
              <span
                className={`rounded-lg border px-2 py-0.5 font-medium ${
                  localAnalysis.diagnostics.noiseLevel === 'high'
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
                    : localAnalysis.diagnostics.noiseLevel === 'medium'
                      ? 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-white/5 text-zinc-300'
                }`}
              >
                Rumore:{' '}
                {localAnalysis.diagnostics.noiseLevel === 'high'
                  ? 'Alto'
                  : localAnalysis.diagnostics.noiseLevel === 'medium'
                    ? 'Medio'
                    : 'Basso'}
              </span>
              <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 font-medium text-zinc-300">
                Luce: {localAnalysis.diagnostics.lightingQuality}
              </span>
              {localAnalysis.diagnostics.perspectiveSkewDegrees >= 3.8 ? (
                <span className="rounded-lg border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-medium text-amber-200">
                  Prospettiva: ~{Math.round(localAnalysis.diagnostics.perspectiveSkewDegrees)}°
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-3.5">
            {METRIC_KEYS.map((key) => {
              const m = localAnalysis.metrics[key];
              const isUnverifiedHorizon =
                key === 'horizon' && localAnalysis.horizonVerified === false;
              const barColor = isUnverifiedHorizon
                ? 'bg-zinc-500'
                : m.status === 'good'
                  ? 'bg-emerald-400'
                  : m.status === 'warn'
                    ? 'bg-amber-400'
                    : 'bg-rose-400';

              return (
                <div key={key}>
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-semibold text-white">{m.label}</span>
                    <span className="text-xs font-bold tabular-nums text-zinc-100">
                      {isUnverifiedHorizon ? 'N.D.' : `${m.score.toFixed(1)} / 10`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${isUnverifiedHorizon ? 50 : m.score * 10}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-400">{m.summary}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* AI AESTHETIC SCORECARD (when Gemini ran) */}
        {aiAnalysis ? (
          <section className="rounded-3xl border border-emerald-500/20 bg-zinc-900/75 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                  Pagella Estetica AI
                </h2>
              </div>
              <span className="text-[10px] text-zinc-400">{aiAnalysis.modelUsed}</span>
            </div>

            <div className="space-y-3">
              {(
                [
                  ['Composizione', aiAnalysis.categories.composition],
                  ['Illuminazione', aiAnalysis.categories.lighting],
                  ['Nitidezza', aiAnalysis.categories.sharpness],
                  ['Estetica & Armonia', aiAnalysis.categories.aesthetics],
                  ['Storytelling & Impatto', aiAnalysis.categories.storytelling],
                ] as const
              ).map(([title, cat]) => {
                const barColor =
                  cat.score >= 7.5
                    ? 'bg-emerald-400'
                    : cat.score >= 5.2
                      ? 'bg-amber-400'
                      : 'bg-rose-400';
                return (
                  <div key={title}>
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-semibold text-white">{title}</span>
                      <span className="text-xs font-bold tabular-nums text-zinc-100">
                        {cat.score.toFixed(1)} / 10
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${cat.score * 10}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">{cat.note}</p>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </main>

      {/* Sticky Bottom Action Bar */}
      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-zinc-950/90 px-4 pt-3 backdrop-blur-lg safe-pb">
        <div className="mx-auto flex max-w-2xl items-center gap-3">
          <button
            type="button"
            onClick={() => onRetakeWithTips(shot)}
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3.5 text-sm font-bold text-zinc-950 transition hover:bg-emerald-400 active:scale-[0.98]"
          >
            <Camera className="h-4.5 w-4.5" />
            Rifai applicando i consigli
          </button>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="flex items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98] disabled:opacity-50"
          >
            <Download className="h-4.5 w-4.5" />
            Salva
          </button>
        </div>
      </footer>
    </div>
  );
};
