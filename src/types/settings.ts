export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  /** Chiede il secondo parere a Gemini dopo ogni foto. */
  autoRunAiOnCapture: boolean;
  showGrid: boolean;
  showLevel: boolean;
  liveCoachingEnabled: boolean;
  /** Cornice gialla con l'inquadratura che il giudice preferisce. */
  showGhost: boolean;
  hapticFeedback: boolean;
  /** Usa solo il processore, per i telefoni con problemi alla GPU. */
  compatibility: boolean;
}
