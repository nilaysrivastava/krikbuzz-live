import { teamById } from '@krikbuzz/engine';
import { Play } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { ChanceChart } from '@/charts/ChanceChart';
import { Key } from '@/charts/frame';
import { OversChart } from '@/charts/OversChart';
import { RaceChart } from '@/charts/RaceChart';
import { colourOf, type ShotKind, ShotMap, shotKind } from '@/charts/ShotMap';
import { useLive } from '@/lib/live';
import type { Ball } from '@/lib/match';
import { useReel } from '@/lib/reel';
import { bestZone, type Race, racesOf, shotsByBatter, turningPoints } from '@/lib/story';
import { cn } from '@/lib/utils';
import { Notice, Skeleton } from '@/ui/states';
import { Commentary } from './Commentary';
import { WhatIfButton } from './WhatIf';

/** How the match has gone, in four pictures. All of it is worked out from the balls on the page. */
export function Story() {
  const view = useLive((live) => live.view);
  const overs = useLive((live) => live.info?.oversPerInnings ?? 20);
  const balls = view?.balls;
  const races = useMemo(() => racesOf(balls ?? []), [balls]);
  const turns = useMemo(() => turningPoints(balls ?? []), [balls]);
  if (!balls) return <Skeleton className="h-96" />;

  const names = races.map(({ teamId }) => teamById(teamId));
  const legend = (
    <p className="flex flex-wrap gap-x-4 text-sm text-mute">
      {names.map(({ id, name, color }) => (
        <Key key={id} colour={color}>
          {name}
        </Key>
      ))}
    </p>
  );
  const hasChance = balls.some((ball) => ball.winChance);

  return (
    <>
      <h2 className="mb-4 text-lg font-extrabold">Match story</h2>
      <div className="grid grid-cols-1 gap-8">
        {hasChance && (
          <Figure
            title="How the match swung"
            note="Further from the middle means more certain. The numbers mark the biggest turns."
          >
            <ChanceChart balls={balls} turns={turns} />
            <TurningPoints balls={balls} turns={turns} />
          </Figure>
        )}
        <Figure title="Run race" note="A dot is an over in which a wicket fell.">
          {legend}
          <RaceChart races={races} overs={overs} />
        </Figure>
        <Figure title="Runs in each over" note="A red dot is a wicket.">
          {legend}
          <OversChart races={races} overs={overs} />
          <OverTable races={races} />
        </Figure>
        <WagonWheel balls={balls} />
      </div>
    </>
  );
}

function Figure({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid grid-cols-1 gap-3">
      <div>
        <h3 className="font-bold">{title}</h3>
        {note && <p className="text-sm text-mute">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function TurningPoints({
  balls,
  turns,
}: {
  balls: Ball[];
  turns: ReturnType<typeof turningPoints>;
}) {
  const play = useReel((reel) => reel.play);
  if (turns.length === 0) {
    return <Notice>No single ball has turned the match yet.</Notice>;
  }
  return (
    <ol className="grid gap-1">
      {turns.map(({ ball, index, to, by }, place) => (
        <li key={ball.seq} className="grid grid-cols-[1fr_auto] items-center gap-1">
          <button
            type="button"
            onClick={() => play([ball])}
            className="group grid w-full grid-cols-[28px_1fr_auto] items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-panel"
          >
            <span
              aria-hidden="true"
              style={{ background: teamById(to).color }}
              className="grid size-7 place-items-center rounded-full text-sm font-extrabold text-on-light"
            >
              {place + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-mute">
                {`${ball.innings === 1 ? 'First innings' : 'Chase'} ${ball.label}, ${teamById(to).name} +${by}`}
                <span className="sr-only">{` points, ball ${index + 1} of the match`}</span>
              </span>
              <Commentary ball={balls[index] ?? ball} />
            </span>
            <Play
              aria-label="Replay"
              className="size-5 text-mute transition-colors group-hover:text-ink"
            />
          </button>
          <WhatIfButton ball={ball} className="bg-panel px-2.5 text-ink" />
        </li>
      ))}
    </ol>
  );
}

/** The numbers behind the charts, for anyone who would rather read them. */
function OverTable({ races }: { races: Race[] }) {
  const longest = Math.max(0, ...races.map((race) => race.overs.length));
  return (
    <details className="text-sm">
      <summary className="min-h-8 cursor-pointer text-mute hover:text-ink">Show as a table</summary>
      <table className="mt-1 w-full border-collapse tabular-nums">
        <thead>
          <tr className="text-mute">
            <th scope="col" className="border-b border-line py-1.5 text-left font-medium">
              Over
            </th>
            {races.map(({ teamId }) => (
              <th
                key={teamId}
                scope="col"
                className="border-b border-line py-1.5 text-right font-medium"
              >
                {`${teamById(teamId).name}, total`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: longest }, (_, index) => index).map((index) => (
            <tr key={index} className="border-b border-line">
              <th scope="row" className="py-1 text-left font-medium">
                {index + 1}
              </th>
              {races.map(({ teamId, overs }) => {
                const line = overs[index];
                return (
                  <td key={teamId} className="py-1 text-right">
                    {line ? `${line.runs}, ${line.total}/${line.lost}` : ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const KINDS: [ShotKind, string][] = [
  ['six', 'Sixes'],
  ['four', 'Fours'],
  ['run', 'Ones, twos, threes'],
  ['dot', 'No run'],
];

function WagonWheel({ balls }: { balls: Ball[] }) {
  const batters = useMemo(() => shotsByBatter(balls), [balls]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<ShotKind>>(new Set(['dot']));
  const one = batters.find(({ batterId }) => batterId === chosen) ?? batters[0];
  if (!one) return null;
  const shown = one.balls.filter((ball) => !hidden.has(shotKind(ball)));
  const zone = bestZone(one.balls);

  return (
    <Figure title="Shot map" note="Seen from above. The bowler runs in from the top.">
      <select
        aria-label="Batter"
        value={one.batterId}
        onChange={(event) => setChosen(event.target.value)}
        className="h-12 w-full rounded-xl border-2 border-line bg-deep px-3 text-base font-semibold focus:border-lamp focus:outline-none"
      >
        {batters.map(({ batterId, name, runs }) => (
          <option key={batterId} value={batterId}>
            {`${name}, ${runs} ${runs === 1 ? 'run' : 'runs'}`}
          </option>
        ))}
      </select>
      <ShotMap
        key={one.batterId}
        shots={shown}
        label={`Where ${one.name} hit the ball${zone ? `. Most runs through ${zone.zone}` : ''}`}
      />
      <div className="flex flex-wrap justify-center gap-2">
        {KINDS.map(([kind, label]) => {
          const count = one.balls.filter((ball) => shotKind(ball) === kind).length;
          const on = !hidden.has(kind);
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              onClick={() => {
                const next = new Set(hidden);
                if (on) next.add(kind);
                else next.delete(kind);
                setHidden(next);
              }}
              className={cn(
                'inline-flex min-h-10 items-center gap-2 rounded-full border-2 px-3 text-sm',
                on ? 'border-mute' : 'border-line text-mute',
              )}
            >
              <span
                aria-hidden="true"
                style={{ background: colourOf(kind) }}
                className={cn('h-1 w-3.5 rounded-full', !on && 'opacity-40')}
              />
              {label}
              <b className="tabular-nums">{count}</b>
            </button>
          );
        })}
      </div>
      {zone && (
        <p className="text-center text-mute">
          {`${one.name} has scored most through ${zone.zone}: ${zone.runs} of ${one.runs} runs.`}
        </p>
      )}
    </Figure>
  );
}
