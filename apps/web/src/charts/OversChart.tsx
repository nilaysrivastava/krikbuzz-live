import { teamById } from '@krikbuzz/engine';
import { motion } from 'motion/react';
import type { Race } from '@/lib/story';
import { ticksUpTo } from '@/lib/ticks';
import { cn } from '@/lib/utils';
import { Key, Scrub } from './frame';

const HEIGHT = 180;
const PAD = { top: 18, bottom: 24, left: 34, right: 4 };

/** Runs in each over, the two sides next to each other. A red dot is a wicket. */
export function OversChart({ races, overs }: { races: Race[]; overs: number }) {
  const ticks = ticksUpTo(Math.max(10, ...races.flatMap((race) => race.overs.map((o) => o.runs))));
  const top = ticks.at(-1) ?? 1;
  const slot = (width: number) => (width - PAD.left - PAD.right) / overs;
  const xOf = (step: number, width: number) => PAD.left + (step + 0.5) * slot(width);
  const yOf = (runs: number) => PAD.top + (1 - runs / top) * (HEIGHT - PAD.top - PAD.bottom);
  const steps = Math.max(1, ...races.map((race) => race.overs.length));

  return (
    <Scrub
      label="Runs in each over"
      steps={steps}
      height={HEIGHT}
      xOf={xOf}
      describe={(step) =>
        `Over ${step + 1}: ${races
          .flatMap((race) => {
            const line = race.overs[step];
            return line
              ? [
                  `${teamById(race.teamId).name} ${line.runs} runs, ${line.wickets} ${line.wickets === 1 ? 'wicket' : 'wickets'}`,
                ]
              : [];
          })
          .join('. ')}`
      }
      tip={(step) => (
        <>
          <span className="text-mute">{`Over ${step + 1}`}</span>
          {races.map((race) => {
            const line = race.overs[step];
            const { name, color } = teamById(race.teamId);
            return (
              <span key={race.teamId} className="flex justify-between gap-4">
                <Key colour={color}>{name}</Key>
                <b className="tabular-nums">
                  {line ? `${line.runs}${line.wickets ? `, ${line.wickets} out` : ''}` : 'Not yet'}
                </b>
              </span>
            );
          })}
        </>
      )}
    >
      {(width, step) => {
        // Two bars and the air between overs share a slot.
        const bar = Math.min(12, Math.max(3, slot(width) * 0.36));
        return (
          <>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={yOf(tick)}
                  y2={yOf(tick)}
                  className="stroke-line"
                  opacity={tick === 0 ? 1 : 0.55}
                />
                <text
                  x={PAD.left - 7}
                  y={yOf(tick) + 4}
                  textAnchor="end"
                  className="fill-mute text-[13px] tabular-nums"
                >
                  {tick}
                </text>
              </g>
            ))}
            {[1, 5, 10, 15, 20]
              .filter((over) => over <= overs)
              .map((over) => (
                <text
                  key={over}
                  x={xOf(over - 1, width)}
                  y={HEIGHT - 6}
                  textAnchor="middle"
                  className="fill-mute text-[13px] tabular-nums"
                >
                  {over}
                </text>
              ))}
            {races.map((race, side) =>
              race.overs.map(({ over, runs, wickets }) => {
                const x = xOf(over - 1, width) + (side === 0 ? -bar - 1 : 1);
                const faded = step !== null && step !== over - 1;
                return (
                  <g
                    key={`${race.teamId}-${over}`}
                    className={cn('transition-opacity', faded && 'opacity-45')}
                  >
                    <motion.path
                      d={column(x, yOf(runs), bar, yOf(0))}
                      fill={teamById(race.teamId).color}
                      style={{ transformOrigin: `${x}px ${yOf(0)}px` }}
                      initial={{ scaleY: 0 }}
                      whileInView={{ scaleY: 1 }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.45, delay: over * 0.02, ease: 'easeOut' }}
                    />
                    {Array.from({ length: wickets }, (_, i) => (
                      <circle
                        // biome-ignore lint/suspicious/noArrayIndexKey: identical dots
                        key={i}
                        cx={x + bar / 2}
                        cy={yOf(runs) - 6 - i * 7}
                        r="2.8"
                        className="fill-out"
                      />
                    ))}
                  </g>
                );
              }),
            )}
          </>
        );
      }}
    </Scrub>
  );
}

/** A bar with a rounded top that stands square on the line. */
function column(x: number, top: number, width: number, base: number): string {
  const height = base - top;
  if (height <= 0) return '';
  const r = Math.min(4, width / 2, height);
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + width - r} Q${x + width},${top} ${x + width},${top + r} V${base} Z`;
}
