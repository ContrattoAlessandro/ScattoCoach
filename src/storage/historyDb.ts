import type { SecondOpinion, Shot } from '../types/shot';

const DB_NAME = 'ScattoCoachDB';
const DB_VERSION = 1;
const STORE_NAME = 'shots';
export const MAX_STORED_SHOTS = 60;

/** Scatti salvati dalla prima versione dell'app: immagini in base64 e voto del vecchio motore. */
interface LegacyShot {
  id: string;
  createdAt: number;
  imageDataUrl: string;
  thumbnailDataUrl: string;
  width: number;
  height: number;
  parentShotId?: string;
  aiAnalysis?: {
    modelUsed: string;
    aiScore: number;
    verdict: string;
    summary: string;
    strengths: string[];
    issues: { problem: string; whyItMatters: string; howToFix: string }[];
  };
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/jpeg';
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Gli scatti vecchi restano: cambiano formato e vengono rivalutati alla prima apertura. */
export function normalizeShot(row: Shot | LegacyShot): Shot {
  if (!('imageDataUrl' in row)) return row;
  const { id, createdAt, width, height, parentShotId, aiAnalysis: ai } = row;
  const opinion: SecondOpinion | undefined = ai && {
    model: ai.modelUsed,
    score: ai.aiScore,
    verdict: ai.verdict,
    summary: ai.summary,
    strengths: ai.strengths,
    techniques: ai.issues.map((issue) => ({ title: issue.problem, why: issue.whyItMatters, how: issue.howToFix })),
  };
  return {
    id, createdAt, width, height, parentShotId, opinion,
    photo: dataUrlToBlob(row.imageDataUrl),
    thumbnail: dataUrlToBlob(row.thumbnailDataUrl),
    pose: null, tap: null, review: null,
  };
}

/** Riserva in memoria dove IndexedDB non c'e' (navigazione privata, test). */
let memoryShots: Shot[] = [];
const newestFirst = (a: Shot, b: Shot) => b.createdAt - a.createdAt;
const remember = (shot: Shot) => {
  memoryShots = [shot, ...memoryShots.filter((s) => s.id !== shot.id)].sort(newestFirst).slice(0, MAX_STORED_SHOTS);
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' }).createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Archivio non disponibile'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = work(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('Archivio non disponibile'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Spazio esaurito'));
    });
  } finally {
    db.close();
  }
}

const available = () => typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';

export async function getAllShots(): Promise<Shot[]> {
  if (!available()) return [...memoryShots];
  try {
    const rows = await withStore('readonly', (store) => store.getAll() as IDBRequest<(Shot | LegacyShot)[]>);
    const known = new Set(rows.map((row) => row.id));
    return [...rows.map(normalizeShot), ...memoryShots.filter((s) => !known.has(s.id))].sort(newestFirst);
  } catch {
    return [...memoryShots];
  }
}

/** Restituisce false se lo scatto e' rimasto solo in memoria (spazio esaurito o archivio negato). */
export async function saveShot(shot: Shot): Promise<boolean> {
  if (!available()) {
    remember(shot);
    return false;
  }
  try {
    await withStore('readwrite', (store) => store.put(shot));
    const keys = await withStore('readonly', (store) => store.index('createdAt').getAllKeys());
    // Le chiavi sono in ordine di data: le prime sono le piu' vecchie.
    for (const id of keys.slice(0, Math.max(0, keys.length - MAX_STORED_SHOTS))) await deleteShot(String(id));
    return true;
  } catch {
    remember(shot);
    return false;
  }
}

export async function deleteShot(id: string): Promise<void> {
  memoryShots = memoryShots.filter((s) => s.id !== id);
  if (!available()) return;
  try {
    await withStore('readwrite', (store) => store.delete(id));
  } catch {
    // gia' tolto dalla memoria
  }
}
