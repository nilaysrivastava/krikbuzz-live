import {
  BUCKETS,
  type Bucket,
  currentInnings,
  formatOvers,
  type MatchState,
  teamById,
} from '@krikbuzz/engine';
import NumberFlow from '@number-flow/react';
import { Bot as BotIcon, Flame, Share2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useMemo } from 'react';
import { Bot, type BotPick, duelOf, streakOf } from '@/lib/bot';
import { useLive } from '@/lib/live';
import { usePredictions } from '@/lib/predictions';
import { type Card, shareCard } from '@/lib/share';
import { cn } from '@/lib/utils';

const pretty = (bucket: string) => bucket.replace('-', '–');
/** One for the whole page, so that it works each over out once. */
const bot = new Bot();

/** You against the bot: what it picked for the next over, and who is ahead in this match. */
export function Versus({
  next,
  mine,
}: {
  next: { innings: number; over: number } | null;
  mine: Bucket | null;
}) {
  const newest = useLive((live) => live.newest);
  const overs = useLive((live) => live.info?.oversPerInnings ?? 20);
  const predictions = usePredictions((store) => store.mine);
  const duel = useMemo(() => {
    if (!newest) return null;
    bot.follow(newest.balls, overs);
    return duelOf(predictions, newest.run, newest.state, bot);
  }, [newest, overs, predictions]);
  const streak = useMemo(() => streakOf(predictions), [predictions]);
  if (!newest || !duel) return null;
  const pick = next && bot.for(next);
  const played = duel.overs.length;

  return (
    <div className="mt-3 rounded-2xl bg-deep p-3.5">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-panel">
          <BotIcon aria-hidden="true" className="size-6 text-lamp" />
        </span>
        <div className="min-w-0 flex-1 leading-snug">
          <h3 className="font-bold">Beat the Bot</h3>
          <p className="text-sm text-mute">{says(pick, mine)}</p>
        </div>
        {streak >= 2 && (
          <p className="flex items-center gap-1 rounded-full bg-lamp px-2.5 py-1 text-sm font-bold text-on-light">
            <Flame aria-hidden="true" className="size-4" />
            {streak}
            <span className="sr-only"> right in a row</span>
          </p>
        )}
      </div>
      {pick && mine && <Odds pick={pick} />}
      {played > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-3">
            <Score who="You" points={duel.me} ahead={duel.me > duel.bot} />
            <span className="text-sm text-mute">
              {`${played} ${played === 1 ? 'over' : 'overs'} this match`}
            </span>
            <Score who="Bot" points={duel.bot} ahead={duel.bot > duel.me} end />
          </div>
          {duel.me > duel.bot && (
            <button
              type="button"
              onClick={() => void shareCard(boast(duel.me, duel.bot, played, newest.state))}
              className="mt-1 inline-flex min-h-11 items-center gap-2 font-semibold underline underline-offset-4"
            >
              <Share2 aria-hidden="true" className="size-4" /> You are ahead. Tell someone
            </button>
          )}
          <ol aria-label="Over by over" className="mt-2 flex flex-wrap gap-1.5">
            {duel.overs.slice(-10).map(({ innings, over, me, bot: its }) => (
              <li
                key={`${innings}-${over}`}
                className={cn(
                  'grid h-9 min-w-13 place-items-center rounded-lg px-2 text-sm font-bold tabular-nums',
                  me > its ? 'bg-team text-on-light' : 'bg-panel',
                  me < its && 'text-mute',
                )}
              >
                <span className="sr-only">{`Over ${over + 1}: you ${me}, the Bot ${its}. `}</span>
                <span aria-hidden="true">{`${me}–${its}`}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function boast(me: number, its: number, overs: number, state: MatchState): Card {
  const innings = currentInnings(state);
  const batting = teamById(innings.battingTeamId);
  return {
    word: `${me}–${its}`,
    title: 'I am beating the Bot',
    line: `${overs} ${overs === 1 ? 'over' : 'overs'} predicted this match. Think you can do better?`,
    score: `${innings.runs}/${innings.wickets}`,
    notes: [
      `${batting.name}, ${formatOvers(innings.legalBalls)} overs`,
      `v ${teamById(innings.bowlingTeamId).name}`,
    ],
    colour: batting.color,
  };
}

function says(pick: BotPick | null, mine: Bucket | null): string {
  if (!pick) return 'It plays every over, and starts again with the next match.';
  if (!mine) return `It has picked over ${pick.over + 1} already. Make your pick to see it.`;
  return mine === pick.bucket
    ? `It went for ${pretty(pick.bucket)} too.`
    : `It went for ${pretty(pick.bucket)}. One of you is wrong.`;
}

/** What the bot expects, from playing the over out hundreds of times when it opened. */
function Odds({ pick }: { pick: BotPick }) {
  return (
    <dl className="mt-3 grid gap-1.5">
      {BUCKETS.map((bucket) => {
        const percent = Math.round(pick.odds[bucket] * 100);
        return (
          <div key={bucket} className="grid grid-cols-[44px_1fr_40px] items-center gap-2 text-sm">
            <dt className={cn('tabular-nums', bucket !== pick.bucket && 'text-mute')}>
              {pretty(bucket)}
            </dt>
            <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-panel">
              <motion.span
                className={cn(
                  'block h-full origin-left rounded-full',
                  bucket === pick.bucket ? 'bg-lamp' : 'bg-mute/50',
                )}
                style={{ width: `${percent}%` }}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.5, ease: 'easeOut' }}
              />
            </span>
            <dd className="text-right tabular-nums">{`${percent}%`}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function Score({
  who,
  points,
  ahead,
  end = false,
}: {
  who: string;
  points: number;
  ahead: boolean;
  end?: boolean;
}) {
  return (
    <p className={cn('flex items-baseline gap-2', end && 'flex-row-reverse')}>
      <span className="text-mute">{who}</span>
      <b className={cn('numerals text-[34px] font-extrabold', ahead ? 'text-lamp' : 'text-ink')}>
        <NumberFlow value={points} />
      </b>
    </p>
  );
}
