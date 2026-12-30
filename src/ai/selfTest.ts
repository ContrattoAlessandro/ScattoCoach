import type { PositionTable } from './judge/charmTokenizer';
import { createPixels, type Pixels } from './pixels';
import { runDepth, runJudge, runScene, type Runner } from './runner';
// Calcolati dal processore del PC a precisione piena: tools/ai/fingerprint.mjs
import expectedValues from './data/selftest.json';

/** Risposte dei modelli a un'immagine sintetica sempre uguale. */
export interface Fingerprint {
  judge: number;
  scene: number[];
  depth: number[];
}

/** Cielo sfumato, terreno a righe che convergono e una sfera illuminata da sinistra. */
export function testImage(): Pixels {
  const image = createPixels(336, 448);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = (y * image.width + x) * 4;
      const ground = y - 220;
      let [r, g, b] = [110 + y * 0.35, 150 + y * 0.25, 215 - y * 0.1];
      if (ground > 0) {
        const stripe = Math.sin(((x - 168) / (ground + 12)) * 9) > 0 ? 34 : 0;
        [r, g, b] = [92 + stripe + ground * 0.12, 104 + stripe, 58 + stripe * 0.4];
      }
      const dx = (x - 190) / 62;
      const dy = (y - 262) / 62;
      const inside = 1 - dx * dx - dy * dy;
      if (inside > 0) {
        const light = Math.max(0.12, -0.62 * dx - 0.48 * dy + 0.62 * Math.sqrt(inside));
        [r, g, b] = [235 * light + 12, 92 * light + 10, 58 * light + 10];
      }
      image.data[p] = r;
      image.data[p + 1] = g;
      image.data[p + 2] = b;
      image.data[p + 3] = 255;
    }
  }
  return image;
}

export async function fingerprint(runner: Runner, positions: PositionTable): Promise<Fingerprint> {
  const image = testImage();
  const [{ raw }] = await runJudge(runner, positions, [image]);
  const scene = await runScene(runner, image);
  const { data, width, height } = await runDepth(runner, image, 224);
  const at = (x: number, y: number) => data[Math.floor(y * height) * width + Math.floor(x * width)];
  return {
    judge: raw,
    scene: Array.from(scene.subarray(0, 24)),
    depth: [at(0.5, 0.1), at(0.2, 0.55), at(0.56, 0.58), at(0.5, 0.8), at(0.5, 0.97)],
  };
}

/** Alcune GPU sbagliano i conti senza segnalarlo: meglio il processore che un voto a caso. */
export function matches(found: Fingerprint, expected: Fingerprint = expectedValues): boolean {
  const near = (a: readonly number[], b: readonly number[], limit: number) => a.every((v, i) => Math.abs(v - b[i]) <= limit);
  return Math.abs(found.judge - expected.judge) <= 0.08 && near(found.scene, expected.scene, 0.02) && near(found.depth, expected.depth, 0.08);
}
