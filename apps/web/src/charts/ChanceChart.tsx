import { teamById } from '@krikbuzz/engine';
import { motion } from 'motion/react';
import { useId } from 'react';
import type { Ball } from '@/lib/match';
import type { Turn } from '@/lib/story';
import { Key, Scrub } from './frame';

const HEIGHT = 190;
const TOP = 10;
const BOTTOM = 22;
const [UP, DOWN] = ['comets', 'tuskers'].map(teamById) as [
  ReturnType<typeof teamById>,
  ReturnType<typeof teamById>,
];

/** The win chance across the match. The middle is even, and the line leans towards the likely winner. */
export function ChanceChart({ balls, turns }: { balls: Ball[]; turns: Turn[] }) {
  const id = useId();
  const known = balls.map((ball) => ball.winChance?.[UP.id] ?? 50);
  const xOf = (step: number, width: number) =>
    balls.length < 2 ? width / 2 : 4 + (step / (balls.length - 1)) * (width - 8);
  const yOf = (percent: number) => TOP + (1 - percent / 100) * (HEIGHT - TOP - BOTTOM);
  const middle = yOf(50);
  const chase = balls.findIndex((ball) => ball.innings === 2);

  return (
    <Scrub
      label="Win chance through the match"
      steps={balls.length}
      height={HEIGHT}
      xOf={xOf}
      describe={(step) => {
        const ball = balls[step];
        return `${inningsOf(ball)}, ball ${ball?.label}: ${UP.name} ${known[step]}%, ${DOWN.name} ${100 - (known[step] ?? 50)}%`;
      }}
      tip={(step) => {
        const ball = balls[step];
        if (!ball) return null;
        return (
          <>
            <span className="text-mute">{`${inningsOf(ball)}, ball ${ball.label}`}</span>
            {[UP, DOWN].map(({ id: team, name, color }) => (
              <span key={team} className="flex justify-between gap-4">
                <Key colour={color}>{name}</Key>
                <b className="tabular-nums">{`${ball.winChance?.[team] ?? 50}%`}</b>
              </span>
            ))}
          </>
        );
      }}
    >
      {(width, step) => {
        const line = known.map((percent, i) => `${xOf(i, width)},${yOf(percent)}`).join(' L');
        const area = `M${xOf(0, width)},${middle} L${line} L${xOf(balls.length - 1, width)},${middle} Z`;
        return (
          <>
            <defs>
              <clipPath id={`${id}-up`}>
                <rect x="0" y="0" width={width} height={middle} />
              </clipPath>
              <clipPath id={`${id}-down`}>
                <rect x="0" y={middle} width={width} height={HEIGHT - middle} />
              </clipPath>
            </defs>
            <line x1="0" x2={width} y1={middle} y2={middle} className="stroke-line" />
            {chase > 0 && (
              <>
                <line
                  x1={xOf(chase, width)}
                  x2={xOf(chase, width)}
                  y1={TOP}
                  y2={HEIGHT - BOTTOM}
                  className="stroke-line"
                />
                <text x={xOf(chase, width) + 5} y={HEIGHT - 6} className="fill-mute text-[13px]">
                  Chase
                </text>
              </>
            )}
            <text x="4" y={HEIGHT - 6} className="fill-mute text-[13px]">
              First innings
            </text>
            {[
              { side: 'up', colour: UP.color },
              { side: 'down', colour: DOWN.color },
            ].map(({ side, colour }) => (
              <g key={side} clipPath={`url(#${id}-${side})`}>
                <path d={area} fill={colour} opacity={0.16} />
                <motion.path
                  d={`M${line}`}
                  fill="none"
                  stroke={colour}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  whileInView={{ pathLength: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 1.1, ease: 'easeOut' }}
                />
              </g>
            ))}
            {[
              { team: UP, y: TOP + 11 },
              { team: DOWN, y: HEIGHT - BOTTOM - 6 },
            ].map(({ team, y }) => (
              <g key={team.id}>
                <circle cx={width - 9} cy={y - 4} r="4" fill={team.color} />
                <text x={width - 18} y={y} textAnchor="end" className="fill-mute text-[13px]">
                  {team.name}
                </text>
              </g>
            ))}
            {turns.map(({ ball, index, to }, place) => (
              <g
                key={ball.seq}
                transform={`translate(${xOf(index, width)},${yOf(known[index] ?? 50)})`}
              >
                <circle r="10" fill={teamById(to).color} className="stroke-night" strokeWidth="2" />
                <text
                  textAnchor="middle"
                  dy="4.5"
                  className="fill-on-light text-[13px] font-extrabold"
                >
                  {place + 1}
                </text>
              </g>
            ))}
            {step !== null && (
              <>
                <line
                  x1={xOf(step, width)}
                  x2={xOf(step, width)}
                  y1={TOP}
                  y2={HEIGHT - BOTTOM}
                  className="stroke-mute"
                />
                <circle
                  cx={xOf(step, width)}
                  cy={yOf(known[step] ?? 50)}
                  r="5"
                  className="fill-ink stroke-night"
                  strokeWidth="2"
                />
              </>
            )}
          </>
        );
      }}
    </Scrub>
  );
}

const inningsOf = (ball: Ball | undefined) => (ball?.innings === 2 ? 'Chase' : 'First innings');
