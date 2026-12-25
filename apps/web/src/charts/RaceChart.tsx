import { teamById } from '@krikbuzz/engine';
import { motion } from 'motion/react';
import type { Race } from '@/lib/story';
import { ticksUpTo } from '@/lib/ticks';
import { Key, Scrub } from './frame';

const HEIGHT = 220;
const PAD = { top: 12, bottom: 24, left: 34, right: 12 };

/** Both totals, over by over. A dot marks an over in which a wicket fell. */
export function RaceChart({ races, overs }: { races: Race[]; overs: number }) {
  const ticks = ticksUpTo(Math.max(20, ...races.flatMap((race) => race.overs.map((o) => o.total))));
  const top = ticks.at(-1) ?? 1;
  const xOf = (step: number, width: number) =>
    PAD.left + (step / overs) * (width - PAD.left - PAD.right);
  const yOf = (runs: number) => PAD.top + (1 - runs / top) * (HEIGHT - PAD.top - PAD.bottom);
  // Step 0 is before the first ball.
  const steps = 1 + Math.max(0, ...races.map((race) => race.overs.length));
  const at = (race: Race, step: number) => (step === 0 ? null : race.overs[step - 1]);

  return (
    <Scrub
      label="Runs, over by over"
      steps={steps}
      height={HEIGHT}
      xOf={xOf}
      describe={(step) =>
        `After ${step} overs: ${races
          .flatMap((race) => {
            const line = at(race, step);
            return line ? [`${teamById(race.teamId).name} ${line.total} for ${line.lost}`] : [];
          })
          .join(', ')}`
      }
      tip={(step) => (
        <>
          <span className="text-mute">{`After ${step} ${step === 1 ? 'over' : 'overs'}`}</span>
          {races.map((race) => {
            const line = at(race, step);
            const { name, color } = teamById(race.teamId);
            return (
              <span key={race.teamId} className="flex justify-between gap-4">
                <Key colour={color}>{name}</Key>
                <b className="tabular-nums">
                  {step === 0 ? '0/0' : line ? `${line.total}/${line.lost}` : 'Not yet'}
                </b>
              </span>
            );
          })}
        </>
      )}
    >
      {(width, step) => (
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
          {[
            ...new Set([
              1,
              Math.round(overs / 4),
              Math.round(overs / 2),
              Math.round((overs * 3) / 4),
              overs,
            ]),
          ].map((over) => (
            <text
              key={over}
              x={xOf(over, width)}
              y={HEIGHT - 6}
              textAnchor="middle"
              className="fill-mute text-[13px] tabular-nums"
            >
              {over}
            </text>
          ))}
          {step !== null && (
            <line
              x1={xOf(step, width)}
              x2={xOf(step, width)}
              y1={PAD.top}
              y2={HEIGHT - PAD.bottom}
              className="stroke-mute"
            />
          )}
          {races.map((race) => {
            const { color } = teamById(race.teamId);
            const points = [{ over: 0, total: 0 }, ...race.overs]
              .map(({ over, total }) => `${xOf(over, width)},${yOf(total)}`)
              .join(' L');
            return (
              <g key={race.teamId}>
                <motion.path
                  d={`M${points}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  whileInView={{ pathLength: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 1, ease: 'easeOut' }}
                />
                {race.overs.map(({ over, total, wickets }) =>
                  wickets > 0 || over - 1 === (step ?? 0) - 1 ? (
                    <circle
                      key={over}
                      cx={xOf(over, width)}
                      cy={yOf(total)}
                      r={wickets > 0 ? 5 : 4}
                      fill={color}
                      className="stroke-night"
                      strokeWidth="2"
                    />
                  ) : null,
                )}
              </g>
            );
          })}
        </>
      )}
    </Scrub>
  );
}
