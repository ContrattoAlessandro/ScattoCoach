import React, { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_GEMINI_MODELS,
  listAvailableGeminiModels,
} from '../services/geminiAnalyzer';
import type { AppSettings } from '../types/analysis';

interface SettingsModalProps {
  settings: AppSettings;
  onUpdate: (next: AppSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdate,
  onClose,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>(() => {
    const base = [...DEFAULT_GEMINI_MODELS];
    if (settings.geminiModel && !base.includes(settings.geminiModel)) {
      base.unshift(settings.geminiModel);
    }
    return base;
  });
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleVerifyKey = async () => {
    setTestingKey(true);
    setTestResult(null);
    try {
      const available = await listAvailableGeminiModels(settings.geminiApiKey);
      setModels(available);
      if (available.length > 0 && !available.includes(settings.geminiModel)) {
        onUpdate({ ...settings, geminiModel: available[0] });
      }
      setTestResult({
        ok: true,
        message: `Connessione riuscita! Trovati ${available.length} modelli Gemini compatibili.`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Verifica fallita.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const ToggleRow: React.FC<{
    label: string;
    description: string;
    checked: boolean;
    onChange: (value: boolean) => void;
  }> = ({ label, description, checked, onChange }) => (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
      <div>
        <div className="text-xs font-semibold text-white">{label}</div>
        <div className="text-[11px] text-zinc-400">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? 'bg-emerald-500' : 'bg-zinc-700'
        }`}
      >
        <span
          className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-0.5'
          }`}
        />
      </button>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-zinc-950 sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h2 className="text-base font-bold text-white">Impostazioni</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-white/10 p-2 text-zinc-200 hover:bg-white/20"
            aria-label="Chiudi impostazioni"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 space-y-6">
          {/* Gemini AI Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                  Gemini Vision AI (Opzionale)
                </h3>
              </div>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:underline"
              >
                Ottieni chiave
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <p className="text-[11px] leading-relaxed text-zinc-400">
              L’analisi tecnica in tempo reale funziona sempre offline. Aggiungendo una chiave
              Gemini API sblocchi la critica estetica avanzata (soggetto, sfondo, storytelling). La
              chiave resta salvata solo nel tuo dispositivo.
            </p>

            {/* API Key Input */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-zinc-300" htmlFor="gemini-key">
                Gemini API Key
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    id="gemini-key"
                    type={showKey ? 'text' : 'password'}
                    value={settings.geminiApiKey}
                    onChange={(e) => onUpdate({ ...settings, geminiApiKey: e.target.value })}
                    placeholder="AIzaSy..."
                    autoComplete="off"
                    className="w-full rounded-xl border border-white/15 bg-zinc-900 px-3.5 py-2.5 pr-10 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                    aria-label={showKey ? 'Nascondi chiave' : 'Mostra chiave'}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleVerifyKey()}
                  disabled={testingKey || !settings.geminiApiKey.trim()}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-40"
                >
                  {testingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Verifica'}
                </button>
              </div>
              {testResult ? (
                <div
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] ${
                    testResult.ok
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {testResult.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : null}
                  <span>{testResult.message}</span>
                </div>
              ) : null}
            </div>

            {/* Model Selector */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-zinc-300" htmlFor="gemini-model">
                Modello Vision
              </label>
              <select
                id="gemini-model"
                value={settings.geminiModel}
                onChange={(e) => onUpdate({ ...settings, geminiModel: e.target.value })}
                className="w-full rounded-xl border border-white/15 bg-zinc-900 px-3 py-2.5 text-xs text-white focus:border-emerald-400 focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <ToggleRow
              label="Analisi AI automatica allo scatto"
              description="Avvia Gemini automaticamente dopo ogni foto (se disattivo, usi il pulsante manuale)."
              checked={settings.autoRunAiOnCapture}
              onChange={(v) => onUpdate({ ...settings, autoRunAiOnCapture: v })}
            />
          </section>

          {/* Viewfinder & Coach Preferences */}
          <section className="divide-y divide-white/5 border-t border-white/10 pt-4">
            <h3 className="pb-2 text-xs font-bold uppercase tracking-wider text-zinc-200">
              Mirino & Coach Live
            </h3>
            <ToggleRow
              label="Coach live in tempo reale"
              description="Mostra voto e suggerimenti continui mentre inquadri."
              checked={settings.liveCoachingEnabled}
              onChange={(v) => onUpdate({ ...settings, liveCoachingEnabled: v })}
            />
            <ToggleRow
              label="Griglia Regola dei Terzi"
              description="Visualizza linee 3×3, punti di forza e marcatore soggetto."
              checked={settings.showGrid}
              onChange={(v) => onUpdate({ ...settings, showGrid: v })}
            />
            <ToggleRow
              label="Livella orizzonte"
              description="Usa giroscopio del telefono (o linee visive) per tenere dritta la foto."
              checked={settings.showLevel}
              onChange={(v) => onUpdate({ ...settings, showLevel: v })}
            />
            <ToggleRow
              label="Feedback aptico (vibrazione)"
              description="Leggera vibrazione quando l’inquadratura raggiunge il punto ottimale."
              checked={settings.hapticFeedback}
              onChange={(v) => onUpdate({ ...settings, hapticFeedback: v })}
            />
          </section>

          {/* PWA Install Tip */}
          <section className="rounded-2xl border border-white/10 bg-zinc-900/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Smartphone className="h-4 w-4 text-emerald-400" />
              Installa come App sul telefono
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
              <strong className="text-zinc-200">iPhone (Safari):</strong> tocca Condividi →{' '}
              <em>Aggiungi alla schermata Home</em>.
              <br />
              <strong className="text-zinc-200">Android (Chrome):</strong> apri il menu ⋮ →{' '}
              <em>Installa app</em> o <em>Aggiungi a schermata Home</em>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};
