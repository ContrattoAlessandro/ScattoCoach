import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Occupa tutto lo schermo invece di salire dal basso. */
  tall?: boolean;
}

export function Sheet({ title, onClose, children, tall = false }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/70 sm:items-center" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={`flex w-full max-w-xl flex-col bg-panel outline-none sm:rounded-xl ${tall ? 'h-[100dvh] sm:h-[92dvh]' : 'max-h-[86dvh] rounded-t-xl'}`}
      >
        <header className={`flex items-start justify-between gap-4 px-5 pb-3 ${tall ? 'safe-pt' : 'pt-4'}`}>
          <h2 className="pt-1.5 text-xl font-semibold leading-snug">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Chiudi" className="-mr-2 rounded-full p-2.5 text-soft hover:text-paper">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="overflow-y-auto px-5 safe-pb">{children}</div>
      </div>
    </div>
  );
}
