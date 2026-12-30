import type {
  AiAnalysisResult,
  AiCategoryScore,
  AiIssue,
  LocalAnalysisResult,
  PhotoMode,
  TipPriority,
} from '../types/analysis';
import { clamp, round1 } from '../engine/imageUtils';

export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
];

const MODE_PROMPT_CONTEXT: Record<PhotoMode, string> = {
  auto: 'scatto generico (valuta composizione, luce, soggetto e impatto estetico complessivo)',
  portrait: 'ritratto (attenzione particolare a luce sul volto, sfondo pulito, tagli su testa/mani e connessione emotiva)',
  landscape: 'paesaggio (attenzione a orizzonte dritto, profondità tra primo piano e sfondo, cielo e gamma dinamica)',
  food: 'foto di cibo/oggetto (attenzione ad angolazione, colori invitanti, pulizia del tavolo/sfondo e luce morbida)',
  architecture: 'architettura/interni (attenzione a linee verticali e orizzontali dritte, simmetria, prospettiva e geometrie)',
};

const AI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    aiScore: {
      type: 'NUMBER',
      description: 'Voto estetico e tecnico complessivo da 1.0 a 10.0 con un decimale.',
    },
    verdict: {
      type: 'STRING',
      description: 'Giudizio sintetico in italiano di 3-6 parole.',
    },
    subjectDetected: {
      type: 'STRING',
      description: 'Breve descrizione di cosa è ritratto nella foto (max 10 parole).',
    },
    summary: {
      type: 'STRING',
      description: 'Spiegazione chiara in 2 frasi di perché la foto funziona o non funziona.',
    },
    categories: {
      type: 'OBJECT',
      properties: {
        composition: {
          type: 'OBJECT',
          properties: {
            score: { type: 'NUMBER' },
            note: { type: 'STRING' },
          },
          required: ['score', 'note'],
        },
        lighting: {
          type: 'OBJECT',
          properties: {
            score: { type: 'NUMBER' },
            note: { type: 'STRING' },
          },
          required: ['score', 'note'],
        },
        sharpness: {
          type: 'OBJECT',
          properties: {
            score: { type: 'NUMBER' },
            note: { type: 'STRING' },
          },
          required: ['score', 'note'],
        },
        aesthetics: {
          type: 'OBJECT',
          properties: {
            score: { type: 'NUMBER' },
            note: { type: 'STRING' },
          },
          required: ['score', 'note'],
        },
        storytelling: {
          type: 'OBJECT',
          properties: {
            score: { type: 'NUMBER' },
            note: { type: 'STRING' },
          },
          required: ['score', 'note'],
        },
      },
      required: ['composition', 'lighting', 'sharpness', 'aesthetics', 'storytelling'],
    },
    strengths: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: '2 o 3 aspetti riusciti dello scatto.',
    },
    issues: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          problem: { type: 'STRING' },
          whyItMatters: { type: 'STRING' },
          howToFix: { type: 'STRING' },
          priority: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        },
        required: ['problem', 'whyItMatters', 'howToFix', 'priority'],
      },
      description: 'Lista dei problemi reali osservati nella foto e come risolverli fisicamente nel prossimo scatto.',
    },
    nextShotChecklist: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: '2 o 3 azioni brevissime (max 8 parole ciascuna) da applicare subito rifacendo la foto.',
    },
  },
  required: [
    'aiScore',
    'verdict',
    'subjectDetected',
    'summary',
    'categories',
    'strengths',
    'issues',
    'nextShotChecklist',
  ],
};

function sanitizeCategory(raw: unknown): AiCategoryScore {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const scoreNum = typeof obj.score === 'number' && Number.isFinite(obj.score) ? obj.score : 6;
  return {
    score: round1(clamp(scoreNum, 1, 10)),
    note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : 'Valutazione nella media.',
  };
}

function sanitizePriority(value: unknown): TipPriority {
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  return 'medium';
}

/**
 * Parses and sanitizes the structured JSON returned by Gemini Vision.
 */
export function parseGeminiAiResponse(rawText: string, modelUsed: string): AiAnalysisResult {
  let cleaned = rawText.trim();
  // Strip markdown code fences if a model wraps JSON despite responseMimeType
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    throw new Error('La risposta AI non è in formato JSON valido. Riprova o cambia modello nelle Impostazioni.');
  }

  const aiScoreRaw =
    typeof parsed.aiScore === 'number' && Number.isFinite(parsed.aiScore) ? parsed.aiScore : 6.5;

  const rawCategories = (parsed.categories && typeof parsed.categories === 'object'
    ? parsed.categories
    : {}) as Record<string, unknown>;

  const strengths = Array.isArray(parsed.strengths)
    ? parsed.strengths
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 4)
    : [];

  const issues: AiIssue[] = Array.isArray(parsed.issues)
    ? parsed.issues
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          problem: String(item.problem ?? 'Aspetto migliorabile').trim(),
          whyItMatters: String(item.whyItMatters ?? '').trim(),
          howToFix: String(item.howToFix ?? 'Prova una nuova inquadratura.').trim(),
          priority: sanitizePriority(item.priority),
        }))
        .slice(0, 5)
    : [];

  const nextShotChecklist = Array.isArray(parsed.nextShotChecklist)
    ? parsed.nextShotChecklist
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 4)
    : issues.slice(0, 2).map((i) => i.howToFix);

  return {
    modelUsed,
    aiScore: round1(clamp(aiScoreRaw, 1, 10)),
    verdict:
      typeof parsed.verdict === 'string' && parsed.verdict.trim()
        ? parsed.verdict.trim()
        : 'Analisi estetica completata',
    subjectDetected:
      typeof parsed.subjectDetected === 'string' && parsed.subjectDetected.trim()
        ? parsed.subjectDetected.trim()
        : 'Scena fotografica',
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Valutazione estetica generata dal coach AI.',
    categories: {
      composition: sanitizeCategory(rawCategories.composition),
      lighting: sanitizeCategory(rawCategories.lighting),
      sharpness: sanitizeCategory(rawCategories.sharpness),
      aesthetics: sanitizeCategory(rawCategories.aesthetics),
      storytelling: sanitizeCategory(rawCategories.storytelling),
    },
    strengths,
    issues,
    nextShotChecklist,
  };
}

/**
 * Combines objective local technical score (30%) with AI aesthetic score (70%).
 * When AI aesthetic judgment is significantly harsher than local technical metrics
 * (e.g. sharp/clean shot of a mundane or visually poor subject), caps upward pull
 * so local scores never inflate a genuinely weak photo.
 */
export function combineHybridScore(localScore: number, aiScore: number): number {
  const weighted = aiScore * 0.7 + localScore * 0.3;
  const adjusted = aiScore < localScore - 1.2 ? Math.min(weighted, aiScore + 0.5) : weighted;
  return round1(clamp(adjusted, 1, 10));
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Formato immagine non valido per l’invio all’AI.');
  }
  return { mimeType: match[1], base64: match[2] };
}

export async function analyzePhotoWithGemini(params: {
  apiKey: string;
  model: string;
  imageDataUrl: string;
  mode: PhotoMode;
  localAnalysis: LocalAnalysisResult;
  signal?: AbortSignal;
}): Promise<AiAnalysisResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('Inserisci prima una Gemini API key nelle Impostazioni.');
  }

  const model = params.model.trim() || DEFAULT_GEMINI_MODELS[0];
  const { mimeType, base64 } = stripDataUrlPrefix(params.imageDataUrl);
  const { metrics, overallScore, tiltDegrees, horizonVerified, diagnostics } = params.localAnalysis;

  const horizonNote =
    horizonVerified === false
      ? 'non rilevabile'
      : `${metrics.horizon.score}/10 (inclinazione ~${tiltDegrees}°${
          diagnostics && diagnostics.perspectiveSkewDegrees >= 3.8
            ? `, verticali cadenti ~${diagnostics.perspectiveSkewDegrees}°`
            : ''
        })`;

  const diagnosticSummary = diagnostics
    ? `- Diagnostica CV: sfondo=${diagnostics.clutterLevel}, soggettoIsolato=${
        diagnostics.subjectDetected ? 'si' : 'no'
      }, rumore=${diagnostics.noiseLevel}, luce=${diagnostics.lightingQuality}`
    : '';

  const prompt = [
    'Sei un fotografo professionista e coach di fotografia mobile amichevole, diretto e concreto.',
    'Analizza questa fotografia e rispondi ESCLUSIVAMENTE in italiano seguendo lo schema JSON richiesto.',
    `Contesto modalità scelta dall'utente: ${MODE_PROMPT_CONTEXT[params.mode]}.`,
    `Stima tecnica preliminare sul dispositivo (usala come supporto oggettivo ma giudica in piena autonomia soprattutto composizione reale, soggetto, sfondo ed estetica):`,
    `- Stima tecnica locale: ${overallScore}/10`,
    `- Composizione: ${metrics.composition.score}/10 | Luce: ${metrics.exposure.score}/10 | Nitidezza: ${metrics.sharpness.score}/10 | Colori: ${metrics.color.score}/10 | Orizzonte: ${horizonNote}`,
    ...(diagnosticSummary ? [diagnosticSummary] : []),
    'Sii onesto nel voto (usa tutta la scala 1-10: una foto mediocre o distratta merita 4-6, una buona 7-8, un vero capolavoro 9+).',
    'Spiega chiaramente PERCHÉ eventuali elementi non funzionano (es. sfondo caotico, soggetto tagliato, luce dura, angolazione banale) e dai istruzioni fisiche concrete su COSA FARE per migliorare subito il prossimo scatto (es. "Fai due passi a sinistra", "Abbassati all’altezza del soggetto", "Sposta quel bicchiere sullo sfondo").',
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: base64 } },
            { text: prompt },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json',
        responseSchema: AI_RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    let errorDetail = `Errore HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      if (errJson.error?.message) {
        errorDetail = errJson.error.message;
      }
    } catch {
      // Ignore JSON parse error on error body
    }

    if (response.status === 400 || response.status === 403) {
      throw new Error(`Chiave API o modello non validi (${errorDetail}). Verifica nelle Impostazioni.`);
    }
    if (response.status === 404) {
      throw new Error(
        `Il modello "${model}" non è disponibile per questa chiave. Apri Impostazioni e premi "Verifica chiave e modelli".`,
      );
    }
    if (response.status === 429) {
      throw new Error('Quota Gemini API momentaneamente esaurita. Riprova tra poco.');
    }
    throw new Error(`Impossibile contattare Gemini AI: ${errorDetail}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const text = data.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
  if (!text) {
    throw new Error('Gemini non ha restituito testo di analisi per questa immagine.');
  }

  return parseGeminiAiResponse(text, model);
}

/**
 * Verifies the user's Gemini API key and returns compatible Flash/Pro models available on their account.
 */
export async function listAvailableGeminiModels(apiKey: string): Promise<string[]> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('Inserisci prima una Gemini API key.');
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(trimmed)}`,
  );

  if (!response.ok) {
    throw new Error(`Chiave non valida o errore di rete (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as {
    models?: Array<{
      name?: string;
      supportedGenerationMethods?: string[];
    }>;
  };

  const available = (data.models ?? [])
    .filter(
      (m) =>
        m.name &&
        m.supportedGenerationMethods?.includes('generateContent') &&
        /gemini/i.test(m.name) &&
        !/(embedding|tts|imagen|veo|audio-only)/i.test(m.name),
    )
    .map((m) => (m.name as string).replace(/^models\//, ''));

  // Prioritize flash models first for speed & cost-efficiency
  available.sort((a, b) => {
    const aFlash = /flash/i.test(a) ? 0 : 1;
    const bFlash = /flash/i.test(b) ? 0 : 1;
    if (aFlash !== bFlash) return aFlash - bFlash;
    return b.localeCompare(a);
  });

  return available.length > 0 ? available.slice(0, 12) : DEFAULT_GEMINI_MODELS;
}
