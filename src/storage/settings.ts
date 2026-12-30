import { DEFAULT_GEMINI_MODELS, RETIRED_GEMINI_MODELS } from '../services/geminiAnalyzer';
import type { AppSettings } from '../types/settings';

const KEY = 'scattocoach_settings_v1';

export function getDefaultSettings(): AppSettings {
  return {
    // Comoda in locale; in una versione pubblicata la chiave sarebbe leggibile da chiunque (vedi README).
    geminiApiKey: String(import.meta.env.VITE_GEMINI_API_KEY ?? ''),
    geminiModel: DEFAULT_GEMINI_MODELS[0],
    autoRunAiOnCapture: false,
    showGrid: true,
    showLevel: true,
    liveCoachingEnabled: true,
    showGhost: true,
    hapticFeedback: true,
    compatibility: false,
  };
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<AppSettings>;
    const settings = { ...defaults, ...stored };
    if (!settings.geminiApiKey?.trim()) settings.geminiApiKey = defaults.geminiApiKey;
    if (!settings.geminiModel || RETIRED_GEMINI_MODELS.includes(settings.geminiModel)) settings.geminiModel = defaults.geminiModel;
    return settings;
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // navigazione privata: le preferenze valgono solo per questa sessione
  }
}
