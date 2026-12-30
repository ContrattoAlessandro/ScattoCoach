import type { Point } from '../ai/faces';
import type { Review } from '../ai/protocol';
import type { EditAmounts, EditItem } from '../edit/types';
import type { PhonePose } from '../scene/types';

/** Parere facoltativo di Gemini: resta separato, non entra mai nel voto dell'app. */
export interface SecondOpinion {
  model: string;
  /** Voto dato da Gemini, 1-10. */
  score: number;
  verdict: string;
  summary: string;
  strengths: string[];
  techniques: { title: string; why: string; how: string }[];
}

export interface Shot {
  id: string;
  createdAt: number;
  photo: Blob;
  thumbnail: Blob;
  width: number;
  height: number;
  /** Assetto del telefono allo scatto; manca per le foto della galleria. */
  pose: PhonePose | null;
  /** Soggetto indicato con un tocco. */
  tap: Point | null;
  /** null = ancora da valutare (scatti nuovi o fatti con il vecchio motore). */
  review: Review | null;
  opinion?: SecondOpinion;
  /** Scatto che questa foto prova a migliorare. */
  parentShotId?: string;
  /** Copia corretta con "Migliora la foto". */
  edit?: { sourceId: string; items: EditItem[]; amounts: EditAmounts };
}

export interface RetakeContext {
  parentShotId: string;
  parentScore: number;
  /** Consigli da applicare rifacendo la foto. */
  reminders: string[];
}
