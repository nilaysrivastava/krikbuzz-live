import {
  formatOvers,
  howOut,
  type InningsState,
  type MatchState,
  playerById,
  runRate,
  teamById,
} from '@krikbuzz/engine';
import { Tabs } from 'radix-ui';
import type { ReactNode } from 'react';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/ui/states';

export function Scorecard() {
  const view = useLive((live) => live.view);
  if (!view) return <Skeleton className="h-80" />;
  // The key opens the new innings by itself when the chase begins.
  return (
    <InningsTabs key={`${view.run}-${view.state.innings.length}`} state={view.state}>
      <h2 className="text-lg font-extrabold">Scorecard</h2>
    </InningsTabs>
  );
}

/** The card of a match in progress or one long finished, with whatever heading fits beside it. */
export function InningsTabs({ state, children }: { state: MatchState; children?: ReactNode }) {
  const { innings } = state;
  return (
    <Tabs.Root defaultValue={String(innings.length)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {children}
        <Tabs.List aria-label="Innings" className="flex rounded-xl bg-deep p-1">
          {innings.map((side) => (
            <Tabs.Trigger
              key={side.number}
              value={String(side.number)}
              className="min-h-9 rounded-lg px-3 text-sm font-semibold text-mute data-[state=active]:bg-lamp data-[state=active]:text-on-light"
            >
              {`${teamById(side.battingTeamId).shortName} ${side.runs}/${side.wickets}`}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </div>
      {innings.map((side) => (
        <Tabs.Content key={side.number} value={String(side.number)}>
          <Innings innings={side} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

function Innings({ innings }: { innings: InningsState }) {
  const batted = innings.battingOrder.filter((id) => innings.batters[id]);
  const waiting = innings.battingOrder.filter((id) => !innings.batters[id]);
  const { wide, noball, bye, legbye } = innings.extras;
  return (
    <div className="grid gap-5">
      <Table head={['Batter', 'R', 'B', '4s', '6s']} label="Batting">
        {batted.map((id) => {
          const line = innings.batters[id];
          if (!line) return null;
          return (
            <Row key={id} faded={line.out !== null}>
              <Name name={playerById(id).name} note={line.out ? howOut(line.out) : 'not out'} />
              <Cell strong>{line.runs}</Cell>
              <Cell>{line.balls}</Cell>
              <Cell>{line.fours}</Cell>
              <Cell>{line.sixes}</Cell>
            </Row>
          );
        })}
      </Table>
      <p className="text-mute">
        <b className="text-ink">{`Extras ${wide + noball + bye + legbye}`}</b>
        {` (wides ${wide}, no-balls ${noball}, byes ${bye}, leg byes ${legbye})`}
        {waiting.length > 0 && (
          <span className="mt-2 block">
            <b className="text-ink">{innings.ended ? 'Did not bat: ' : 'Yet to bat: '}</b>
            {waiting.map((id) => playerById(id).name).join(', ')}
          </span>
        )}
      </p>
      <Table head={['Bowler', 'O', 'M', 'R', 'W', 'Econ']} label="Bowling">
        {Object.entries(innings.bowlers).map(([id, line]) => (
          <Row key={id}>
            <Name name={playerById(id).name} />
            <Cell>{formatOvers(line.legalBalls)}</Cell>
            <Cell>{line.maidens}</Cell>
            <Cell>{line.runs}</Cell>
            <Cell strong>{line.wickets}</Cell>
            <Cell>{runRate(line.runs, line.legalBalls).toFixed(1)}</Cell>
          </Row>
        ))}
      </Table>
    </div>
  );
}

function Table({ head, label, children }: { head: string[]; label: string; children: ReactNode }) {
  return (
    <table className="w-full border-collapse tabular-nums">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr className="text-sm text-mute">
          {head.map((name, index) => (
            <th
              key={name}
              scope="col"
              className={cn(
                'border-b border-line py-2 font-medium',
                index ? 'pl-2 text-right' : 'text-left',
              )}
            >
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const Row = ({ faded = false, children }: { faded?: boolean; children: ReactNode }) => (
  <tr className={cn('border-b border-line align-top', faded && 'text-mute')}>{children}</tr>
);
const Cell = ({ strong = false, children }: { strong?: boolean; children: ReactNode }) => (
  <td className={cn('py-2 pl-2 text-right', strong && 'font-bold')}>{children}</td>
);
const Name = ({ name, note }: { name: string; note?: string }) => (
  <th scope="row" className="py-2 text-left font-medium">
    {name}
    {note && <small className="block text-sm font-normal text-mute">{note}</small>}
  </th>
);
