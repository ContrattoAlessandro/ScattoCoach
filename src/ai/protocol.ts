import type { Advice } from '../coach/techniques';
import type { EditPlan, EditRecipe } from '../edit/types';
import type { Box, PhonePose, SceneReading } from '../scene/types';
import type { Crop } from '../camera/framing';
import type { Face, Point } from './faces';
import type { BeautyScore } from './judge/score';
import type { ModelKey } from './runner';
import type { DeviceInfo, EngineTiming } from './runtime';
import type { AttributeKey, LightKind, SceneKind } from './sceneEncoder';

/** Come trasformare i pixel della fotocamera in cio' che si vede sul mirino, poi raddrizzarlo. */
export interface FrameGeometry {
  crop: Crop | null;
  mirror: boolean;
  quarter: 0 | 90 | -90 | 180;
}

export interface LiveRequest {
  frame: ImageBitmap;
  geometry: FrameGeometry;
  pose: PhonePose | null;
  /** Punto toccato, gia' nelle coordinate dell'immagine raddrizzata. */
  tap: Point | null;
  /** Rotazione del telefono in gradi al secondo. */
  spin: number | null;
  at: number;
  coach: boolean;
  ghost: boolean;
}

/** Inquadratura migliore trovata dentro quella attuale. */
export interface GhostFrame {
  box: Box;
  /** Punti di voto guadagnati secondo il giudice. */
  gain: number;
}

export interface LiveResult {
  moving: boolean;
  score: number | null;
  percentile: number | null;
  /** Il voto non e' ancora del giudice completo (telefono senza GPU). */
  estimated: boolean;
  tip: Advice | null;
  scene: { kind: SceneKind; light: LightKind | null } | null;
  faces: Face[];
  subject: Box | null;
  ghost: GhostFrame | null;
  ready: boolean; // voto alto e nulla da correggere
  elapsed: number;
}

export interface TechnicalFlaw {
  id: 'blur' | 'blown' | 'dark';
  label: string;
  detail: string;
  /** Punti tolti al voto. */
  penalty: number;
}

export interface Review {
  score: number;
  percentile: number;
  /** Voto estetico prima dei difetti tecnici. */
  beauty: number;
  flaws: TechnicalFlaw[];
  attributes: Record<AttributeKey, number>;
  advice: Advice[];
  strengths: string[];
  kind: SceneKind;
  light: LightKind | null;
  /** Riassunto leggibile di cio' che l'app ha capito della scena. */
  facts: SceneFacts;
  histogram: number[];
  /** Mappa dei piani per la vista vicino/medio/lontano: 0..255, 255 = vicino. */
  planes: { width: number; height: number; data: Uint8Array };
  engine: 'giudice' | 'stima';
}

export interface SceneFacts {
  near: number;
  middle: number;
  far: number;
  separation: number | null;
  /** Direzione della luce sul soggetto, in parole. */
  lightFrom: string | null;
  pitch: number | null;
  /** Vero se l'inclinazione viene dai sensori: ricavata dalla foto e' solo una stima. */
  pitchMeasured?: boolean;
  faces: number;
}

export interface Developed {
  photo: Blob;
  thumbnail: Blob;
  width: number;
  height: number;
  /** La foto e' identica alla sorgente: si puo' conservare il file originale. */
  untouched: boolean;
}

export type Phase = 'checking' | 'consent' | 'loading' | 'ready' | 'failed';

export interface EngineStatus {
  phase: Phase;
  device: DeviceInfo | null;
  /** Byte da scaricare al primo avvio (0 = gia' sul telefono). */
  missing: number;
  /** 0..1 */
  progress: number;
  /** Modelli gia' utilizzabili. */
  loaded: ModelKey[];
  /** La GPU ha sbagliato l'autotest: l'app e' passata a una modalita' piu' lenta ma affidabile. */
  fallback: 'full-precision' | 'cpu' | null;
  error: string | null;
}

export interface Diagnostics {
  device: DeviceInfo;
  timings: Partial<Record<ModelKey, EngineTiming>>;
  liveSide: number;
  cycle: number;
}

/** Metodi del worker: argomenti e risultato. */
export interface WorkerMethods {
  check(options: { forceCpu: boolean }): EngineStatus;
  load(): void;
  live(request: LiveRequest): LiveResult;
  resetLive(): void;
  develop(args: { source: Blob | ImageBitmap; geometry: FrameGeometry; maxSide?: number }): Developed;
  review(args: { photo: Blob; pose: PhonePose | null; tap: Point | null }): Review;
  plan(args: { photo: Blob; pose: PhonePose | null; tap: Point | null }): EditPlan;
  preview(args: { recipe: EditRecipe; maxSide: number }): ImageBitmap;
  score(args: { recipe: EditRecipe }): BeautyScore;
  exportEdit(args: { photo: Blob; recipe: EditRecipe }): Developed;
  diagnostics(): Diagnostics | null;
}

export type WorkerRequest = {
  [M in keyof WorkerMethods]: { id: number; method: M; args: Parameters<WorkerMethods[M]>[0] };
}[keyof WorkerMethods];

export type WorkerReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
  | { event: 'status'; status: EngineStatus }
  | { event: 'planProgress'; done: number; total: number; label: string };

export type { SceneReading };
