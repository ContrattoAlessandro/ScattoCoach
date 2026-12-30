import { Download } from 'lucide-react';
import { engineClient } from '../ai/client';
import { useEngine } from '../hooks/useEngine';
import { megabytes } from './format';

/** Rete a consumo: il primo scaricamento pesa come un film breve, meglio dirlo prima. */
function meteredConnection(): boolean {
  const connection = (navigator as { connection?: { type?: string; saveData?: boolean } }).connection;
  return connection?.type === 'cellular' || connection?.saveData === true;
}

export function startEngine(): void {
  // Chiede al telefono di non cancellare i modelli quando manca spazio.
  void navigator.storage?.persist?.().catch(() => undefined);
  void engineClient.call('load').catch(() => undefined);
}

/** Tutto cio' che succede prima che il giudice sia pronto. Non mostra nulla quando lo e'. */
export function EngineCard({ onStart }: { onStart?: () => void }) {
  const { phase, missing, progress, error, loaded } = useEngine();
  if (phase === 'ready') return null;
  const start = () => {
    onStart?.();
    startEngine();
  };

  if (phase === 'consent') {
    return (
      <section className="flex items-center gap-4">
        <p className="min-w-0 flex-1 text-sm leading-snug text-soft">
          <strong className="block text-base font-semibold text-paper">Per dare i voti serve un download</strong>
          Una volta sola: poi voto e consigli nascono sul telefono, anche senza rete.
          {meteredConnection() ? ' Sei su rete mobile: se puoi, aspetta il Wi-Fi.' : ''}
        </p>
        <button type="button" onClick={start} className="flex shrink-0 items-center gap-2 rounded-lg bg-paper px-4 py-3 font-semibold text-ink active:scale-[0.98]">
          <Download className="h-4.5 w-4.5" />
          <span className="text-left leading-tight">
            Scarica
            <span className="block text-sm font-normal">{megabytes(missing)}</span>
          </span>
        </button>
      </section>
    );
  }

  if (phase === 'failed') {
    return (
      <section className="flex items-center gap-4">
        <p className="min-w-0 flex-1 text-sm leading-snug text-soft">
          <strong className="block text-base font-semibold text-paper">Il voto non è ancora disponibile</strong>
          {error ?? 'Riprova fra un momento.'}
        </p>
        <button type="button" onClick={start} className="shrink-0 rounded-lg bg-paper px-4 py-3 font-semibold text-ink active:scale-[0.98]">
          Riprova
        </button>
      </section>
    );
  }

  // Scaricamento finito: restano da aprire quattro modelli.
  const downloading = missing > 0 && progress < 1;
  const share = phase === 'checking' ? 0 : downloading ? progress : loaded.length / 4;
  return (
    <section aria-live="polite">
      <p className="text-sm text-soft">
        <strong className="block text-base font-semibold text-paper">
          {phase === 'checking' ? 'Controllo cosa serve' : downloading ? `Download in corso, ${Math.round(progress * 100)}%` : 'Preparo il voto'}
        </strong>
        {downloading ? 'Puoi già scattare: la valutazione arriva appena finisce.' : 'Ci vuole qualche secondo.'}
      </p>
      <div className="mt-2.5 h-1 bg-line">
        <div className="h-full origin-left bg-paper transition-transform duration-300" style={{ transform: `scaleX(${Math.max(0.02, share)})` }} />
      </div>
    </section>
  );
}
