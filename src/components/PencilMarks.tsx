import type { Point } from '../ai/faces';
import type { Box } from '../scene/types';

/** Cerchio tracciato a mano attorno al punto di cui parla il coach. */
export function PencilCircle({ at, label }: { at: Point; label?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      className="absolute h-20 w-20 -translate-x-1/2 -translate-y-1/2 overflow-visible"
      style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
      aria-hidden
    >
      <path
        className="pencil-mark"
        pathLength={1}
        strokeWidth={5}
        d="M58 9 C30 2 7 24 9 51 C11 79 35 95 60 90 C86 84 96 58 88 36 C80 14 52 5 33 14"
      />
      {label ? (
        <text x="97" y="20" fill="var(--color-pencil)" fontSize="30" fontWeight="700" className="dial" stroke="#000" strokeWidth="5" paintOrder="stroke">
          {label}
        </text>
      ) : null}
    </svg>
  );
}

/** Taglio segnato come sui provini a contatto: le linee escono dagli angoli. */
export function PencilFrame({ box, label }: { box: Box; label: string }) {
  const over = 4;
  const [l, t, r, b] = [box.x * 100, box.y * 100, (box.x + box.width) * 100, (box.y + box.height) * 100];
  const lines = [
    [l - over, t, r + over * 0.6, t + 0.5],
    [r, t - over * 0.7, r - 0.4, b + over],
    [r + over, b, l - over * 0.6, b - 0.4],
    [l, b + over * 0.8, l + 0.4, t - over],
  ];
  return (
    <div className="absolute inset-0" aria-hidden>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        {lines.map(([x1, y1, x2, y2], i) => (
          <path key={i} className="pencil-mark" pathLength={1} vectorEffect="non-scaling-stroke" strokeWidth={2.5} d={`M${x1} ${y1} L${x2} ${y2}`} />
        ))}
      </svg>
      <span
        className="dial absolute -translate-y-full bg-pencil px-1.5 text-base font-bold text-ink"
        style={{ left: `${l}%`, top: `${t}%` }}
      >
        {label}
      </span>
    </div>
  );
}
