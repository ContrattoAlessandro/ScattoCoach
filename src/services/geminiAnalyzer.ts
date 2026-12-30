import type { Review } from '../ai/protocol';
import { aimInWords, sceneInWords } from '../components/format';
import type { SecondOpinion } from '../types/shot';

/** Modelli che leggono immagini e hanno un livello gratuito (documentazione Gemini, 30 dicembre 2026). */
export const DEFAULT_GEMINI_MODELS = ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
/** Ritirati o reindirizzati da Google: chi li aveva scelti passa al modello predefinito. */
export const RETIRED_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview'];

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT = 60_000;

const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Gemini riceve cio' che l'app ha letto della scena e i consigli gia' dati, mai il voto locale:
 * cosi' il suo resta davvero un secondo parere.
 */
export function buildPrompt(review: Review): string {
  const { facts, kind, light, advice, flaws } = review;
  const seen = [
    `scena: ${sceneInWords(kind, light).toLowerCase()}`,
    `distanze: ${percent(facts.near)} vicino, ${percent(facts.middle)} a metà, ${percent(facts.far)} lontano`,
    facts.separation === null ? 'nessun soggetto netto' : `stacco del soggetto dallo sfondo: ${facts.separation > 0.55 ? 'buono' : facts.separation > 0.32 ? 'medio' : 'scarso'}`,
    facts.lightFrom ? `luce ${facts.lightFrom}` : '',
    facts.pitch === null ? '' : `obiettivo ${aimInWords(facts.pitch, facts.pitchMeasured)}`,
    ...flaws.map((flaw) => flaw.label.toLowerCase()),
  ].filter(Boolean);
  return [
    'Sei un photo editor che insegna fotografia. Chi legge sa già tenere dritto il telefono e vuole foto con più profondità, tridimensionalità e luce migliore.',
    'Guarda la foto e giudicala in autonomia. Misure fatte dal telefono, che possono sbagliare:',
    ...seen.map((line) => `- ${line}`),
    advice.length ? `L’app ha già suggerito: ${advice.map((a) => a.title).join('; ')}. Non ripetere questi consigli.` : '',
    'Rispondi in italiano solo con un oggetto JSON con questi campi:',
    '"score": numero da 1 a 10 con un decimale (6 = foto media, 8 = tra le migliori dieci su cento, 9 o più = eccezionale);',
    '"verdict": giudizio di 3-6 parole; "summary": due frasi su cosa funziona e cosa no;',
    '"strengths": da 1 a 3 frasi brevi su cosa tenere;',
    '"techniques": 3 oggetti {"title", "why", "how"} per rifarla più forte.',
    'Le tecniche riguardano luce, profondità, punto di vista, gesto, colore o racconto. Ogni "how" è un’azione fisica precisa, possibile con un telefono e riferita a ciò che si vede nella foto.',
    'Vietati i consigli ovvi: raddrizzare l’orizzonte, tenere fermo il telefono, regola dei terzi, pulire l’obiettivo, usare un treppiede.',
  ].filter(Boolean).join('\n');
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function parseOpinion(raw: string, model: string): SecondOpinion {
  // Qualche modello avvolge il JSON in un blocco di codice o aggiunge una frase.
  const from = raw.indexOf('{');
  const to = raw.lastIndexOf('}');
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('La risposta di Gemini non è leggibile. Riprova o scegli un altro modello.');
  }
  const score = Number(data.score);
  const techniques = list(data.techniques)
    .map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
    .map((item) => ({ title: text(item.title), why: text(item.why), how: text(item.how) }))
    .filter((item) => item.title && item.how)
    .slice(0, 4);
  if (!Number.isFinite(score) || (techniques.length === 0 && !text(data.summary))) {
    throw new Error('Gemini ha risposto senza un giudizio. Riprova o scegli un altro modello.');
  }
  return {
    model,
    score: Math.min(10, Math.max(1, Math.round(score * 10) / 10)),
    verdict: text(data.verdict),
    summary: text(data.summary),
    strengths: list(data.strengths).map(text).filter(Boolean).slice(0, 3),
    techniques,
  };
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** La chiave viaggia nell'intestazione: negli indirizzi finirebbe in cronologie e registri. */
async function call(path: string, apiKey: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (error) {
    throw new Error(error instanceof DOMException && error.name === 'TimeoutError' ? 'Gemini non ha risposto in tempo. Riprova.' : 'Gemini non è raggiungibile: controlla la connessione.');
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string; details?: { reason?: string }[] } } | null;
  if (response.ok) return body;
  if (body?.error?.details?.some((d) => d.reason === 'API_KEY_INVALID') || response.status === 401 || response.status === 403) {
    throw new Error('La chiave Gemini non è valida: controllala nelle impostazioni.');
  }
  if (response.status === 404) throw new Error('Questo modello non è disponibile per la tua chiave: scegline un altro nelle impostazioni.');
  if (response.status === 429) throw new Error('La quota di Gemini per questa chiave è esaurita per ora. Riprova più tardi.');
  throw new Error(`Gemini ha rifiutato la richiesta (errore ${response.status}).`);
}

export async function askSecondOpinion({ apiKey, model, photo, review }: {
  apiKey: string;
  model: string;
  /** JPEG gia' ridotto: bastano circa 1280 px. */
  photo: Blob;
  review: Review;
}): Promise<SecondOpinion> {
  const answer = (await call(`models/${encodeURIComponent(model)}:generateContent`, apiKey, {
    method: 'POST',
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: photo.type || 'image/jpeg', data: await toBase64(photo) } }, { text: buildPrompt(review) }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  })) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] } | null;
  const reply = answer?.candidates?.[0]?.content?.parts?.filter((part) => part.text && !part.thought).map((part) => part.text).join('');
  if (!reply) throw new Error('Gemini non ha commentato questa foto. Riprova.');
  return parseOpinion(reply, model);
}

/** Modelli utilizzabili con questa chiave; serve anche a verificarla. */
export async function listAvailableGeminiModels(apiKey: string): Promise<string[]> {
  const data = (await call('models?pageSize=200', apiKey)) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] } | null;
  const names = (data?.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => (m.name ?? '').replace(/^models\//, ''))
    .filter((name) => /^gemini-/.test(name) && !/(embedding|tts|image|audio|live|robotics|computer-use)/.test(name) && !RETIRED_GEMINI_MODELS.includes(name));
  const known = DEFAULT_GEMINI_MODELS.filter((name) => names.includes(name));
  return [...known, ...names.filter((name) => !known.includes(name)).sort()].slice(0, 14);
}
