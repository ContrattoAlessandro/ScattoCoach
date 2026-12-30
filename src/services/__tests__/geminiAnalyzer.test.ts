import { describe, expect, it } from 'vitest';
import {
  combineHybridScore,
  parseGeminiAiResponse,
} from '../geminiAnalyzer';

describe('geminiAnalyzer', () => {
  it('parses structured JSON wrapped in markdown fences and clamps out-of-range scores', () => {
    const raw = `\`\`\`json
    {
      "aiScore": 11.4,
      "verdict": "Scatto molto ben composto",
      "subjectDetected": "Faro al tramonto sul mare",
      "summary": "La luce calda valorizza il soggetto e l'orizzonte è pulito.",
      "categories": {
        "composition": { "score": 8.8, "note": "Ottima regola dei terzi." },
        "lighting": { "score": 8.5, "note": "Luce dorata morbida." },
        "sharpness": { "score": 8.0, "note": "Dettagli ben leggibili." },
        "aesthetics": { "score": 9.1, "note": "Palette armoniosa." },
        "storytelling": { "score": 0.2, "note": "Soggetto semplice." }
      },
      "strengths": ["Orizzonte dritto", "Colori caldi"],
      "issues": [
        {
          "problem": "Cielo leggermente vuoto in alto",
          "whyItMatters": "Lascia spazio poco sfruttato",
          "howToFix": "Inclina leggermente verso il basso per dare più spazio al mare",
          "priority": "low"
        }
      ],
      "nextShotChecklist": ["Abbassa leggermente l'inquadratura"]
    }
    \`\`\``;

    const parsed = parseGeminiAiResponse(raw, 'gemini-2.5-flash');
    expect(parsed.aiScore).toBe(10); // Clamped to max 10
    expect(parsed.categories.storytelling.score).toBe(1); // Clamped to min 1
    expect(parsed.subjectDetected).toBe('Faro al tramonto sul mare');
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.nextShotChecklist).toEqual(["Abbassa leggermente l'inquadratura"]);
  });

  it('throws a clear Italian error for malformed JSON', () => {
    expect(() => parseGeminiAiResponse('not json at all', 'gemini-2.5-flash')).toThrow(
      /formato JSON valido/i,
    );
  });

  it('combines hybrid score weighting 70% AI aesthetic + 30% local technical and caps upward pull when AI is harsher', () => {
    expect(combineHybridScore(6.0, 9.0)).toBe(8.1);
    expect(combineHybridScore(6.8, 6.0)).toBe(6.2);
    // When AI is much lower than local (e.g. technically sharp but ugly/boring shot),
    // local score must not pull final rating more than +0.5 above AI
    expect(combineHybridScore(8.0, 5.0)).toBe(5.5);
  });
});
