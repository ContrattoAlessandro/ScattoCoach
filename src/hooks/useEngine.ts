import { useSyncExternalStore } from 'react';
import { engineClient } from '../ai/client';

/** Stato del motore (scaricamento, avvio, pronto) sempre aggiornato. */
export const useEngine = () => useSyncExternalStore(engineClient.subscribe, engineClient.status);
