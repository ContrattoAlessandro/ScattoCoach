import { describe, expect, it } from 'vitest';
import type { LocalAnalysisResult } from '../../types/analysis';
import { LiveCoachStabilizer } from '../coachStabilizer';

function makeMockResult(
  score: number,
  tipId: string | null,
  priority: 'high' | 'medium' | 'low' = 'medium',
): LocalAnalysisResult {
  const metric = (key: LocalAnalysisResult['metrics']['exposure']['key']) => ({
    key,
    label: key,
    score,
    status: score >= 7.2 ? ('good' as const) : score >= 4.8 ? ('warn' as const) : ('bad' as const),
    summary: '',
  });

  return {
    overallScore: score,
    verdict: 'Test',
    mode: 'auto',
    metrics: {
      composition: metric('composition'),
      exposure: metric('exposure'),
      sharpness: metric('sharpness'),
      color: metric('color'),
      horizon: metric('horizon'),
    },
    histogram: Array(32).fill(0.5),
    focalPoint: { x: 0.5, y: 0.5 },
    tiltDegrees: 0,
    tiltSource: 'visual',
    stabilityScore: 0.95,
    isSweetSpot: score >= 7.7 && !tipId,
    strengths: [],
    tips: tipId
      ? [
          {
            id: tipId,
            metric: 'exposure',
            priority,
            shortLiveHint: `Hint ${tipId}`,
            problem: 'Problem',
            whyItMatters: 'Why',
            howToFix: 'Fix',
          },
        ]
      : [],
  };
}

describe('LiveCoachStabilizer', () => {
  it('smooths sudden single-frame score spikes via EMA', () => {
    const stabilizer = new LiveCoachStabilizer({ scoreAlpha: 0.25 });
    const first = stabilizer.update(makeMockResult(6.0, null), 1000);
    expect(first.analysis.overallScore).toBe(6.0);

    const spike = stabilizer.update(makeMockResult(10.0, null), 1250);
    expect(spike.analysis.overallScore).toBe(7.0); // 6*0.75 + 10*0.25
  });

  it('prevents flickering by requiring confirmation frames and min dwell time', () => {
    const stabilizer = new LiveCoachStabilizer({ minDwellMs: 1200, confirmFrames: 2 });

    // Single medium tip frame should not appear immediately
    const r1 = stabilizer.update(makeMockResult(6.0, 'tip-a', 'medium'), 1000);
    expect(r1.activeTip).toBeNull();

    // Second consecutive frame confirms tip-a
    const r2 = stabilizer.update(makeMockResult(6.0, 'tip-a', 'medium'), 1250);
    expect(r2.activeTip?.id).toBe('tip-a');

    // Trying to switch to tip-b before minDwellMs keeps tip-a
    const r3 = stabilizer.update(makeMockResult(6.0, 'tip-b', 'medium'), 1600);
    expect(r3.activeTip?.id).toBe('tip-a');

    // After minDwellMs + 2 confirmation frames, tip-b takes over
    stabilizer.update(makeMockResult(6.0, 'tip-b', 'medium'), 2600);
    const r5 = stabilizer.update(makeMockResult(6.0, 'tip-b', 'medium'), 2850);
    expect(r5.activeTip?.id).toBe('tip-b');
  });

  it('enters sweet-spot readyMessage when smoothed score is high and stable', () => {
    const stabilizer = new LiveCoachStabilizer();
    const res = stabilizer.update(makeMockResult(8.6, null), 1000);

    expect(res.analysis.isSweetSpot).toBe(true);
    expect(res.readyMessage).toContain('Scatta');
    expect(res.activeTip).toBeNull();
  });
});
