import { resultText, teamById } from '@krikbuzz/engine';
import { Split } from 'lucide-react';
import { motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { useWhatIf } from '@/lib/ask-what-if';
import type { Ball } from '@/lib/match';
import { cn } from '@/lib/utils';
import {
  asItWas,
  CHANGES,
  type Change,
  firstThought,
  happened,
  ifItHadBeen,
  momentOf,
  type Outlook,
} from '@/lib/what-if';
import { Button } from '@/ui/button';
import { Sheet } from '@/ui/sheet';
import { Commentary } from './Commentary';
import { KIND_COLOURS, kindOf, symbolOf } from './symbols';

const NAMES: Record<Change, string> = {
  dot: 'No run',
  one: 'One run',
  four: 'Four',
  six: 'Six',
  wicket: 'Out',
};
/** A smaller change than this is within what chance alone moves the forecast by. */
const WORTH_SAYING = 4;

/** Change one ball, and see how the match would have looked. */
export function WhatIf() {
  const { moment, close } = useWhatIf();
  const ball = moment?.balls.at(-1);
  return (
    <Sheet
      open={moment !== null}
      onClose={close}
      title="What if?"
      description="Change this ball, and we play out the rest of the match 1,000 times."
    >
      {moment && ball && (
        <Changed key={ball.seq} ball={ball} balls={moment.balls} overs={moment.overs} />
      )}
    </Sheet>
  );
}

function Changed({ ball, balls, overs }: { ball: Ball; balls: Ball[]; overs: number }) {
  const real = happened(ball);
  const [change, setChange] = useState<Change>(() => firstThought(ball));
  const now = useMemo(() => momentOf(balls, overs), [balls, overs]);
  const was = useMemo(() => now && asItWas(now), [now]);
  const would = useMemo(() => now && ifItHadBeen(change, now), [change, now]);
  if (!was || !would) return <p>This ball cannot be changed.</p>;
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-[44px_1fr] items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'numerals grid min-h-11 place-items-center rounded-lg text-[24px]',
            KIND_COLOURS[kindOf(ball)],
          )}
        >
          {symbolOf(ball)}
        </span>
        <div>
          <p className="text-sm text-mute">
            {`${ball.innings === 1 ? 'First innings' : 'Chase'}, ball ${ball.label}`}
          </p>
          <Commentary ball={ball} />
        </div>
      </div>
      <h3 className="text-[22px] leading-tight font-extrabold">{questionFor(ball, change)}</h3>
      {/* biome-ignore lint/a11y/useSemanticElements: buttons that act at once, not a form fieldset */}
      <div role="group" aria-label="Change the ball to" className="grid grid-cols-5 gap-1.5">
        {CHANGES.map((one) => (
          <button
            key={one}
            type="button"
            disabled={one === real}
            aria-pressed={one === change}
            onClick={() => setChange(one)}
            className={cn(
              'min-h-12 rounded-xl px-1 text-[15px] leading-tight font-bold transition enabled:active:scale-95',
              one === change ? 'bg-lamp text-on-light' : 'bg-panel enabled:hover:bg-line',
              one === real && 'text-mute line-through opacity-60',
            )}
          >
            {NAMES[one]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4" aria-live="polite">
        <Bar title="As it happened" outlook={was} />
        <Bar title="What if" outlook={would} strong />
        <p className="font-semibold">{sayIt(was, would)}</p>
      </div>
      <p className="text-sm text-mute">
        Both are the chances right after this ball. Whatever was bowled since then does not count.
      </p>
    </div>
  );
}

function Bar({ title, outlook, strong }: { title: string; outlook: Outlook; strong?: boolean }) {
  const sides = Object.entries(outlook.chance).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div>
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span className={cn(strong ? 'font-bold' : 'text-mute')}>{title}</span>
        {outlook.total !== null && (
          <span className="text-mute">{`Heading for about ${outlook.total}`}</span>
        )}
      </p>
      <div aria-hidden="true" className={cn('mt-1.5 flex gap-1', strong ? 'h-3.5' : 'h-2')}>
        {sides.map(([id, percent]) => (
          <motion.span
            key={id}
            className="rounded-full"
            style={{ background: teamById(id).color, opacity: strong ? 1 : 0.55 }}
            initial={false}
            animate={{ flexGrow: Math.max(percent, 1.5) }}
            transition={{ type: 'spring', stiffness: 120, damping: 18 }}
          />
        ))}
      </div>
      <p className={cn('mt-1.5 flex justify-between gap-3', !strong && 'text-mute')}>
        {sides.map(([id, percent]) => (
          <span key={id}>
            {`${teamById(id).name} `}
            <b
              className={cn('numerals', strong ? 'text-[24px]' : 'text-[18px]')}
            >{`${percent}%`}</b>
          </span>
        ))}
      </p>
    </div>
  );
}

function questionFor(ball: Ball, change: Change): string {
  if (ball.wicket) {
    const out = ball.wicket.batter.name;
    if (change === 'dot') return `What if ${out} had survived?`;
    return `What if ${ball.batter.name} had hit ${change === 'one' ? 'a single' : `a ${change}`} instead?`;
  }
  switch (change) {
    case 'wicket':
      return `What if ${ball.batter.name} had been out?`;
    case 'dot':
      return 'What if there had been no run?';
    case 'one':
      return 'What if it had been a single?';
    default:
      return `What if it had gone for ${change}?`;
  }
}

/** The difference in one sentence. */
function sayIt(was: Outlook, would: Outlook): string {
  if (would.state.status === 'complete') {
    return `That would have ended the match there and then. ${resultText(would.state)}.`;
  }
  const [id, by] = Object.keys(would.chance)
    .map((team) => [team, (would.chance[team] ?? 0) - (was.chance[team] ?? 0)] as const)
    .reduce((most, one) => (one[1] > most[1] ? one : most));
  if (by < WORTH_SAYING) return 'It would hardly have changed a thing.';
  return `${teamById(id).name} would have had a ${would.chance[id]}% chance instead of ${was.chance[id]}%.`;
}

/** Opens the question for a ball of the match on the page. */
export function WhatIfButton({
  ball,
  className,
  before,
}: {
  ball: Ball;
  className?: string;
  before?: () => void;
}) {
  const ask = useWhatIf((whatIf) => whatIf.ask);
  return (
    <Button
      look="quiet"
      className={cn('px-3', className)}
      onClick={() => {
        before?.();
        ask(ball);
      }}
    >
      <Split aria-hidden="true" className="size-4.5" />
      What if?
    </Button>
  );
}
