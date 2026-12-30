import { ExternalLink, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { engineClient } from '../ai/client';
import type { Diagnostics } from '../ai/protocol';
import { useEngine } from '../hooks/useEngine';
import { DEFAULT_GEMINI_MODELS, listAvailableGeminiModels } from '../services/geminiAnalyzer';
import type { AppSettings } from '../types/settings';
import { Switch } from './EditView';
import { EngineCard } from './EngineCard';
import { Sheet } from './Sheet';

interface SettingsModalProps {
  settings: AppSettings;
  onUpdate: (next: AppSettings) => void;
  onClose: () => void;
}

type Toggle = { [K in keyof AppSettings]: AppSettings[K] extends boolean ? K : never }[keyof AppSettings];

export function SettingsModal({ settings, onUpdate, onClose }: SettingsModalProps) {
  const row = (key: Toggle, title: string, detail: string) => (
    <Row title={title} detail={detail}>
      <Switch checked={settings[key]} onChange={(value) => onUpdate({ ...settings, [key]: value })} label={title} />
    </Row>
  );
  return (
    <Sheet title="Impostazioni" onClose={onClose} tall>
      <div className="space-y-9">
        <section className="divide-y divide-line">
          {row('liveCoachingEnabled', 'Voto e consigli dal vivo', 'Spento, l’app valuta solo dopo lo scatto e consuma meno batteria.')}
          {row('showGhost', 'Taglio suggerito', 'Quando sei fermo, segna in giallo un’inquadratura più forte dentro la tua.')}
          {row('showGrid', 'Griglia dei terzi', 'Due linee verticali e due orizzontali sul mirino.')}
          {row('showLevel', 'Livella', 'Compare solo quando la scena pende.')}
          {row('hapticFeedback', 'Vibrazione', 'Un colpetto quando l’inquadratura è forte.')}
        </section>
        <Gemini settings={settings} onUpdate={onUpdate} toggle={row('autoRunAiOnCapture', 'Chiedilo a ogni scatto', 'Invia ogni foto a Google appena scattata.')} />
        <EngineSection compatibility={row('compatibility', 'Modalità compatibile', 'Usa solo il processore: più lenta, utile se i voti sembrano casuali o l’app si blocca. Vale dal prossimo avvio e scarica altri 15 MB.')} />
        <section>
          <h3 className="text-lg font-semibold">Installa l’app</h3>
          <p className="mt-1 text-sm text-soft">
            In Chrome apri il menu con i tre puntini e scegli «Aggiungi a schermata Home»: si apre a tutto schermo e funziona senza rete. Su iPhone usa Condividi, poi «Aggiungi alla schermata Home».
          </p>
        </section>
      </div>
    </Sheet>
  );
}

function Row({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-5 py-3.5">
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-sm text-soft">{detail}</p>
      </div>
      {children}
    </div>
  );
}

function Gemini({ settings, onUpdate, toggle }: { settings: AppSettings; onUpdate: (next: AppSettings) => void; toggle: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState(DEFAULT_GEMINI_MODELS);
  const options = models.includes(settings.geminiModel) ? models : [settings.geminiModel, ...models];

  const check = async () => {
    setChecking(true);
    setAnswer(null);
    try {
      const found = await listAvailableGeminiModels(settings.geminiApiKey);
      if (found.length) {
        setModels(found);
        if (!found.includes(settings.geminiModel)) onUpdate({ ...settings, geminiModel: found[0] });
      }
      setAnswer(found.length ? { ok: true, text: 'La chiave funziona.' } : { ok: false, text: 'La chiave funziona, ma non vede modelli adatti.' });
    } catch (error) {
      setAnswer({ ok: false, text: error instanceof Error ? error.message : 'Verifica non riuscita.' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <section>
      <h3 className="text-lg font-semibold">Secondo parere di Gemini</h3>
      <p className="mt-1 text-sm text-soft">
        Facoltativo. La chiave resta su questo telefono; la foto viene inviata a Google solo quando chiedi il parere. Con le chiavi gratuite Google può usare le foto per migliorare i suoi prodotti.
      </p>
      <label htmlFor="gemini-key" className="mt-4 flex items-baseline justify-between text-sm font-medium">
        Chiave API
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="flex items-center gap-1 font-normal text-soft underline">
          Creane una <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </label>
      <div className="mt-1.5 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            id="gemini-key" type={visible ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={settings.geminiApiKey}
            onChange={(event) => onUpdate({ ...settings, geminiApiKey: event.target.value })}
            className="h-12 w-full rounded-lg border border-line bg-raised px-3.5 pr-12"
          />
          <button type="button" onClick={() => setVisible((now) => !now)} aria-label={visible ? 'Nascondi la chiave' : 'Mostra la chiave'} className="absolute right-0 top-0 p-3.5 text-soft">
            {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
        <button type="button" onClick={() => void check()} disabled={checking || !settings.geminiApiKey.trim()} className="flex h-12 items-center rounded-lg border border-line px-4 font-semibold disabled:opacity-40">
          {checking ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Verifica'}
        </button>
      </div>
      {answer ? <p className={`mt-2 text-sm ${answer.ok ? 'text-good' : 'text-flaw'}`} role="status">{answer.text}</p> : null}
      <label htmlFor="gemini-model" className="mt-4 block text-sm font-medium">Modello</label>
      <select id="gemini-model" value={settings.geminiModel} onChange={(event) => onUpdate({ ...settings, geminiModel: event.target.value })} className="mt-1.5 h-12 w-full rounded-lg border border-line bg-raised px-3">
        {options.map((model) => <option key={model}>{model}</option>)}
      </select>
      <div className="mt-2">{toggle}</div>
    </section>
  );
}

const MODEL_NAMES = { judge: 'Giudice', scene: 'Scena', faces: 'Volti', depth: 'Distanze' } as const;

/** Tempi reali su questo telefono: servono a capire se il mirino tiene il passo. */
function EngineSection({ compatibility }: { compatibility: ReactNode }) {
  const engine = useEngine();
  const [data, setData] = useState<Diagnostics | null>(null);
  useEffect(() => {
    if (engine.phase !== 'ready') return;
    const read = () => void engineClient.call('diagnostics').then(setData, () => undefined);
    read();
    const timer = setInterval(read, 1500);
    return () => clearInterval(timer);
  }, [engine.phase]);

  return (
    <section>
      <h3 className="text-lg font-semibold">Motore</h3>
      {engine.phase === 'ready' && data ? (
        <dl className="mt-2 space-y-1 text-sm">
          <Fact label="Calcolo">
            {data.device.backend === 'webgpu' ? `GPU ${data.device.name}, ${data.device.half ? '16' : '32'} bit` : 'Processore'}
          </Fact>
          {engine.fallback ? <Fact label="Nota">La GPU ha sbagliato una prova di calcolo: uso {engine.fallback === 'cpu' ? 'il processore' : 'la precisione piena'}.</Fact> : null}
          {(Object.keys(MODEL_NAMES) as (keyof typeof MODEL_NAMES)[]).map((key) => {
            const timing = data.timings[key];
            return <Fact key={key} label={MODEL_NAMES[key]}>{timing ? `${Math.round(timing.average)} ms in media, ${timing.runs} volte` : 'non ancora usato'}</Fact>;
          })}
          <Fact label="Dal vivo">lato {data.liveSide} px, {data.cycle} letture</Fact>
        </dl>
      ) : (
        <div className="mt-3"><EngineCard /></div>
      )}
      <div className="mt-1">{compatibility}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] gap-3">
      <dt className="text-soft">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
