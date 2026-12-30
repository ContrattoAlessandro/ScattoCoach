/**
 * Scarica modelli e motore una volta sola e li conserva in Cache Storage: dal secondo avvio
 * l'app funziona senza rete. Ogni file ha la propria versione nell'indirizzo.
 */
const CACHE_NAME = 'scattocoach-ai';

export interface StoredFile {
  url: string;
  bytes: number;
}

/** Rete assente o file incompleto: cambiare configurazione della GPU non servirebbe. */
export class DownloadError extends Error {}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // contesto non sicuro o navigazione privata: si lavora senza cache
  }
}

export async function missingBytes(files: readonly StoredFile[]): Promise<number> {
  const cache = await openCache();
  if (!cache) return files.reduce((sum, file) => sum + file.bytes, 0);
  const known = await Promise.all(files.map((file) => cache.match(file.url)));
  return files.reduce((sum, file, i) => sum + (known[i] ? 0 : file.bytes), 0);
}

export async function fetchStored(
  file: StoredFile,
  onProgress?: (loadedBytes: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const cache = await openCache();
  const known = await cache?.match(file.url);
  if (known) {
    const buffer = await known.arrayBuffer();
    if (buffer.byteLength === file.bytes) {
      onProgress?.(file.bytes);
      return new Uint8Array(buffer);
    }
    await cache?.delete(file.url);
  }

  const response = await fetch(file.url).catch(() => {
    throw new DownloadError('Connessione assente: il download riparte quando torni in rete.');
  });
  if (!response.ok || !response.body) throw new DownloadError(`Download non riuscito (errore ${response.status}).`);
  const result = new Uint8Array(file.bytes);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new DownloadError('Connessione interrotta durante il download.');
    });
    if (done) break;
    if (at + value.length > result.length) throw new DownloadError('Il server ha mandato un file diverso dal previsto.');
    result.set(value, at);
    at += value.length;
    onProgress?.(at);
  }
  if (at !== file.bytes) throw new DownloadError('Download incompleto: riprova.');
  try {
    await cache?.put(file.url, new Response(result, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch {
    // Spazio esaurito: la sessione prosegue, si riscarichera' al prossimo avvio.
  }
  return result;
}

/** Elimina le versioni vecchie, tenendo solo gli indirizzi indicati. */
export async function pruneStored(keep: readonly string[]): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  const wanted = new Set(keep.map((url) => new URL(url, self.location.href).href));
  for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request);
}

export async function clearStored(): Promise<void> {
  try {
    await caches.delete(CACHE_NAME);
  } catch {
    // niente da cancellare
  }
}
