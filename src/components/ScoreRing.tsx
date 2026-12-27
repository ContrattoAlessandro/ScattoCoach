import React from 'react';

interface ScoreRingProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}

export function getScoreColorClasses(score: number): {
  stroke: string;
  text: string;
  bg: string;
  border: string;
} {
  if (score >= 7.5) {
    return {
      stroke: '#34d399',
      text: 'text-emerald-400',
      bg: 'bg-emerald-500/15',
      border: 'border-emerald-500/30',
    };
  }
  if (score >= 5.2) {
    return {
      stroke: '#fbbf24',
      text: 'text-amber-400',
      bg: 'bg-amber-500/15',
      border: 'border-amber-500/30',
    };
  }
  return {
    stroke: '#fb7185',
    text: 'text-rose-400',
    bg: 'bg-rose-500/15',
    border: 'border-rose-500/30',
  };
}

export const ScoreRing: React.FC<ScoreRingProps> = ({ score, size = 'md', label }) => {
  const clamped = Math.max(0, Math.min(10, score));
  const dims =
    size === 'sm'
      ? { box: 42, r: 17, strokeW: 3.5, textClass: 'text-xs font-bold' }
      : size === 'lg'
        ? { box: 96, r: 40, strokeW: 7, textClass: 'text-2xl font-extrabold' }
        : { box: 64, r: 26, strokeW: 5, textClass: 'text-base font-bold' };

  const circumference = 2 * Math.PI * dims.r;
  const dashOffset = circumference * (1 - clamped / 10);
  const colors = getScoreColorClasses(clamped);

  return (
    <div className="inline-flex flex-col items-center gap-1">
      <div
        className="relative flex items-center justify-center"
        style={{ width: dims.box, height: dims.box }}
      >
        <svg
          width={dims.box}
          height={dims.box}
          viewBox={`0 0 ${dims.box} ${dims.box}`}
          className="-rotate-90"
        >
          <circle
            cx={dims.box / 2}
            cy={dims.box / 2}
            r={dims.r}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={dims.strokeW}
          />
          <circle
            cx={dims.box / 2}
            cy={dims.box / 2}
            r={dims.r}
            fill="none"
            stroke={colors.stroke}
            strokeWidth={dims.strokeW}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-all duration-300 ease-out"
          />
        </svg>
        <span className={`absolute tabular-nums ${dims.textClass} text-white`}>
          {clamped.toFixed(1)}
        </span>
      </div>
      {label ? <span className="text-[11px] font-medium text-zinc-400">{label}</span> : null}
    </div>
  );
};
