// Esegue in Node la stessa catena dell'app (moduli TypeScript + onnxruntime-web su CPU).
// Serve a provare lettura della scena, coach e correzioni su molte foto senza telefono.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

registerHooks({
  resolve(specifier, context, next) {
    const local = /^\.\.?\//.test(specifier);
    if (local && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    // Vite importa i .json senza attributi, Node li pretende.
    return next(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context);
  },
});

/** Importa un modulo di src/, es. source('ai/runner.ts'). */
export const source = (file) => import(pathToFileURL(path.join(ROOT, 'src', file)).href);

export async function createRunner(threads = 4) {
  const ort = await import(pathToFileURL(path.join(ROOT, 'node_modules/onnxruntime-web/dist/ort.node.min.mjs')).href);
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = 'error';
  const { widenModel } = await source('ai/widen.ts');
  const sessions = {};
  const times = {};
  const load = (name) =>
    (sessions[name] ??= ort.InferenceSession.create(widenModel(new Uint8Array(readFileSync(path.join(ROOT, 'public/models', `${name}.onnx`)))), {
      executionProviders: ['wasm'],
    }));
  let queue = Promise.resolve();
  return {
    times,
    run(model, feeds, fetches) {
      const job = queue.then(async () => {
        const session = await load(model);
        const inputs = Object.fromEntries(
          Object.entries(feeds).map(([k, v]) => [k, new ort.Tensor(v.data instanceof BigInt64Array ? 'int64' : 'float32', v.data, v.dims)]),
        );
        const start = performance.now();
        const out = await session.run(inputs, [...fetches]);
        (times[model] ??= []).push(performance.now() - start);
        return Object.fromEntries(fetches.map((k) => [k, { data: out[k].data, dims: out[k].dims }]));
      });
      queue = job.catch(() => {});
      return job;
    },
  };
}

export async function loadPositions() {
  const { halvesToFloats } = await source('ai/half.ts');
  const { PositionTable } = await source('ai/judge/charmTokenizer.ts');
  return new PositionTable(halvesToFloats(new Uint8Array(readFileSync(path.join(ROOT, 'public/models/positions.bin')))));
}

/** Foto decodificate da Pillow (rispettando l'orientamento EXIF), una alla volta. */
export async function* photos(python, folder, names, maxSide = 1024) {
  const child = spawn(python, ['-I', path.join(ROOT, 'tools/ai/decode.py'), folder, String(maxSide)], { stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdin.end(names.join('\n'));
  const iterator = child.stdout[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0);
  const take = async (size) => {
    const parts = [pending];
    let have = pending.length;
    while (have < size) {
      const next = await iterator.next();
      if (next.done) return null;
      parts.push(next.value);
      have += next.value.length;
    }
    const all = Buffer.concat(parts);
    pending = all.subarray(size);
    return all.subarray(0, size);
  };
  for (const name of names) {
    const head = await take(8);
    if (!head) return;
    const [width, height] = [head.readInt32LE(0), head.readInt32LE(4)];
    if (!width) continue;
    yield { name, image: { width, height, data: new Uint8ClampedArray(await take(width * height * 4)) } };
  }
}
