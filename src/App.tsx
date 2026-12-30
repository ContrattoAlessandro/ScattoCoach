import { useCallback, useEffect, useRef, useState } from 'react';
import { engineClient } from './ai/client';
import type { Developed, FrameGeometry } from './ai/protocol';
import { AdviceDetail } from './components/AdviceDetail';
import { AnalysisView } from './components/AnalysisView';
import { CameraView, type CaptureInput } from './components/CameraView';
import { CompareModal } from './components/CompareModal';
import { EditView } from './components/EditView';
import { startEngine } from './components/EngineCard';
import { HistoryView } from './components/HistoryView';
import { SettingsModal } from './components/SettingsModal';
import { Sheet } from './components/Sheet';
import type { EditAmounts, EditItem } from './edit/types';
import { useEngine } from './hooks/useEngine';
import { useScreens } from './hooks/useScreens';
import { askSecondOpinion } from './services/geminiAnalyzer';
import { deleteShot, getAllShots, MAX_STORED_SHOTS, saveShot } from './storage/historyDb';
import { loadSettings, saveSettings } from './storage/settings';
import type { AppSettings } from './types/settings';
import type { RetakeContext, Shot } from './types/shot';
import { downloadPhoto, photoName } from './utils/canvasHelpers';

const UPRIGHT: FrameGeometry = { crop: null, mirror: false, quarter: 0 };
/** Le foto della galleria oltre questo lato vengono ridotte: il browser del telefono esaurirebbe la memoria. */
const PHOTO_SIDE = 4096;
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Riprova fra un momento.');

export function App() {
  const engine = useEngine();
  const screens = useScreens();
  const { screen } = screens;
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [shots, setShots] = useState<Shot[]>([]);
  const [retake, setRetake] = useState<RetakeContext | null>(null);
  const [reviewError, setReviewError] = useState<{ id: string; text: string } | null>(null);
  const [opinion, setOpinion] = useState<{ id: string; loading: boolean; error: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => void getAllShots().then(setShots), []);

  // Al primo avvio si chiede prima di scaricare; dal secondo il motore parte da solo.
  const compatibility = useRef(settings.compatibility);
  useEffect(() => {
    void engineClient.call('check', { forceCpu: compatibility.current }).then(({ phase, missing }) => {
      if (phase === 'consent' && missing === 0) startEngine();
    }, () => undefined);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const store = useCallback(async (shot: Shot) => {
    setShots((known) => [shot, ...known.filter((s) => s.id !== shot.id)].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_STORED_SHOTS));
    if (!(await saveShot(shot))) setNotice('Memoria del telefono piena: questa foto resta solo finché l’app è aperta.');
  }, []);

  const addShot = async ({ photo, thumbnail, width, height }: Developed, extra: Partial<Shot>) => {
    const shot: Shot = { id: newId(), createdAt: Date.now(), photo, thumbnail, width, height, pose: null, tap: null, review: null, ...extra };
    await store(shot);
    return shot;
  };

  const capture = async ({ source, geometry, pose, tap }: CaptureInput) => {
    const developed = await engineClient.call('develop', { source, geometry }, [source]);
    const shot = await addShot(developed, { pose, tap, parentShotId: retake?.parentShotId });
    setRetake(null);
    screens.open({ name: 'review', id: shot.id });
  };

  const pickFile = async (file: File) => {
    const developed = await engineClient.call('develop', { source: file, geometry: UPRIGHT, maxSide: PHOTO_SIDE });
    const keep = developed.untouched && file.type === 'image/jpeg';
    const shot = await addShot(keep ? { ...developed, photo: file.slice(0, file.size, file.type) } : developed, {});
    screens.open({ name: 'review', id: shot.id });
  };

  const current = 'id' in screen ? (shots.find((s) => s.id === screen.id) ?? null) : null;

  /* Valutazione: parte quando la scheda e' aperta e il motore e' pronto, anche per gli scatti vecchi. */
  const running = useRef(new Set<string>());
  const evaluate = useCallback(async (shot: Shot) => {
    if (running.current.has(shot.id)) return;
    running.current.add(shot.id);
    setReviewError(null);
    try {
      const { photo, pose, tap } = shot;
      const review = await engineClient.call('review', { photo, pose, tap });
      const reviewed = { ...shot, review };
      await store(reviewed);
      if (settings.autoRunAiOnCapture && settings.geminiApiKey.trim() && !shot.edit && !shot.opinion) void askOpinion(reviewed);
    } catch (error) {
      setReviewError({ id: shot.id, text: messageOf(error) });
    } finally {
      running.current.delete(shot.id);
    }
  }, [store, settings.autoRunAiOnCapture, settings.geminiApiKey]);

  const pending = screen.name === 'review' && current && !current.review && reviewError?.id !== current.id ? current : null;
  useEffect(() => {
    if (pending && engine.phase === 'ready') void evaluate(pending);
  }, [pending, engine.phase, evaluate]);

  async function askOpinion(shot: Shot) {
    if (!shot.review) return;
    setOpinion({ id: shot.id, loading: true, error: null });
    try {
      const { photo } = await engineClient.call('develop', { source: shot.photo, geometry: UPRIGHT, maxSide: 1280 });
      const answer = await askSecondOpinion({ apiKey: settings.geminiApiKey, model: settings.geminiModel, photo, review: shot.review });
      await store({ ...shot, opinion: answer });
      setOpinion(null);
    } catch (error) {
      setOpinion({ id: shot.id, loading: false, error: messageOf(error) });
    }
  }

  const remove = async (ids: string[]) => {
    setShots((known) => known.filter((s) => !ids.includes(s.id)));
    for (const id of ids) await deleteShot(id);
  };

  const saveCopy = async (shot: Shot, copy: Developed, items: EditItem[], amounts: EditAmounts) => {
    const saved = await addShot(copy, { edit: { sourceId: shot.id, items, amounts } });
    downloadPhoto(saved.photo, photoName(saved.createdAt, '-corretta'));
    setNotice('Copia salvata nei download e nei provini.');
    screens.replace({ name: 'review', id: saved.id });
  };

  const referenceId = current?.edit?.sourceId ?? current?.parentShotId;
  const reference = referenceId ? (shots.find((s) => s.id === referenceId) ?? null) : null;
  const compared = screens.overlay?.name === 'compare' ? screens.overlay : null;
  const pair = compared && [compared.before, compared.after].map((id) => shots.find((s) => s.id === id));
  const compare = (before: Shot, after: Shot) => screens.show({ name: 'compare', before: before.id, after: after.id });

  return (
    <>
      {screen.name === 'review' && current ? (
        <AnalysisView
          key={current.id}
          shot={current}
          reference={reference}
          reviewError={reviewError?.id === current.id ? reviewError.text : null}
          hasGeminiKey={Boolean(settings.geminiApiKey.trim())}
          opinionLoading={opinion?.id === current.id && opinion.loading}
          opinionError={opinion?.id === current.id ? opinion.error : null}
          onBack={screens.back}
          onRetryReview={() => setReviewError(null)}
          onRetake={(shot) => {
            setRetake(shot.review ? { parentShotId: shot.id, parentScore: shot.review.score, reminders: shot.review.advice.map((a) => a.hint) } : null);
            screens.home();
          }}
          onEdit={(shot) => screens.open({ name: 'edit', id: shot.id })}
          onAskOpinion={(shot) => void askOpinion(shot)}
          onOpenSettings={() => screens.show({ name: 'settings' })}
          onCompare={compare}
          onDelete={(shot) => {
            screens.back();
            void remove([shot.id]);
          }}
        />
      ) : screen.name === 'edit' && current ? (
        <EditView key={current.id} shot={current} onBack={screens.back} onSave={(copy, items, amounts) => saveCopy(current, copy, items, amounts)} />
      ) : screen.name === 'history' ? (
        <HistoryView
          shots={shots}
          onBack={screens.back}
          onOpen={(shot) => screens.open({ name: 'review', id: shot.id })}
          onDelete={(ids) => void remove(ids)}
          onCompare={compare}
          onPickFile={(file) => void pickFile(file).catch(() => setNotice('Non riesco ad aprire questa immagine. Prova con una foto JPEG.'))}
        />
      ) : (
        <CameraView
          settings={settings}
          lastShot={shots[0] ?? null}
          retake={retake}
          onToggle={(key) => updateSettings({ ...settings, [key]: !settings[key] })}
          onOpenSettings={() => screens.show({ name: 'settings' })}
          onOpenHistory={() => screens.open({ name: 'history' })}
          onOpenAdvice={(advice) => screens.show({ name: 'advice', advice })}
          onDismissRetake={() => setRetake(null)}
          onCapture={capture}
          onPickFile={pickFile}
        />
      )}

      {screens.overlay?.name === 'advice' ? (
        <Sheet title={screens.overlay.advice.title} onClose={screens.back}>
          <AdviceDetail advice={screens.overlay.advice} large />
        </Sheet>
      ) : null}
      {screens.overlay?.name === 'settings' ? <SettingsModal settings={settings} onUpdate={updateSettings} onClose={screens.back} /> : null}
      {pair?.[0] && pair[1] ? <CompareModal before={pair[0]} after={pair[1]} onClose={screens.back} /> : null}
      {notice ? (
        <p role="status" className="fixed inset-x-4 top-16 z-50 mx-auto max-w-md rounded-lg bg-paper px-4 py-3 text-center text-sm font-medium text-ink">
          {notice}
        </p>
      ) : null}
    </>
  );
}

export default App;
