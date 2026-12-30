export type PhotoMode = 'auto' | 'portrait' | 'landscape' | 'food' | 'architecture';

export type MetricKey = 'composition' | 'exposure' | 'sharpness' | 'color' | 'horizon';

export type TipPriority = 'high' | 'medium' | 'low';

export interface PhotoModeInfo {
  id: PhotoMode;
  label: string;
  shortDesc: string;
}

export const PHOTO_MODES: PhotoModeInfo[] = [
  { id: 'auto', label: 'Auto', shortDesc: 'Equilibrio generale per ogni scena' },
  { id: 'portrait', label: 'Ritratto', shortDesc: 'Fuoco sul soggetto e luce morbida' },
  { id: 'landscape', label: 'Paesaggio', shortDesc: 'Orizzonte dritto e gamma dinamica' },
  { id: 'food', label: 'Cibo', shortDesc: 'Colori vivi, nitidezza e inquadratura pulita' },
  { id: 'architecture', label: 'Architettura', shortDesc: 'Linee dritte, simmetria e geometrie' },
];

export interface MetricResult {
  key: MetricKey;
  label: string;
  score: number; // 0.0 - 10.0
  status: 'good' | 'warn' | 'bad';
  summary: string;
}

export interface CoachingTip {
  id: string;
  metric: MetricKey | 'aesthetics' | 'stability';
  priority: TipPriority;
  shortLiveHint: string;
  problem: string;
  whyItMatters: string;
  howToFix: string;
}

export interface SubjectBox {
  minX: number; // 0..1 normalized
  maxX: number; // 0..1 normalized
  minY: number; // 0..1 normalized
  maxY: number; // 0..1 normalized
}

export interface LocalDiagnostics {
  clutterLevel: 'low' | 'medium' | 'high';
  subjectDetected: boolean;
  noiseLevel: 'low' | 'medium' | 'high';
  lightingQuality: string;
  perspectiveSkewDegrees: number;
}

export interface LocalAnalysisResult {
  overallScore: number; // 0.0 - 10.0
  verdict: string;
  mode: PhotoMode;
  metrics: Record<MetricKey, MetricResult>;
  histogram: number[]; // 32 normalized bins (0..1)
  focalPoint: { x: number; y: number }; // 0..1 normalized
  subjectBox?: SubjectBox;
  tiltDegrees: number;
  tiltSource: 'gyro' | 'visual';
  horizonVerified?: boolean;
  stabilityScore: number; // 0..1
  isSweetSpot: boolean;
  strengths: string[];
  tips: CoachingTip[];
  diagnostics?: LocalDiagnostics;
}

export interface AiCategoryScore {
  score: number; // 1.0 - 10.0
  note: string;
}

export interface AiIssue {
  problem: string;
  whyItMatters: string;
  howToFix: string;
  priority: TipPriority;
}

export interface AiAnalysisResult {
  modelUsed: string;
  aiScore: number; // 1.0 - 10.0
  verdict: string;
  subjectDetected: string;
  summary: string;
  categories: {
    composition: AiCategoryScore;
    lighting: AiCategoryScore;
    sharpness: AiCategoryScore;
    aesthetics: AiCategoryScore;
    storytelling: AiCategoryScore;
  };
  strengths: string[];
  issues: AiIssue[];
  nextShotChecklist: string[];
}

export interface AnalyzedShot {
  id: string;
  createdAt: number;
  mode: PhotoMode;
  imageDataUrl: string;
  thumbnailDataUrl: string;
  width: number;
  height: number;
  localAnalysis: LocalAnalysisResult;
  aiAnalysis?: AiAnalysisResult;
  finalScore: number;
  parentShotId?: string; // Links "After" retake to "Before" shot
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  autoRunAiOnCapture: boolean;
  showGrid: boolean;
  showLevel: boolean;
  liveCoachingEnabled: boolean;
  hapticFeedback: boolean;
}

export interface RetakeContext {
  parentShotId: string;
  parentScore: number;
  reminders: string[];
}
