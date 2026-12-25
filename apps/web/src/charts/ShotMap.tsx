import { BOUNDARY_METRES } from '@krikbuzz/engine';
import { motion } from 'motion/react';
import type { Ball } from '@/lib/match';

const SIZE = 320;

/** Drawn in metres. Only as much is shown past the rope as the longest six needs. */
const place = ({ angle, distance }: NonNullable<Ball['shot']>) => {
  const turn = (angle * Math.PI) / 180;
  return { x: Math.sin(turn) * distance, y: -Math.cos(turn) * distance };
};

export type ShotKind = 'six' | 'four' | 'run' | 'dot';
export const shotKind = ({ runsBat }: Ball): ShotKind =>
  runsBat === 6 ? 'six' : runsBat === 4 ? 'four' : runsBat > 0 ? 'run' : 'dot';

/** How far a line goes already tells a six from a four. Colour and weight only help the eye. */
const LOOK: Record<ShotKind, { stroke: string; width: number; opacity: number }> = {
  six: { stroke: '#ffd166', width: 2.4, opacity: 1 },
  four: { stroke: '#f0f8f5', width: 2, opacity: 0.95 },
  run: { stroke: '#a7c5c8', width: 1.2, opacity: 0.6 },
  dot: { stroke: '#a7c5c8', width: 1, opacity: 0.25 },
};
export const colourOf = (kind: ShotKind) => LOOK[kind].stroke;

/** The ground from above, with the batter in the middle and the bowler running in from the top. */
export function ShotMap({ shots, label }: { shots: Ball[]; label: string }) {
  const half = Math.max(BOUNDARY_METRES, ...shots.map((ball) => ball.shot?.distance ?? 0)) + 4;
  /** One screen pixel, in metres, so that lines keep their weight at any zoom. */
  const px = (2 * half) / SIZE;
  return (
    <svg
      viewBox={`${-half} ${-half} ${2 * half} ${2 * half}`}
      role="img"
      aria-label={label}
      className="mx-auto block w-full max-w-[340px]"
    >
      <circle r={BOUNDARY_METRES} fill="#125a3c" />
      <circle
        r={BOUNDARY_METRES}
        fill="none"
        stroke="#f0f8f5"
        strokeOpacity="0.55"
        strokeWidth={1.5 * px}
      />
      <circle r={27} fill="#ffffff" fillOpacity="0.05" />
      <rect x={-1.5} y={-20} width={3} height={21} fill="#c9ab7c" rx="0.6" />
      {shots.map((ball, index) => {
        if (!ball.shot) return null;
        const { x, y } = place(ball.shot);
        const kind = shotKind(ball);
        const { stroke, width, opacity } = LOOK[kind];
        return (
          <g key={ball.seq} opacity={opacity}>
            <motion.line
              x1="0"
              y1="0"
              x2={x}
              y2={y}
              stroke={stroke}
              strokeWidth={width * px}
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, delay: Math.min(0.8, index * 0.02), ease: 'easeOut' }}
            />
            {(kind === 'six' || kind === 'four') && (
              <circle cx={x} cy={y} r={3.4 * px} fill={stroke} />
            )}
          </g>
        );
      })}
      <circle r={3.5 * px} fill="#fff" />
    </svg>
  );
}
