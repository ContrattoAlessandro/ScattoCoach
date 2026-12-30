// Calcola le risposte di riferimento per l'autotest dei telefoni: node tools/ai/fingerprint.mjs
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunner, loadPositions, source } from './node_runner.mjs';

const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/ai/data/selftest.json');
if (!existsSync(target)) writeFileSync(target, '{"judge":0,"scene":[],"depth":[]}');
const { fingerprint } = await source('ai/selfTest.ts');
const found = await fingerprint(await createRunner(4), await loadPositions());
const round = (v) => Math.round(v * 1e4) / 1e4;
writeFileSync(target, `${JSON.stringify({ judge: round(found.judge), scene: found.scene.map(round), depth: found.depth.map(round) })}\n`);
console.log(found);
process.exit(0);
