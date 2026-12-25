import { currentInnings, projectedScore, teamById } from '@krikbuzz/engine';
import NumberFlow from '@number-flow/react';
import { TrendingUp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLive } from '@/lib/live';
import { type MatchView, swingOf } from '@/lib/match';
import { cn } from '@/lib/utils';

const SIDES = ['comets', 'tuskers'].map(teamById);
/** A smaller change than this is within what chance alone moves the forecast by. */
const WORTH_SAYING = 4;

/** Who is likely to win, as a tug of war between the two colours. */
export function WinChance() {
  const view = useLive((live) => live.view);
  const chance = view?.balls.at(-1)?.winChance;
  if (!view || !chance) return null;
  const swing = swingOf(view.balls, view.balls.length - 1);
  const [left, right] = SIDES.map((team) => ({ ...team, percent: chance[team.id] ?? 50 }));
  if (!left || !right) return null;

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <Side {...left} />
        <div className="grid justify-items-center gap-1 pb-1 text-center">
          <h2 className="text-sm text-mute">Win chance</h2>
          <div className="h-6">
            <AnimatePresence mode="wait">
              {swing && swing.by >= WORTH_SAYING && (
                <motion.p
                  key={view.lastSeq}
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                  style={{ background: teamById(swing.to).color }}
                  className="flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-bold whitespace-nowrap text-on-light"
                >
                  <TrendingUp aria-hidden="true" className="size-4" />
                  {`${teamById(swing.to).name.split(' ').at(-1)} +${swing.by}`}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
        <Side {...right} end />
      </div>
      <div aria-hidden="true" className="relative mt-1.5 flex h-3 gap-1">
        {[left, right].map(({ id, percent, color }) => (
          <motion.span
            key={id}
            className="rounded-full"
            style={{ background: color, boxShadow: `0 0 18px ${color}55` }}
            initial={false}
            animate={{ flexGrow: Math.max(percent, 1.5) }}
            transition={{ type: 'spring', stiffness: 120, damping: 18 }}
          />
        ))}
      </div>
      <p className="mt-2 text-sm text-mute">
        {heading(view)}We play out the rest of the match 1,000 times after every ball, and count who
        wins.
      </p>
    </div>
  );
}

/** In the first innings there is no target to look at, so say where the total is heading. */
function heading({ state, lastSeq }: MatchView): string {
  const innings = currentInnings(state);
  if (innings.number !== 1 || innings.legalBalls === 0) return '';
  const { runs } = projectedScore(state, lastSeq);
  return `${teamById(innings.battingTeamId).name} are heading for about ${Math.round(runs)}. `;
}

function Side({ name, percent, end = false }: { name: string; percent: number; end?: boolean }) {
  return (
    <p className={cn('leading-tight', end && 'text-right')}>
      <span className="block text-sm text-mute">{name}</span>
      <b className="numerals text-[40px] font-extrabold">
        <NumberFlow value={percent} suffix="%" />
      </b>
    </p>
  );
}
