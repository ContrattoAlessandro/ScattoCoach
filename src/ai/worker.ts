/// <reference lib="webworker" />
import { MotionGate, motionFrame } from '../camera/motion';
import { findStrengths, rankAdvice, reviewAdvice, LIVE_THRESHOLD } from '../coach/advise';
import { buildContext } from '../coach/context';
import { ideasFor } from '../coach/ideas';
import { ScoreHolder, TipHolder } from '../coach/live';
import { cropCandidates, planEdits } from '../edit/auto';
import { editMapsFor } from '../edit/prepare';
import { renderEdit, type EditMaps } from '../edit/render';
import type { EditPlan } from '../edit/types';
import { readScene } from '../scene/read';
import type { Box, PhonePose, SceneReading } from '../scene/types';
import type { DepthMap } from './depth';
import { halvesToFloats } from './half';
import type { Face, Point } from './faces';
import { PositionTable } from './judge/charmTokenizer';
import { beautyScore, estimateScore, type BeautyScore, type ScoreVariant } from './judge/score';
import { DownloadError, fetchStored } from './modelStore';
import type { Pixels } from './pixels';
import { resizePixels } from './pixels';
import type { Diagnostics, EngineStatus, GhostFrame, LiveRequest, LiveResult, Review, SceneFacts, WorkerMethods, WorkerReply, WorkerRequest } from './protocol';
import { decodePhoto, drawUpright, encodeJpeg, readPixels, shrink, toCanvas } from './raster';
import { runDepth, runFaces, runJudge, runJudgeWithGaze, runScene, type JudgeGaze } from './runner';
import { fingerprint, matches } from './selfTest';
import { bytesToDownload, detectDevice, Engine, modelFile, requiredFiles, type DeviceInfo } from './runtime';
import { ATTRIBUTE_KEYS, describeScene, joinFeatures, rateAttributes, toneOf, type AttributeKey, type SceneGuess } from './sceneEncoder';
import { findFlaws } from './technical';

declare const self: DedicatedWorkerGlobalScope;

const REVIEW_SIDE = 1024;
const JUDGE_SIDE = 448;
const THUMB_SIDE = 420;

let status: EngineStatus = { phase: 'checking', device: null, missing: 0, progress: 0, loaded: [], fallback: null, error: null };
let engine: Engine | null = null;
let positions: PositionTable | null = null;

const reply = (message: WorkerReply, transfer: Transferable[] = []) => self.postMessage(message, transfer);
function setStatus(change: Partial<EngineStatus>): void {
  status = { ...status, ...change };
  reply({ event: 'status', status });
}

/* ---------- Avvio ---------- */

async function check({ forceCpu }: { forceCpu: boolean }): Promise<EngineStatus> {
  if (status.phase === 'ready' || status.phase === 'loading') return status;
  const device = await detectDevice(forceCpu);
  const missing = await bytesToDownload(device);
  setStatus({ phase: 'consent', device, missing, error: null });
  return status;
}

/** Configurazioni da provare in ordine: la piu' veloce, poi quelle via via piu' prudenti. */
function candidates(device: DeviceInfo): { device: DeviceInfo; fallback: EngineStatus['fallback'] }[] {
  const cpu: DeviceInfo = { backend: 'cpu', half: false, name: 'processore' };
  if (device.backend === 'cpu') return [{ device, fallback: null }];
  return [
    { device, fallback: null },
    ...(device.half ? [{ device: { ...device, half: false }, fallback: 'full-precision' as const }] : []),
    { device: cpu, fallback: 'cpu' },
  ];
}

async function load(): Promise<void> {
  if (status.phase === 'ready' || status.phase === 'loading') return;
  const preferred = status.device ?? (await detectDevice());
  setStatus({ phase: 'loading', device: preferred, progress: 0, loaded: [], fallback: null, error: null });
  let problem: unknown = null;
  for (const { device, fallback } of candidates(preferred)) {
    try {
      setStatus({ device, fallback, loaded: [] });
      await open(device);
      if (await trustworthy()) {
        setStatus({ phase: 'ready', progress: 1, missing: 0 });
        return;
      }
      problem = new Error('Autotest non superato');
    } catch (error) {
      problem = error;
      // Senza rete non serve cambiare configurazione: mancano i file.
      if (error instanceof DownloadError) break;
    }
    await engine?.release().catch(() => undefined);
    engine = null;
  }
  setStatus({ phase: 'failed', error: describeError(problem), loaded: [] });
  throw problem;
}

async function open(device: DeviceInfo): Promise<void> {
  const total = requiredFiles(device).reduce((sum, f) => sum + f.bytes, 0);
  const received = new Map<string, number>();
  let shown = -1;
  const track = (key: string) => (bytes: number) => {
    received.set(key, bytes);
    const progress = [...received.values()].reduce((a, b) => a + b, 0) / total;
    if (progress - shown >= 0.01 || progress >= 1) {
      shown = progress;
      setStatus({ progress: Math.min(1, progress) });
    }
  };
  // Tutto in parallelo sulla rete; le sessioni si aprono nell'ordine in cui servono.
  const files = {
    positions: fetchStored(modelFile('positions'), track('positions')),
    judge: fetchStored(modelFile('judge'), track('judge')),
    scene: fetchStored(modelFile('scene'), track('scene')),
    faces: fetchStored(modelFile('faces'), track('faces')),
    depth: fetchStored(modelFile('depth'), track('depth')),
  };
  for (const file of Object.values(files)) file.catch(() => undefined);
  engine = await Engine.create(device, track('runtime'));
  positions = new PositionTable(halvesToFloats(await files.positions));
  for (const key of ['judge', 'scene', 'faces', 'depth'] as const) {
    await engine.load(key, await files[key]);
    setStatus({ loaded: [...status.loaded, key] });
  }
}

/**
 * Confronta le risposte con quelle calcolate sul PC: alcune GPU di telefoni sbagliano senza dirlo.
 * Serve anche a preparare i programmi della GPU, cosi' il primo fotogramma non aspetta.
 */
async function trustworthy(): Promise<boolean> {
  const { engine: ai, positions: table } = ready();
  const good = matches(await fingerprint(ai, table));
  if (good && ai.device.backend === 'webgpu') {
    const blank: Pixels = { width: 336, height: 448, data: new Uint8ClampedArray(336 * 448 * 4).fill(128) };
    await runJudgeWithGaze(ai, table, blank);
    await runDepth(ai, blank, live.depthSide);
  }
  return good;
}

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

function ready(): { engine: Engine; positions: PositionTable } {
  if (!engine || !positions) throw new Error('Motore non ancora pronto');
  return { engine, positions };
}

/* ---------- Mirino ---------- */

const live = {
  gate: new MotionGate(),
  tips: new TipHolder(),
  score: new ScoreHolder(),
  side: 448 as 336 | 448,
  depthSide: 280,
  cycle: 0,
  steady: 0,
  sinceCoach: Infinity,
  clip: null as Float32Array | null,
  guess: null as SceneGuess | null,
  gaze: null as JudgeGaze | null,
  reading: null as SceneReading | null,
  faces: [] as Face[],
  percentile: null as number | null,
  ghost: null as GhostFrame | null,
  ghostQueue: [] as { box: Box; score?: number }[],
  lastCoachAt: 0,
};

function resetLive(): void {
  live.gate.reset();
  live.tips.reset();
  live.score.reset();
  live.steady = 0;
  live.sinceCoach = Infinity;
  live.reading = null;
  live.faces = [];
  live.percentile = null;
  live.ghost = null;
  live.ghostQueue = [];
}

const variantFor = (side: number): ScoreVariant => (side > 392 ? 'live448' : 'live336');

/** Riduce il lavoro se il telefono fatica, lo ripristina quando respira. */
function adapt(judgeTime: number): void {
  if (live.side === 448 && judgeTime > 420) live.side = 336;
  else if (live.side === 336 && judgeTime < 120) live.side = 448;
  live.depthSide = judgeTime > 420 ? 224 : 280;
}

async function handleLive(request: LiveRequest): Promise<LiveResult> {
  const started = performance.now();
  const { engine: ai, positions: table } = ready();
  const gpu = ai.device.backend === 'webgpu';
  const canvas = drawUpright(request.frame, request.geometry, live.side * 2);
  request.frame.close();
  const large = readPixels(canvas);
  const motion = live.gate.update(motionFrame(large, request.at), request.spin);
  const result = (moving: boolean): LiveResult => {
    const tip = live.tips.current;
    const score = live.score.value;
    return {
      moving,
      score,
      percentile: live.percentile,
      estimated: !gpu,
      tip,
      scene: live.reading ? { kind: buildContext(live.reading).kind, light: live.reading.guess.topLight } : live.guess ? { kind: live.guess.topScene, light: live.guess.topLight } : null,
      faces: live.faces,
      subject: live.reading?.subject && live.reading.subject.clarity > 0.45 ? live.reading.subject.box : null,
      ghost: moving ? null : live.ghost,
      ready: !moving && score !== null && score >= 7.2 && (!tip || tip.idea === true || tip.strength < LIVE_THRESHOLD),
      elapsed: performance.now() - started,
    };
  };

  if (motion.moving) {
    // Mentre si ricompone il voto resta fermo: ne' penalita' ne' numeri che ballano.
    live.steady = 0;
    live.ghost = null;
    live.ghostQueue = [];
    return result(true);
  }
  if (motion.settled) {
    live.score.recompose();
    live.tips.recompose();
    live.sinceCoach = Infinity;
  }
  live.steady++;
  live.cycle++;

  const small = shrink(large, live.side);
  const judgeNow = gpu ? ai.has('judge') : false;
  if (ai.has('scene')) {
    live.clip = await runScene(ai, small);
    live.guess = describeScene(live.clip, toneOf(small));
  }
  if (judgeNow && live.clip) {
    const judged = await runJudgeWithGaze(ai, table, small);
    live.gaze = judged.gaze;
    const features = joinFeatures(judged.features, live.clip);
    const beauty = beautyScore({ variant: variantFor(live.side), raw: judged.raw, features });
    live.score.add(beauty.score);
    live.percentile = beauty.percentile;
    if (ai.timings.judge && ai.timings.judge.runs > 3) adapt(ai.timings.judge.average);
    if (request.coach) await coachLive(request, small, large, judged.gaze, rateAttributes(features));
  } else if (live.clip) {
    const beauty = estimateScore(live.clip);
    live.score.add(beauty.score);
    live.percentile = beauty.percentile;
    // Senza GPU la lettura completa costa secondi: solo da fermi e di rado.
    if (request.coach && ai.has('judge') && ai.has('depth') && live.steady >= 2 && request.at - live.lastCoachAt > 5000) {
      const calm = shrink(large, 336);
      const judged = await runJudgeWithGaze(ai, table, calm);
      await coachLive(request, calm, large, judged.gaze, rateAttributes(joinFeatures(judged.features, live.clip)));
    }
  }
  if (gpu && request.ghost && live.steady >= 3) await searchGhost(ai, table, large);
  return result(false);
}

/** Lettura completa della scena: subito dopo essersi fermati, poi ogni due secondi circa. */
async function coachLive(request: LiveRequest, small: Pixels, large: Pixels, gaze: JudgeGaze, attributes: Record<AttributeKey, number>): Promise<void> {
  const { engine: ai } = ready();
  if (!ai.has('depth') || !ai.has('faces') || !live.guess) return;
  if (request.at - live.lastCoachAt < 1700 && live.sinceCoach !== Infinity) {
    live.faces = await runFaces(ai, small, 320);
    return;
  }
  live.faces = await runFaces(ai, large, 384);
  live.lastCoachAt = request.at;
  live.sinceCoach = 0;
  const depth = await runDepth(ai, small, live.depthSide);
  live.reading = readScene({ image: small, gaze, depth, faces: live.faces, guess: live.guess, attributes, pose: request.pose, tap: request.tap });
  live.faces = live.reading.faces;
  live.tips.update(rankAdvice(live.reading), ideasFor(buildContext(live.reading)), request.at);
}

/** Prova a rate altre inquadrature dentro quella attuale: due per ciclo, senza bloccare il mirino. */
async function searchGhost(ai: Engine, table: PositionTable, large: Pixels): Promise<void> {
  if (!live.reading || live.ghost) return;
  if (live.ghostQueue.length === 0) {
    const ratio = live.reading.aspect;
    live.ghostQueue = [
      { box: { x: 0, y: 0, width: 1, height: 1 } },
      ...cropCandidates(live.reading, 40).filter((c) => c.label === 'originale' && c.box.width < 0.93 && ratio > 0).slice(0, 7).map((c) => ({ box: c.box })),
    ];
    if (live.ghostQueue.length < 3) return;
  }
  const waiting = live.ghostQueue.filter((g) => g.score === undefined).slice(0, 2);
  if (waiting.length === 0) return;
  const side = 336;
  const size = { width: Math.round(large.width > large.height ? side : (side * large.width) / large.height), height: Math.round(large.width > large.height ? (side * large.height) / large.width : side) };
  const images = waiting.map(({ box }) =>
    resizePixels(large, size.width, size.height, { x: box.x * large.width, y: box.y * large.height, width: box.width * large.width, height: box.height * large.height }),
  );
  const judged = await runJudge(ai, table, images);
  for (let i = 0; i < waiting.length; i++) {
    const clip = await runScene(ai, images[i]);
    waiting[i].score = beautyScore({ variant: 'live336', raw: judged[i].raw, features: joinFeatures(judged[i].features, clip) }).score;
  }
  if (live.ghostQueue.every((g) => g.score !== undefined)) {
    const [whole, ...rest] = live.ghostQueue;
    const top = rest.reduce((a, b) => (b.score! > a.score! ? b : a));
    const gain = top.score! - whole.score!;
    // Solo un miglioramento netto merita il mirino: su 75 foto gia' composte bene capita 5 volte.
    live.ghost = gain >= 0.3 ? { box: top.box, gain } : null;
  }
}

/* ---------- Dopo lo scatto ---------- */

const develop: AsyncMethod<'develop'> = async ({ source, geometry, maxSide }) => {
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  try {
    const canvas = drawUpright(bitmap, geometry, maxSide ?? Infinity);
    const small = drawUpright(bitmap, geometry, THUMB_SIDE);
    const [photo, thumbnail] = await Promise.all([encodeJpeg(canvas, 0.93), encodeJpeg(small, 0.82)]);
    const untouched = !geometry.crop && !geometry.mirror && geometry.quarter === 0 && canvas.width === bitmap.width;
    return { photo, thumbnail, width: canvas.width, height: canvas.height, untouched };
  } finally {
    bitmap.close();
  }
};

interface Studied {
  photo: Blob;
  image: Pixels; // lato lungo 1024
  scene: SceneReading;
  beauty: BeautyScore;
  engine: Review['engine'];
  maps: EditMaps | null;
  tapKey: string;
}

/** L'ultima foto studiata resta in memoria: serve sia alla scheda sia alle correzioni. */
let studied: Studied | null = null;

async function study(photo: Blob, full: Pixels | null, pose: PhonePose | null, tap: Point | null): Promise<Studied> {
  const tapKey = tap ? `${tap.x.toFixed(3)},${tap.y.toFixed(3)}` : '';
  if (studied && studied.photo.size === photo.size && studied.tapKey === tapKey) {
    const same = await sameBlob(studied.photo, photo);
    if (same) return studied;
  }
  const { engine: ai, positions: table } = ready();
  const image = shrink(full ?? (await decodePhoto(photo)), REVIEW_SIDE);
  const small = shrink(image, JUDGE_SIDE);
  const judged = await runJudgeWithGaze(ai, table, small);
  const clip = await runScene(ai, small);
  const features = joinFeatures(judged.features, clip);
  let beauty = beautyScore({ variant: 'live448', raw: judged.raw, features });
  if (ai.device.backend === 'webgpu') {
    const [whole] = await runJudge(ai, table, [image]);
    beauty = beautyScore({ variant: 'capture', raw: judged.raw, fullRaw: whole.raw, features });
  }
  const depth = await runDepth(ai, small, ai.device.backend === 'webgpu' ? 448 : 280);
  const faces = await runFaces(ai, image, 640);
  const scene = readScene({ image: small, gaze: judged.gaze, depth, faces, guess: describeScene(clip, toneOf(small)), attributes: rateAttributes(features), pose, tap });
  studied = { photo, image, scene, beauty, engine: 'giudice', maps: null, tapKey };
  return studied;
}

async function sameBlob(a: Blob, b: Blob): Promise<boolean> {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  const tail = (blob: Blob) => blob.slice(Math.max(0, Math.floor(blob.size / 2) - 512), Math.floor(blob.size / 2) + 512).arrayBuffer();
  const [x, y] = await Promise.all([tail(a), tail(b)]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  return u.every((value, i) => value === v[i]);
}

function lightInWords(scene: SceneReading): string | null {
  const { face, direction, modelling } = scene.light;
  const { light } = scene.guess;
  if (face) {
    if (face.ratio < 1.16) return 'frontale o diffusa';
    return `laterale, da ${face.brightSide === 'left' ? 'sinistra' : 'destra'}`;
  }
  if (light.backlit > 0.5) return 'da dietro (controluce)';
  if (!direction || modelling < 0.2) return light.overcast > 0.5 ? 'diffusa, cielo coperto' : null;
  if (Math.abs(direction.x) > 0.3) return `da ${direction.x < 0 ? 'sinistra' : 'destra'}`;
  if (direction.y < -0.3) return 'dall’alto';
  return 'frontale';
}

function planesView(depth: DepthMap): Review['planes'] {
  const data = new Uint8Array(depth.data.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(depth.data[i] * 255);
  return { width: depth.width, height: depth.height, data };
}

function histogramOf(image: Pixels): number[] {
  const bins = new Array<number>(32).fill(0);
  for (let p = 0; p < image.data.length; p += 16) {
    const luma = image.data[p] * 0.299 + image.data[p + 1] * 0.587 + image.data[p + 2] * 0.114;
    bins[Math.min(31, luma >> 3)]++;
  }
  const top = Math.max(...bins, 1);
  return bins.map((v) => v / top);
}

const review: AsyncMethod<'review'> = async ({ photo, pose, tap }) => {
  const full = await decodePhoto(photo);
  const { scene, beauty, image, engine: judge } = await study(photo, full, pose, tap);
  const face = scene.faces[0] ?? null;
  const subjectBox = face ?? (scene.subject && scene.subject.clarity > 0.45 ? scene.subject.box : null);
  const flaws = findFlaws({ image: full, subject: subjectBox, face });
  const penalty = flaws.reduce((sum, f) => sum + f.penalty, 0);
  const context = buildContext(scene);
  const facts: SceneFacts = {
    near: scene.planes.near,
    middle: scene.planes.middle,
    far: scene.planes.far,
    separation: scene.subject && scene.subject.clarity > 0.45 ? scene.subject.separation : null,
    lightFrom: lightInWords(scene),
    pitch: context.pitch,
    pitchMeasured: context.pitchSource === 'sensor',
    faces: scene.faces.length,
  };
  return {
    score: Math.max(0.5, beauty.score - penalty),
    percentile: beauty.percentile,
    beauty: beauty.score,
    flaws,
    attributes: Object.fromEntries(ATTRIBUTE_KEYS.map((k) => [k, scene.attributes[k]])) as Record<AttributeKey, number>,
    advice: reviewAdvice(scene),
    strengths: findStrengths(scene),
    kind: context.kind,
    light: scene.guess.topLight,
    facts,
    histogram: histogramOf(image),
    planes: planesView(scene.depth),
    engine: judge,
  };
};

const plan: AsyncMethod<'plan'> = async ({ photo, pose, tap }): Promise<EditPlan> => {
  const { engine: ai, positions: table } = ready();
  const current = await study(photo, null, pose, tap);
  current.maps ??= editMapsFor(current.image, current.scene);
  return planEdits({
    image: current.image,
    maps: current.maps,
    scene: current.scene,
    async evaluate(images) {
      if (ai.device.backend === 'cpu') {
        // Decine di prove col giudice completo richiederebbero minuti: decide la stima leggera.
        const scores: number[] = [];
        for (const image of images) scores.push(estimateScore(await runScene(ai, image)).score);
        return scores;
      }
      const judged = await runJudge(ai, table, images);
      const scores: number[] = [];
      for (let i = 0; i < images.length; i++) {
        const clip = await runScene(ai, images[i]);
        const variant = variantFor(Math.max(images[i].width, images[i].height));
        scores.push(beautyScore({ variant, raw: judged[i].raw, features: joinFeatures(judged[i].features, clip) }).score);
      }
      return scores;
    },
    onProgress: (done, total, label) => reply({ event: 'planProgress', done, total, label }),
  });
};

function openPhoto(): Studied & { maps: EditMaps } {
  if (!studied) throw new Error('Nessuna foto aperta');
  studied.maps ??= editMapsFor(studied.image, studied.scene);
  return studied as Studied & { maps: EditMaps };
}

const preview: AsyncMethod<'preview'> = async ({ recipe, maxSide }) => {
  const { image, maps } = openPhoto();
  return toCanvas(renderEdit(image, maps, recipe, maxSide)).transferToImageBitmap();
};

const score: AsyncMethod<'score'> = async ({ recipe }) => {
  const { engine: ai, positions: table } = ready();
  const { image, maps } = openPhoto();
  const small = renderEdit(image, maps, recipe, JUDGE_SIDE);
  const [judged] = await runJudge(ai, table, [small]);
  return beautyScore({ variant: 'live448', raw: judged.raw, features: joinFeatures(judged.features, await runScene(ai, small)) });
};

const exportEdit: AsyncMethod<'exportEdit'> = async ({ photo, recipe }) => {
  const { maps } = openPhoto();
  const full = await decodePhoto(photo);
  const canvas = toCanvas(renderEdit(full, maps, recipe));
  const bitmap = await createImageBitmap(canvas);
  try {
    const small = drawUpright(bitmap, { crop: null, mirror: false, quarter: 0 }, THUMB_SIDE);
    const [blob, thumbnail] = await Promise.all([encodeJpeg(canvas, 0.94), encodeJpeg(small, 0.82)]);
    return { photo: blob, thumbnail, width: canvas.width, height: canvas.height, untouched: false };
  } finally {
    bitmap.close();
  }
};

const diagnostics = (): Diagnostics | null =>
  engine ? { device: engine.device as DeviceInfo, timings: engine.timings, liveSide: live.side, cycle: live.cycle } : null;

/* ---------- Messaggi ---------- */

type AsyncMethod<M extends keyof WorkerMethods> = (args: Parameters<WorkerMethods[M]>[0]) => Promise<ReturnType<WorkerMethods[M]>>;

async function dispatch(request: WorkerRequest): Promise<{ result: unknown; transfer?: Transferable[] }> {
  switch (request.method) {
    case 'check':
      return { result: await check(request.args) };
    case 'load':
      return { result: await load() };
    case 'live':
      return { result: await handleLive(request.args) };
    case 'resetLive':
      return { result: resetLive() };
    case 'develop':
      return { result: await develop(request.args) };
    case 'review':
      return { result: await review(request.args) };
    case 'plan':
      return { result: await plan(request.args) };
    case 'preview': {
      const bitmap = await preview(request.args);
      return { result: bitmap, transfer: [bitmap] };
    }
    case 'score':
      return { result: await score(request.args) };
    case 'exportEdit':
      return { result: await exportEdit(request.args) };
    case 'diagnostics':
      return { result: diagnostics() };
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    const { result, transfer } = await dispatch(data);
    reply({ id: data.id, ok: true, result }, transfer);
  } catch (error) {
    reply({ id: data.id, ok: false, error: describeError(error) });
  }
};
