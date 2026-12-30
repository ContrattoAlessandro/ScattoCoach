import React, { useCallback, useEffect, useState } from 'react';
import { AnalysisView } from './components/AnalysisView';
import { CameraView } from './components/CameraView';
import { CompareModal } from './components/CompareModal';
import { HistoryView } from './components/HistoryView';
import { SettingsModal } from './components/SettingsModal';
import { analyzeFrame } from './engine/analyzeFrame';
import type { CapturedPhotoPayload } from './hooks/useCamera';
import {
  analyzePhotoWithGemini,
  combineHybridScore,
} from './services/geminiAnalyzer';
import { deleteShot, getAllShots, saveShot } from './storage/historyDb';
import { loadSettings, saveSettings } from './storage/settings';
import type {
  AnalyzedShot,
  AppSettings,
  PhotoMode,
  RetakeContext,
} from './types/analysis';

type Screen = 'camera' | 'analysis' | 'history';

function createShotId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const App: React.FC = () => {
  const [screen, setScreen] = useState<Screen>('camera');
  const [mode, setMode] = useState<PhotoMode>('auto');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [shots, setShots] = useState<AnalyzedShot[]>([]);
  const [currentShotId, setCurrentShotId] = useState<string | null>(null);
  const [retakeContext, setRetakeContext] = useState<RetakeContext | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [comparePair, setComparePair] = useState<{
    before: AnalyzedShot;
    after: AnalyzedShot;
  } | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Load persisted history from IndexedDB
  useEffect(() => {
    void getAllShots().then(setShots);
  }, []);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const runAiForShot = useCallback(
    async (shot: AnalyzedShot) => {
      if (!settings.geminiApiKey.trim()) {
        setSettingsOpen(true);
        return;
      }

      setAiLoading(true);
      setAiError(null);

      try {
        const aiResult = await analyzePhotoWithGemini({
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel,
          imageDataUrl: shot.imageDataUrl,
          mode: shot.mode,
          localAnalysis: shot.localAnalysis,
        });

        const updated: AnalyzedShot = {
          ...shot,
          aiAnalysis: aiResult,
          finalScore: combineHybridScore(shot.localAnalysis.overallScore, aiResult.aiScore),
        };

        await saveShot(updated);
        setShots((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      } catch (err) {
        setAiError(
          err instanceof Error ? err.message : 'Errore imprevisto durante l’analisi Gemini AI.',
        );
      } finally {
        setAiLoading(false);
      }
    },
    [settings.geminiApiKey, settings.geminiModel],
  );

  const handleCaptureReady = useCallback(
    async (payload: CapturedPhotoPayload, tiltDegrees: number | null) => {
      const localAnalysis = analyzeFrame(payload.analysisImageData, {
        mode,
        gyroTiltDegrees: tiltDegrees,
        stabilityScore: 1,
        highResImageData: payload.highResAnalysisImageData,
      });

      const newShot: AnalyzedShot = {
        id: createShotId(),
        createdAt: Date.now(),
        mode,
        imageDataUrl: payload.imageDataUrl,
        thumbnailDataUrl: payload.thumbnailDataUrl,
        width: payload.width,
        height: payload.height,
        localAnalysis,
        finalScore: localAnalysis.overallScore,
        parentShotId: retakeContext?.parentShotId,
      };

      await saveShot(newShot);
      setShots((prev) => [newShot, ...prev]);
      setCurrentShotId(newShot.id);
      setRetakeContext(null);
      setAiError(null);
      setScreen('analysis');

      if (settings.autoRunAiOnCapture && settings.geminiApiKey.trim()) {
        void runAiForShot(newShot);
      }
    },
    [mode, retakeContext, settings.autoRunAiOnCapture, settings.geminiApiKey, runAiForShot],
  );

  const handleRetakeWithTips = useCallback((shot: AnalyzedShot) => {
    const reminders =
      shot.aiAnalysis?.nextShotChecklist.length
        ? shot.aiAnalysis.nextShotChecklist
        : shot.localAnalysis.tips.slice(0, 2).map((t) => t.shortLiveHint);

    setRetakeContext({
      parentShotId: shot.id,
      parentScore: shot.finalScore,
      reminders,
    });
    setScreen('camera');
  }, []);

  const handleDeleteShot = useCallback(
    async (id: string) => {
      await deleteShot(id);
      setShots((prev) => prev.filter((s) => s.id !== id));
      if (currentShotId === id) {
        setCurrentShotId(null);
        setScreen('camera');
      }
    },
    [currentShotId],
  );

  const currentShot = currentShotId ? shots.find((s) => s.id === currentShotId) ?? null : null;
  const parentShot =
    currentShot?.parentShotId
      ? shots.find((s) => s.id === currentShot.parentShotId) ?? null
      : null;

  return (
    <>
      {screen === 'camera' ? (
        <CameraView
          active={screen === 'camera'}
          mode={mode}
          settings={settings}
          historyCount={shots.length}
          retakeContext={retakeContext}
          onModeChange={setMode}
          onToggleGrid={() => handleUpdateSettings({ ...settings, showGrid: !settings.showGrid })}
          onToggleLevel={() =>
            handleUpdateSettings({ ...settings, showLevel: !settings.showLevel })
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenHistory={() => setScreen('history')}
          onDismissRetake={() => setRetakeContext(null)}
          onCaptureReady={(payload, tilt) => void handleCaptureReady(payload, tilt)}
        />
      ) : null}

      {screen === 'analysis' && currentShot ? (
        <AnalysisView
          shot={currentShot}
          parentShot={parentShot}
          hasGeminiKey={Boolean(settings.geminiApiKey.trim())}
          aiLoading={aiLoading}
          aiError={aiError}
          onBackToCamera={() => setScreen('camera')}
          onRetakeWithTips={handleRetakeWithTips}
          onRunAiAnalysis={(s) => void runAiForShot(s)}
          onOpenSettings={() => setSettingsOpen(true)}
          onCompareWithParent={(before, after) => setComparePair({ before, after })}
        />
      ) : null}

      {screen === 'history' ? (
        <HistoryView
          shots={shots}
          onClose={() => setScreen(currentShot ? 'analysis' : 'camera')}
          onSelectShot={(shot) => {
            setCurrentShotId(shot.id);
            setAiError(null);
            setScreen('analysis');
          }}
          onDeleteShot={(id) => void handleDeleteShot(id)}
          onCompareShots={(before, after) => setComparePair({ before, after })}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsModal
          settings={settings}
          onUpdate={handleUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {comparePair ? (
        <CompareModal
          beforeShot={comparePair.before}
          afterShot={comparePair.after}
          onClose={() => setComparePair(null)}
        />
      ) : null}
    </>
  );
};

export default App;
