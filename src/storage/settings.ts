import type { AppSettings } from '../types/analysis';
import { DEFAULT_GEMINI_MODELS } from '../services/geminiAnalyzer';

const SETTINGS_STORAGE_KEY = 'scattocoach_settings_v1';

export function getDefaultSettings(): AppSettings {
  const envKey =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY
      ? String(import.meta.env.VITE_GEMINI_API_KEY)
      : '';

  return {
    geminiApiKey: envKey,
    geminiModel: DEFAULT_GEMINI_MODELS[0],
    autoRunAiOnCapture: false,
    showGrid: true,
    showLevel: true,
    liveCoachingEnabled: true,
    hapticFeedback: true,
  };
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...defaults,
      ...parsed,
      geminiApiKey:
        typeof parsed.geminiApiKey === 'string' && parsed.geminiApiKey.trim().length > 0
          ? parsed.geminiApiKey
          : defaults.geminiApiKey,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in restricted private modes
  }
}
