import type { AnalyzedShot } from '../types/analysis';

const DB_NAME = 'ScattoCoachDB';
const DB_VERSION = 1;
const STORE_NAME = 'shots';
const MAX_STORED_SHOTS = 60;

// In-memory fallback for environments where IndexedDB is unavailable (e.g. strict private mode / tests)
let memoryShots: AnalyzedShot[] = [];

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

export async function getAllShots(): Promise<AnalyzedShot[]> {
  if (!hasIndexedDb()) {
    return [...memoryShots].sort((a, b) => b.createdAt - a.createdAt);
  }
  try {
    const db = await openDb();
    return await new Promise<AnalyzedShot[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as AnalyzedShot[]).sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [...memoryShots].sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function saveShot(shot: AnalyzedShot): Promise<void> {
  if (!hasIndexedDb()) {
    memoryShots = [shot, ...memoryShots.filter((s) => s.id !== shot.id)].slice(0, MAX_STORED_SHOTS);
    return;
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(shot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Keep storage clean by pruning oldest shots beyond limit
    const all = await getAllShots();
    if (all.length > MAX_STORED_SHOTS) {
      const toDelete = all.slice(MAX_STORED_SHOTS);
      await Promise.all(toDelete.map((s) => deleteShot(s.id)));
    }
  } catch {
    memoryShots = [shot, ...memoryShots.filter((s) => s.id !== shot.id)].slice(0, MAX_STORED_SHOTS);
  }
}

export async function deleteShot(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryShots = memoryShots.filter((s) => s.id !== id);
    return;
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryShots = memoryShots.filter((s) => s.id !== id);
  }
}

export async function clearAllShots(): Promise<void> {
  memoryShots = [];
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}
