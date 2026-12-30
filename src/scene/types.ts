import type { DepthMap } from '../ai/depth';
import type { Face, Point } from '../ai/faces';
import type { AttributeKey, SceneGuess } from '../ai/sceneEncoder';

/** Tutte le posizioni sono 0..1 sulla foto, con y verso il basso. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SubjectSource = 'tap' | 'face' | 'gaze';

export interface Subject {
  source: SubjectSource;
  box: Box;
  /** Punto che attira di piu' lo sguardo dentro il soggetto. */
  focus: Point;
  /** Quota di foto occupata. */
  area: number;
  /** 0 = nessun soggetto riconoscibile, 1 = soggetto evidente. */
  clarity: number;
  /** Maschera sulla griglia `rows` x `cols`, valori 0/1. */
  mask: Uint8Array;
  rows: number;
  cols: number;
  /** Vicinanza mediana del soggetto e di cio' che gli sta attorno (0..1). */
  near: number;
  surroundNear: number;
  /** 0 = attaccato allo sfondo, 1 = molto distaccato. */
  separation: number;
}

export interface Planes {
  /** Quote di foto per distanza relativa: entro 2 volte il punto piu' vicino, fino a 6, oltre. */
  near: number;
  middle: number;
  far: number;
  /** Quota di foto occupata dal cielo (zona lontanissima che tocca il bordo alto). */
  sky: number;
  /** 0 = tutto alla stessa distanza, 1 = profondita' piena. */
  spread: number;
  /** La scena e' una superficie quasi piatta ripresa di fronte. */
  frontalWall: boolean;
  /** Terreno riconosciuto: riga dell'orizzonte (0..1, anche fuori foto) e quota di foto coperta. */
  ground: { horizon: number; share: number } | null;
  /** Oggetto vicino che sporge dal terreno nella meta' bassa. */
  foreground: Box | null;
  /** Direzione in cui una parete si allontana: -1 verso sinistra, +1 verso destra, 0 nessuna. */
  recession: number;
}

export interface FaceLight {
  /** Lato piu' chiaro del volto nella foto. */
  brightSide: 'left' | 'right';
  /** Rapporto di luminanza fra i due lati (1 = uniforme). */
  ratio: number;
  /** Occhi molto piu' scuri delle guance: luce dall'alto. */
  darkEyes: boolean;
  /** Chiarezza media della pelle, L* 0..100. */
  level: number;
}

export interface LightReading {
  /** Direzione da cui arriva la luce sul soggetto: x>0 da destra, y<0 dall'alto, z>0 dalla fotocamera. */
  direction: { x: number; y: number; z: number } | null;
  /** Quanto la luce disegna i volumi: 0 = piatta, 1 = molto modellata. */
  modelling: number;
  face: FaceLight | null;
  /** Chiarezza media L* del soggetto e di cio' che gli sta attorno. */
  subjectL: number;
  surroundL: number;
  meanL: number;
  /** Quota di pixel senza dettaglio nelle luci e nelle ombre. */
  clippedHigh: number;
  clippedLow: number;
  /** Differenza fra le zone chiare e scure (L* al 95 e 5 percentile). */
  contrast: number;
  /** Zona luminosa piu' vistosa fuori dal soggetto. */
  hotspot: { center: Point; area: number; L: number } | null;
  /** Temperatura: b* medio delle zone chiare (positivo = calda). */
  warmth: number;
  /** Cielo inquadrato: chiarezza, saturazione e quanto e' mosso (nuvole, sfumature). */
  sky: { L: number; chroma: number; texture: number } | null;
}

export interface Segment {
  a: Point;
  b: Point;
  /** Lunghezza rispetto alla diagonale. */
  length: number;
  /** Gradi rispetto all'orizzontale, -90..90 (positivo = scende verso destra). */
  angle: number;
}

export interface LineReading {
  segments: Segment[];
  /** Punto verso cui convergono le linee oblique, con quota (0..1) di linee che lo sostengono. */
  vanishing: { point: Point; support: number; count: number } | null;
  /** Linea quasi orizzontale lunga: altezza e inclinazione in gradi (positiva = scende a destra). */
  horizon: { y: number; angle: number; length: number } | null;
  /** Verticale marcata che tocca la testa del soggetto dall'alto. */
  headPole: number | null;
  /** Convergenza delle verticali in gradi (positivo = edifici che si chiudono in alto). */
  keystone: number;
  /** Quanto la scena e' simmetrica (0..1) e attorno a quale asse x. */
  symmetry: { axis: number; strength: number };
}

export interface ColorReading {
  /** Differenza di colore (Delta E) fra soggetto e sfondo vicino. */
  subjectContrast: number;
  /** Saturazione media (croma Lab). */
  chroma: number;
  /** Macchia molto satura fuori dal soggetto che ruba l'attenzione. */
  distraction: { center: Point; area: number; hue: 'rosso' | 'giallo' | 'verde' | 'blu' } | null;
}

/** Dati dei sensori del telefono; mancano per le foto caricate dalla galleria. */
export interface PhonePose {
  /** Gradi di inclinazione verso il basso dell'obiettivo (90 = guarda il pavimento). */
  pitch: number;
  roll: number;
}

export interface SceneReading {
  aspect: number; // larghezza / altezza
  subject: Subject | null;
  planes: Planes;
  light: LightReading;
  lines: LineReading;
  color: ColorReading;
  faces: Face[];
  guess: SceneGuess;
  attributes: Record<AttributeKey, number>;
  pose: PhonePose | null;
  depth: DepthMap;
}
