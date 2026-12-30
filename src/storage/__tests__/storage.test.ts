import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GEMINI_MODELS, RETIRED_GEMINI_MODELS } from '../../services/geminiAnalyzer';
import type { Shot } from '../../types/shot';
import { dataUrlToBlob, deleteShot, getAllShots, MAX_STORED_SHOTS, normalizeShot, saveShot } from '../historyDb';
import { getDefaultSettings, loadSettings, saveSettings } from '../settings';

const DOT = 'data:image/png;base64,' + btoa('finta immagine');
const shot = (id: string, createdAt: number): Shot => ({
  id, createdAt, photo: new Blob(['a']), thumbnail: new Blob(['b']), width: 3, height: 4, pose: null, tap: null, review: null,
});

describe('storico', () => {
  it('trasforma le immagini in base64 senza perdere byte', () => {
    const blob = dataUrlToBlob(DOT);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe('finta immagine'.length);
  });

  it('conserva gli scatti della vecchia versione, da rivalutare', () => {
    const legacy = {
      id: 'vecchio', createdAt: 5, imageDataUrl: DOT, thumbnailDataUrl: DOT, width: 1280, height: 960, parentShotId: 'padre',
      analysis: { overallScore: 4.1 },
      aiAnalysis: { modelUsed: 'gemini-x', aiScore: 7, verdict: 'Bella', summary: 'ok', strengths: ['luce'], issues: [{ problem: 'p', whyItMatters: 'w', howToFix: 'h' }] },
    };
    const result = normalizeShot(legacy as never);
    expect(result).toMatchObject({ id: 'vecchio', width: 1280, parentShotId: 'padre', review: null, pose: null });
    expect(result.photo).toBeInstanceOf(Blob);
    expect(result.opinion).toMatchObject({ score: 7, techniques: [{ title: 'p', why: 'w', how: 'h' }] });
  });

  it('non tocca gli scatti gia’ nel formato nuovo', () => {
    const current = shot('nuovo', 1);
    expect(normalizeShot(current)).toBe(current);
  });

  it('dove manca l’archivio lavora in memoria, dal piu’ recente, con un limite', async () => {
    for (let i = 0; i < MAX_STORED_SHOTS + 3; i++) expect(await saveShot(shot(`s${i}`, i))).toBe(false);
    const all = await getAllShots();
    expect(all).toHaveLength(MAX_STORED_SHOTS);
    expect(all[0].id).toBe(`s${MAX_STORED_SHOTS + 2}`);
    await deleteShot(all[0].id);
    expect((await getAllShots())[0].id).toBe(`s${MAX_STORED_SHOTS + 1}`);
  });
});

describe('preferenze', () => {
  beforeEach(() => window.localStorage.clear());

  it('parte dai valori predefiniti e ricorda le scelte', () => {
    expect(loadSettings()).toEqual(getDefaultSettings());
    saveSettings({ ...getDefaultSettings(), showGhost: false });
    expect(loadSettings().showGhost).toBe(false);
  });

  it('sostituisce i modelli Gemini ritirati e completa le voci nuove', () => {
    window.localStorage.setItem('scattocoach_settings_v1', JSON.stringify({ geminiModel: RETIRED_GEMINI_MODELS[0], showGrid: false }));
    const settings = loadSettings();
    expect(settings.geminiModel).toBe(DEFAULT_GEMINI_MODELS[0]);
    expect(settings.showGrid).toBe(false);
    expect(settings.compatibility).toBe(false);
  });

  it('un archivio illeggibile non blocca l’avvio', () => {
    window.localStorage.setItem('scattocoach_settings_v1', '{rotto');
    expect(loadSettings()).toEqual(getDefaultSettings());
  });
});
