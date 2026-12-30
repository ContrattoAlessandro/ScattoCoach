import { useEffect, useMemo, useRef, useState } from 'react';
import type { Advice } from '../coach/techniques';

export type Screen = { name: 'camera' } | { name: 'history' } | { name: 'review'; id: string } | { name: 'edit'; id: string };
export type Overlay = { name: 'settings' } | { name: 'advice'; advice: Advice } | { name: 'compare'; before: string; after: string };

interface Entry {
  screen: Screen;
  overlay: Overlay | null;
  depth: number;
}

const HOME: Entry = { screen: { name: 'camera' }, overlay: null, depth: 0 };
const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && 'screen' in value && 'depth' in value;

/** Schermate legate alla cronologia: il gesto "indietro" di Android torna al passo precedente invece di uscire. */
export function useScreens() {
  const [entry, setEntry] = useState<Entry>(HOME);
  const current = useRef(entry);

  useEffect(() => {
    // Ricaricando la pagina si riparte sempre dal mirino.
    window.history.replaceState(HOME, '');
    const onPop = (event: PopStateEvent) => {
      current.current = isEntry(event.state) ? event.state : HOME;
      setEntry(current.current);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const actions = useMemo(() => {
    const go = (next: Entry, write: 'pushState' | 'replaceState') => {
      window.history[write](next, '');
      current.current = next;
      setEntry(next);
    };
    const now = () => current.current;
    const toTop = () => window.scrollTo(0, 0);
    return {
      open(screen: Screen) {
        go({ screen, overlay: null, depth: now().depth + 1 }, 'pushState');
        toTop();
      },
      /** Pannello sopra la schermata attuale. */
      show(overlay: Overlay) {
        go({ screen: now().screen, overlay, depth: now().depth + 1 }, 'pushState');
      },
      replace(screen: Screen) {
        go({ screen, overlay: null, depth: now().depth }, 'replaceState');
        toTop();
      },
      back() {
        if (now().depth > 0) window.history.back();
        else go(HOME, 'replaceState');
      },
      home() {
        if (now().depth > 0) window.history.go(-now().depth);
      },
    };
  }, []);

  return { ...actions, screen: entry.screen, overlay: entry.overlay };
}
