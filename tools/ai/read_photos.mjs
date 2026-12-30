// Voto e consigli dell'app su una cartella di foto, dal PC e senza telefono.
// Uso: node tools/ai/read_photos.mjs <python con Pillow> <cartella> [quante]
import { readdirSync } from 'node:fs';
import { createRunner, loadPositions, photos, source } from './node_runner.mjs';

const [python, folder, limit = '20'] = process.argv.slice(2);
if (!folder) {
  console.log('Uso: node tools/ai/read_photos.mjs <python con Pillow> <cartella> [quante]');
  process.exit(1);
}
const { fitWithin, resizePixels } = await source('ai/pixels.ts');
const { runDepth, runFaces, runJudgeWithGaze, runScene } = await source('ai/runner.ts');
const { describeScene, joinFeatures, rateAttributes, toneOf } = await source('ai/sceneEncoder.ts');
const { beautyScore } = await source('ai/judge/score.ts');
const { readScene } = await source('scene/read.ts');
const { reviewAdvice } = await source('coach/advise.ts');

const runner = await createRunner(4);
const positions = await loadPositions();
const names = readdirSync(folder).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)).slice(0, Number(limit));

for await (const { name, image } of photos(python, folder, names)) {
  const { width, height } = fitWithin(image.width, image.height, 448);
  const small = resizePixels(image, width, height);
  const judged = await runJudgeWithGaze(runner, positions, small);
  const clip = await runScene(runner, small);
  const features = joinFeatures(judged.features, clip);
  const scene = readScene({
    image: small, gaze: judged.gaze, depth: await runDepth(runner, small, 336), faces: await runFaces(runner, image, 640),
    guess: describeScene(clip, toneOf(small)), attributes: rateAttributes(features), pose: null, tap: null,
  });
  // Voto del mirino: quello dello scatto usa in piu' una lettura a 1024 px e i difetti tecnici.
  const { score, percentile } = beautyScore({ variant: 'live448', raw: judged.raw, features });
  console.log(`\n${name}\n  ${score.toFixed(1)}  meglio di ${Math.round(percentile)} foto su 100  (${scene.guess.topScene}, ${scene.guess.topLight ?? 'luce incerta'})`);
  for (const advice of reviewAdvice(scene)) console.log(`  ${advice.idea ? 'spunto' : 'correzione'}: ${advice.hint} [${advice.seen.join('; ')}]`);
}
process.exit(0);
