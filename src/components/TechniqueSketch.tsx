import type { ReactNode } from 'react';
import type { Sketch } from '../coach/techniques';

/*
 * Appunti a matita, uno per tecnica: bianco = la scena, giallo = cosa cambia, tratteggio = com'era.
 * Tutti in un riquadro 80x60.
 */
const Person = ({ x, y, s = 1, tone }: { x: number; y: number; s?: number; tone?: 'do' | 'was' | 'solid' }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`} className={tone}>
    <circle cx="0" cy="-14" r="5" />
    <path d="M-8 6 C-8 -5 8 -5 8 6" />
  </g>
);
/** Telefono visto di lato; l'obiettivo guarda nella direzione `turn` (0 = destra, gradi in senso orario). */
const Phone = ({ x, y, turn = 0, tone }: { x: number; y: number; turn?: number; tone?: 'do' | 'was' }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`} className={tone}>
    <rect x="-3" y="-7" width="5" height="14" rx="1.5" />
    <path d="M4 -3 L10 -7 M4 3 L10 7" />
  </g>
);
const Sun = ({ x, y, r = 5, tone = 'do' }: { x: number; y: number; r?: number; tone?: 'do' | 'was' }) => (
  <g transform={`translate(${x} ${y})`} className={tone}>
    <circle r={r} />
    {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
      <path key={a} d={`M${r + 2.5} 0 H${r + 5.5}`} transform={`rotate(${a})`} />
    ))}
  </g>
);
const Arrow = ({ d, tip }: { d: string; tip: [number, number, number] }) => (
  <g className="do">
    <path d={d} />
    <path d="M-5 -4 L0 0 L-5 4" transform={`translate(${tip[0]} ${tip[1]}) rotate(${tip[2]})`} />
  </g>
);

const SKETCHES: Record<Sketch, ReactNode> = {
  planes: (<><path className="was" d="M2 26 L18 12 L30 22 L46 8 L62 22 L78 14" /><path d="M2 34 H78 M54 34 V24 M48 27 C46 18 62 18 60 27 Z" /><path className="do" d="M10 58 C10 44 14 40 16 36 M24 58 C23 48 26 42 31 38 M16 36 m-4 0 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M31 38 m-4 0 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M2 58 H42" /></>),
  detach: (<><path d="M8 6 H72 M12 6 l-4 -4 M24 6 l-4 -4 M36 6 l-4 -4 M48 6 l-4 -4 M60 6 l-4 -4 M72 6 l-4 -4" /><circle className="was" cx="40" cy="13" r="5" /><Arrow d="M40 20 V30" tip={[40, 31, 90]} /><circle className="do" cx="40" cy="38" r="6" /><path d="M34 56 H46 M35 53 L28 44 M45 53 L52 44" /></>),
  oblique: (<><rect className="was" x="4" y="14" width="26" height="30" /><path className="do" d="M36 6 L76 20 V42 L36 54 Z M36 22 L76 27 M36 38 L76 35 M49 10.5 V50 M61 15 V46.5" /></>),
  lines: (<><path className="do" d="M2 58 L37 25 M78 58 L43 25 M24 58 L39 27 M56 58 L41 27" /><path d="M2 24 H30 M50 24 H78" /><Person x={40} y={20} s={0.8} /></>),
  frame: (<><path className="do" d="M4 58 V6 H76 V58 M16 58 V28 C16 12 64 12 64 28 V58" /><Person x={40} y={50} s={1.1} /></>),
  stagger: (<><path className="do" d="M40 10 L12 52 H68 Z" strokeDasharray="4 4" /><Person x={40} y={32} s={0.75} /><Person x={18} y={54} s={1.05} /><Person x={62} y={48} s={0.9} /></>),
  'eye-level': (<><Phone x={12} y={10} turn={30} tone="was" /><Arrow d="M12 22 V32" tip={[12, 33, 90]} /><Phone x={12} y={44} tone="do" /><path className="do" d="M26 44 H48" strokeDasharray="3 4" /><path d="M54 56 V46 C54 40 60 38 66 42 L70 56 M50 43 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M52 38 L50 32 L56 37" /></>),
  plate: (<><path d="M22 50 a24 6 0 1 0 48 0 a24 6 0 1 0 -48 0 M34 48 C34 38 58 38 58 48" /><Phone x={14} y={16} turn={42} tone="do" /><path className="do" d="M24 25 L38 38" strokeDasharray="3 4" /><path className="do" d="M20 50 H8 M12 50 A20 20 0 0 1 17 36" /></>),
  'side-light': (<><circle cx="50" cy="32" r="17" /><path className="shade" d="M50 15 A17 17 0 0 1 50 49 C58 42 58 22 50 15 Z" /><path d="M43 29 h1 M54 29 h1 M45 40 C48 42 51 42 53 40 M49 31 L47 36 H50" /><Sun x={12} y={16} /><path className="do" d="M21 20 L31 25 M18 27 L30 35" /></>),
  shade: (<><Sun x={12} y={11} /><path d="M34 22 H76 M34 22 l5 -7 H71 l5 7 M38 22 V56 M72 22 V56" /><path className="shade" d="M40 24 H70 V56 H40 Z" /><circle className="was" cx="16" cy="38" r="5" /><Arrow d="M24 42 H34" tip={[36, 42, 0]} /><Person x={55} y={50} s={1} /></>),
  'turn-around': (<><Sun x={70} y={10} r={4} tone="was" /><circle cx="40" cy="30" r="7" /><path className="was" d="M14 50 l6 -6 M10 46 l4 8 l4 -4" /><Arrow d="M18 48 C2 30 22 4 48 8 C64 11 70 28 62 42" tip={[61, 43, 115]} /></>),
  'dark-background': (<><path className="shade" d="M4 4 H76 V56 H4 Z" /><path d="M4 4 H76 V56 H4 Z" /><g className="do"><circle cx="40" cy="24" r="8" /><path d="M24 54 C24 34 56 34 56 54" /></g></>),
  'low-sun': (<><path d="M2 40 H78" /><Sun x={12} y={32} /><path d="M52 40 V20 M44 26 C42 12 62 12 60 26 Z" /><path className="shade" d="M52 40 L78 50 V56 L50 42 Z" /><path className="do" d="M22 32 L42 28" strokeDasharray="3 4" /></>),
  rim: (<><Sun x={40} y={14} r={6} /><path className="shade" d="M22 58 C22 34 58 34 58 58 Z M32 28 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0" /><path className="do" d="M29 32 A11 11 0 1 1 51 32 M18 58 C18 44 26 38 32 37 M48 37 C54 38 62 44 62 58" /></>),
  silhouette: (<><circle className="do" cx="40" cy="28" r="20" /><g className="solid"><circle cx="40" cy="26" r="6" /><path d="M28 56 C28 34 52 34 52 56 Z" /></g><path d="M2 56 H78" /></>),
  'less-sky': (<><rect x="8" y="4" width="64" height="52" /><path className="was" d="M8 38 H72" /><path className="do" d="M8 18 H72" /><Arrow d="M40 35 V24" tip={[40, 22, -90]} /><path d="M14 50 L26 34 L36 46 L48 30 L66 50" /></>),
  'three-quarter': (<><path className="was" d="M10 40 C10 26 34 26 34 40" /><circle className="was" cx="22" cy="18" r="6" /><circle cx="58" cy="18" r="7" /><path className="do" d="M44 48 C46 30 58 28 72 38 M44 48 L72 38" /><Arrow d="M30 50 C36 56 44 56 48 53" tip={[49, 52, -30]} /></>),
  through: (<><Person x={48} y={48} s={1.3} /><g className="do"><path d="M0 60 C6 40 18 34 30 34 C26 46 16 56 0 60 M0 26 C10 20 20 20 28 26 C18 32 8 32 0 26 M0 60 L26 38" /></g></>),
  scale: (<><path d="M2 54 L30 8 L44 30 L54 18 L78 54 Z" /><g className="do"><circle cx="24" cy="44" r="2" /><path d="M24 47 V54 M21 50 H27" /></g></>),
  reflection: (<><path d="M2 32 H78 M22 32 V12 H36 V32 M40 32 V20 H56 V32" /><path className="do" d="M22 34 V52 H36 V34 M40 34 V44 H56 V34" strokeDasharray="4 3" /></>),
  wait: (<><Person x={26} y={48} s={1.2} /><path d="M34 38 L44 26" /><g className="do"><circle cx="62" cy="22" r="13" /><path d="M62 13 V22 L68 26" /></g></>),
  'back-light': (<><rect x="24" y="4" width="32" height="28" /><path d="M40 4 V32 M24 18 H56" /><path className="do" d="M30 34 L24 44 M40 34 V42 M50 34 L56 44" /><path d="M20 52 a20 5 0 1 0 40 0 a20 5 0 1 0 -40 0 M32 50 C32 42 48 42 48 50" /></>),
  's-curve': (<><path d="M2 18 H78 M50 18 L62 8 L74 18" /><path className="do" d="M6 58 C40 54 62 46 42 36 C28 29 40 22 52 18 M24 58 C52 54 74 44 54 35 C42 29 50 23 56 18" /></>),
  corner: (<><path d="M40 6 V36 M40 36 L6 56 M40 36 L74 56 M40 6 L10 2 M40 6 L70 2" /><path className="do" d="M10 58 V44 L24 38 V50 Z M52 34 h12 v10 h-12 z" /></>),
  'blue-hour': (<><path d="M2 48 H78 M46 48 V26 H64 V48" /><path className="do" d="M52 40 h6 v-7 h-6 z M20 48 V20 M20 20 C20 14 30 14 30 18 M27 18 h6 l2 6 h-10 z" /><path d="M66 6 a8 8 0 1 0 8 10 a7 7 0 0 1 -8 -10" /></>),
  'look-room': (<><rect x="4" y="6" width="72" height="48" /><path d="M28 54 C28 44 16 44 12 54 M30 26 C30 14 10 14 11 28 C11 38 28 42 28 34 L34 32 L30 26" /><Arrow d="M42 28 H66" tip={[68, 28, 0]} /></>),
  'step-aside': (<><path className="was" d="M26 2 V20" /><path d="M62 2 V54 M58 2 V54" /><Person x={26} y={42} s={1.3} /><Arrow d="M36 54 H48" tip={[50, 54, 0]} /></>),
  raise: (<><rect x="14" y="4" width="52" height="52" /><path className="do" d="M14 21 H66" strokeDasharray="4 4" /><circle cx="40" cy="22" r="9" /><path d="M36 21 h1 M43 21 h1 M22 56 C22 36 58 36 58 56" /><Arrow d="M74 40 V24" tip={[74, 22, -90]} /></>),
  closer: (<><rect className="was" x="4" y="4" width="72" height="52" /><rect className="do" x="20" y="12" width="40" height="40" /><Person x={40} y={44} s={1.25} /><path className="do" d="M8 8 L15 11 M72 8 L65 11 M8 52 L15 50 M72 52 L65 50" /></>),
  center: (<><path className="do" d="M40 2 V58" strokeDasharray="4 4" /><path d="M10 56 V26 L22 14 L34 26 V56 M46 56 V26 L58 14 L70 26 V56 M2 56 H78" /></>),
  exclude: (<><rect x="4" y="6" width="72" height="48" /><Person x={30} y={46} s={1.25} /><circle className="was" cx="64" cy="20" r="6" /><path className="do" d="M56 12 L72 28 M72 12 L56 28" /></>),
  contrast: (<><path className="shade" d="M40 4 H76 V56 H40 Z" /><rect x="4" y="4" width="72" height="52" /><g className="solid"><circle cx="22" cy="28" r="9" /></g><g className="do"><circle cx="58" cy="28" r="9" /></g></>),
  thirds: (<><rect x="4" y="4" width="72" height="52" /><path className="was" d="M28 4 V56 M52 4 V56 M4 21.5 H76" /><path className="do" d="M4 38.5 H76" /><path d="M10 38 L22 26 L32 38" /></>),
  'one-hero': (<><g className="was"><circle cx="14" cy="36" r="6" /><circle cx="66" cy="34" r="6" /><circle cx="60" cy="50" r="5" /></g><g className="do"><circle cx="38" cy="28" r="14" /></g></>),
  upright: (<><path className="was" d="M10 56 L18 8 H28 L34 56" /><path className="do" d="M46 56 V8 H70 V56 M54 16 h8 M54 26 h8 M54 36 h8 M54 46 h8" /><path d="M4 56 H76" /></>),
};

export function TechniqueSketch({ kind, className = '' }: { kind: Sketch; className?: string }) {
  return (
    <svg viewBox="0 0 80 60" className={`technique-sketch ${className}`} aria-hidden>
      {SKETCHES[kind]}
    </svg>
  );
}

export const SKETCH_KINDS = Object.keys(SKETCHES) as Sketch[];
