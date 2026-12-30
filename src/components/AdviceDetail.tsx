import type { Advice } from '../coach/techniques';
import { TechniqueSketch } from './TechniqueSketch';

/** Perche' e come di una tecnica: usato sia dal mirino sia dalla scheda della foto. */
export function AdviceDetail({ advice, large = false }: { advice: Advice; large?: boolean }) {
  return (
    <div className="space-y-4 text-[0.95rem] leading-relaxed">
      {large ? <TechniqueSketch kind={advice.sketch} className="mx-auto my-2 h-32" /> : null}
      <p>{advice.how}</p>
      <p className="text-soft">{advice.why}</p>
      {advice.seen.length ? (
        <p className="text-sm text-soft">
          {advice.idea ? 'Te lo propongo perché ' : 'L’ho visto da: '}
          {advice.seen.join(', ')}.
        </p>
      ) : null}
    </div>
  );
}
