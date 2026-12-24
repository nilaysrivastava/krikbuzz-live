import { currentInnings, formatOvers, resultText, runRate, teamById } from '@krikbuzz/engine';
import NumberFlow from '@number-flow/react';
import { Ground } from '@/ground/Ground';
import { useLive } from '@/lib/live';
import type { MatchView } from '@/lib/match';
import { cn } from '@/lib/utils';
import { Moment } from './Moment';

/** The ground with the score over it. Shorter on the phone when another tab is open. */
export function Stage({ compact }: { compact: boolean }) {
  const view = useLive((live) => live.view);
  const error = useLive((live) => live.error);
  return (
    <section aria-label="Score" className="relative overflow-hidden bg-deep lg:col-span-3">
      <Ground
        quiet={compact && !window.matchMedia('(min-width: 1024px)').matches}
        className={cn(
          'block w-full lg:h-[clamp(380px,66svh,660px)]',
          // Never so short that the score reaches the title, as on a phone held sideways.
          compact ? 'h-[210px]' : 'h-[clamp(310px,58svh,520px)]',
        )}
      />
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 h-[55%] bg-linear-to-b from-transparent via-night/80 to-night',
          compact && 'max-lg:h-[85%] max-lg:via-night/85',
        )}
      />
      <div className={cn(compact && 'max-lg:hidden')}>
        <Moment />
      </div>
      {view ? <Score view={view} compact={compact} /> : !error && <ScoreLoading />}
    </section>
  );
}

function Score({ view, compact }: { view: MatchView; compact: boolean }) {
  const { state } = view;
  const innings = currentInnings(state);
  const team = teamById(innings.battingTeamId);
  const other = teamById(innings.bowlingTeamId);
  const size = compact ? 'text-[74px]' : 'text-[clamp(80px,min(28vw,32svh),140px)]';

  return (
    <div className="absolute inset-x-4 bottom-2.5 grid grid-cols-[1fr_auto] items-end gap-x-2 lg:inset-x-8 lg:bottom-5">
      <p className="col-span-2 text-[17px] lg:text-xl">
        <b className="font-extrabold">{team.name}</b>
        <span className="ml-2 text-mute">v {other.name}</span>
      </p>
      {/* Read as one sentence, instead of digit by digit as the numbers roll. */}
      <p className="sr-only">
        {`${team.name} ${innings.runs} for ${innings.wickets} after ${formatOvers(innings.legalBalls)} overs`}
      </p>
      <p
        aria-hidden="true"
        className={cn('numerals flex font-extrabold tracking-tight lg:text-[190px]', size)}
      >
        <NumberFlow value={innings.runs} className="[--number-flow-mask-height:0.04em]" />
        <span className="text-team">/</span>
        <NumberFlow value={innings.wickets} className="[--number-flow-mask-height:0.04em]" />
      </p>
      <p aria-hidden="true" className="pb-1.5 text-right leading-tight text-mute">
        <span className="block">
          <b className="numerals text-[32px] text-ink lg:text-[42px]">
            {formatOvers(innings.legalBalls)}
          </b>{' '}
          overs
        </span>
        <span className="block">
          <b className="numerals text-[32px] text-ink lg:text-[42px]">
            {runRate(innings.runs, innings.legalBalls).toFixed(2)}
          </b>{' '}
          an over
        </span>
      </p>
      <p className="col-span-2 mt-2 justify-self-start rounded-lg bg-team px-3 py-1 font-bold text-on-light transition-colors duration-500">
        {situation(view)}
      </p>
    </div>
  );
}

function situation({ state }: MatchView): string {
  const result = resultText(state);
  if (result) return result;
  const innings = currentInnings(state);
  if (innings.target === null) return 'First innings';
  const balls = state.oversPerInnings * 6 - innings.legalBalls;
  const runs = innings.target - innings.runs;
  return `Need ${runs} from ${balls} ${balls === 1 ? 'ball' : 'balls'}`;
}

function ScoreLoading() {
  return (
    <div className="absolute inset-x-4 bottom-4 grid gap-3 lg:inset-x-8" role="status">
      <span className="sr-only">Loading the match</span>
      <div className="h-6 w-48 animate-pulse rounded bg-panel" />
      <div className="h-24 w-56 animate-pulse rounded-xl bg-panel lg:h-36 lg:w-80" />
      <div className="h-8 w-32 animate-pulse rounded-lg bg-panel" />
    </div>
  );
}
