import { currentInnings, formatOvers, playerById } from '@krikbuzz/engine';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/ui/states';

/** Who is batting and bowling right now. */
export function Crease() {
  const view = useLive((live) => live.view);
  if (!view) return <Skeleton className="h-32 lg:h-12" />;
  const innings = currentInnings(view.state);
  const bowlerId = innings.bowlerId ?? innings.previousBowlerId;
  const bowler = bowlerId ? innings.bowlers[bowlerId] : undefined;

  return (
    <dl className="grid lg:grid-cols-3 lg:gap-8">
      {[innings.strikerId, innings.nonStrikerId].map((id, index) => {
        const line = innings.batters[id];
        return (
          <Row key={id} name={playerById(id).name} strong={index === 0}>
            <span className="sr-only">
              {`${line?.runs ?? 0} runs from ${line?.balls ?? 0} balls${index === 0 ? ', facing' : ''}`}
            </span>
            <b aria-hidden="true" className="numerals text-[28px] text-ink">
              {line?.runs ?? 0}
            </b>
            <span aria-hidden="true" className="w-10 text-right tabular-nums">
              {line?.balls ?? 0}
            </span>
          </Row>
        );
      })}
      {bowlerId && bowler && (
        <Row name={playerById(bowlerId).name}>
          <span className="sr-only">
            {`${bowler.wickets} ${bowler.wickets === 1 ? 'wicket' : 'wickets'} for ${bowler.runs} runs in ${formatOvers(bowler.legalBalls)} overs`}
          </span>
          <b
            aria-hidden="true"
            className="numerals text-[28px] text-ink"
          >{`${bowler.wickets}/${bowler.runs}`}</b>
          <span aria-hidden="true" className="w-10 text-right tabular-nums">
            {formatOvers(bowler.legalBalls)}
          </span>
        </Row>
      )}
    </dl>
  );
}

function Row({
  name,
  strong = false,
  children,
}: {
  name: string;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2 border-b border-line py-2 text-mute last:border-0 lg:border-0">
      <dt className={cn('flex min-w-0 flex-1 items-baseline', strong && 'font-bold text-ink')}>
        <span className="truncate">{name}</span>
        {strong && (
          <span aria-hidden="true" className="ml-2.5 size-2.5 flex-none rounded-full bg-team" />
        )}
      </dt>
      <dd className="flex items-baseline gap-1">{children}</dd>
    </div>
  );
}
