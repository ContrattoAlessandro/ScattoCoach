import type { DepthMap } from '../ai/depth';
import { trustFaces, type Face, type Point } from '../ai/faces';
import type { Pixels } from '../ai/pixels';
import type { JudgeGaze } from '../ai/runner';
import type { AttributeKey, SceneGuess } from '../ai/sceneEncoder';
import { readColor, readLight } from './light';
import { readLines } from './lines';
import { readPlanes } from './planes';
import { grayscale, labGrid } from './raster';
import { findSubject } from './subject';
import type { PhonePose, SceneReading } from './types';

export interface SceneInput {
  /** La stessa immagine data al giudice (lato lungo 336-448). */
  image: Pixels;
  gaze: JudgeGaze;
  depth: DepthMap;
  faces: Face[];
  guess: SceneGuess;
  attributes: Record<AttributeKey, number>;
  pose: PhonePose | null;
  tap: Point | null;
}

/** Mette insieme tutto cio' che l'app capisce della scena: e' l'unico ingresso del coach. */
export function readScene(input: SceneInput): SceneReading {
  const { image, gaze, depth, guess } = input;
  const people = guess.scene.person + guess.scene.child + guess.scene.group;
  const faces = trustFaces(input.faces, people);
  const subject = findSubject({ gaze, depth, faces, people, tap: input.tap });
  const grid = labGrid(image, gaze.rows, gaze.cols);
  const mainFace = subject?.source === 'gaze' ? undefined : faces[0];
  return {
    aspect: image.width / image.height,
    subject,
    planes: readPlanes(depth),
    light: readLight(image, depth, grid, subject, mainFace),
    lines: readLines(grayscale(image), image.width, image.height, faces[0]),
    color: readColor(grid, subject),
    faces,
    guess,
    attributes: input.attributes,
    pose: input.pose,
    depth,
  };
}
