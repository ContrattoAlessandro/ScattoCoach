import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Review } from '../../ai/protocol';
import { askSecondOpinion, buildPrompt, listAvailableGeminiModels, parseOpinion } from '../geminiAnalyzer';

const review: Review = {
  score: 5.7,
  percentile: 41,
  beauty: 6.3,
  flaws: [{ id: 'blur', label: 'Foto mossa o sfocata', detail: '', penalty: 0.6 }],
  attributes: { light: 0.5, harmony: 0.5, vivid: 0.5, subject: 0.5, content: 0.5, depth: 0.5 },
  advice: [
    { id: 'add-foreground', group: 'profondita', strength: 0.8, hint: '', title: 'Costruisci tre piani', why: '', how: '', seen: [], sketch: 'planes' },
  ],
  strengths: [],
  kind: 'landscape',
  light: 'overcast',
  facts: { near: 0.05, middle: 0.25, far: 0.7, separation: null, lightFrom: null, pitch: 12, pitchMeasured: true, faces: 0 },
  histogram: [],
  planes: { width: 0, height: 0, data: new Uint8Array() },
  engine: 'giudice',
};

const answer = {
  score: 6.44,
  verdict: 'Atmosfera forte, primo piano vuoto',
  summary: 'La luce funziona. Manca un appoggio vicino.',
  strengths: ['La foschia separa le colline'],
  techniques: [{ title: 'Entra nel campo', why: 'Crea scala', how: 'Scendi tra le spighe' }],
};

const respond = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe('richiesta a Gemini', () => {
  it('non rivela il voto dell’app, ma passa cio’ che ha letto e i consigli gia’ dati', () => {
    const prompt = buildPrompt(review);
    expect(prompt).not.toMatch(/5[.,]7|6[.,]3|41/);
    expect(prompt).toContain('70% lontano');
    expect(prompt).toContain('12° verso il basso');
    expect(prompt).toContain('Costruisci tre piani');
    expect(prompt).toContain('Vietati i consigli ovvi');
  });

  it('manda la chiave nell’intestazione e mai nell’indirizzo', async () => {
    respond(200, { candidates: [{ content: { parts: [{ text: 'ragionamento', thought: true }, { text: JSON.stringify(answer) }] } }] });
    const opinion = await askSecondOpinion({ apiKey: ' segreta ', model: 'gemini-helium', photo: new Blob(['x'], { type: 'image/jpeg' }), review });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain('models/gemini-helium:generateContent');
    expect(String(url)).not.toContain('segreta');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('segreta');
    expect(opinion).toMatchObject({ model: 'gemini-helium', score: 6.4, verdict: answer.verdict });
  });

  it('traduce gli errori in istruzioni', async () => {
    respond(400, { error: { message: 'API key not valid', details: [{ reason: 'API_KEY_INVALID' }] } });
    await expect(listAvailableGeminiModels('x')).rejects.toThrow('chiave');
    respond(429, {});
    await expect(listAvailableGeminiModels('x')).rejects.toThrow('quota');
  });

  it('propone per primi i modelli consigliati ed esclude quelli non adatti', async () => {
    const model = (name: string, method = 'generateContent') => ({ name: `models/${name}`, supportedGenerationMethods: [method] });
    respond(200, { models: [model('gemini-3.8-flash'), model('gemini-9-image'), model('gemini-embedding-2', 'embedContent'), model('gemini-helium'), model('gemini-2.5-pro'), model('gemini-4-neon')] });
    expect(await listAvailableGeminiModels('x')).toEqual(['gemini-helium', 'gemini-3.8-flash', 'gemini-4-neon']);
  });
});

describe('lettura della risposta', () => {
  it('accetta JSON avvolto in un blocco di codice e limita il voto', () => {
    const opinion = parseOpinion(`Ecco:\n\`\`\`json\n${JSON.stringify({ ...answer, score: 14 })}\n\`\`\``, 'm');
    expect(opinion.score).toBe(10);
    expect(opinion.techniques).toEqual(answer.techniques);
  });

  it('scarta tecniche incomplete e risposte senza giudizio', () => {
    expect(parseOpinion(JSON.stringify({ ...answer, techniques: [{ title: 'Solo titolo' }, null] }), 'm').techniques).toEqual([]);
    expect(() => parseOpinion('non saprei', 'm')).toThrow('non è leggibile');
    expect(() => parseOpinion('{"verdict":"ok"}', 'm')).toThrow('senza un giudizio');
  });
});
