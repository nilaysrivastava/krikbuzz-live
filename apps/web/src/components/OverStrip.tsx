import { motion } from 'motion/react';
import { useLive } from '@/lib/live';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/ui/states';
import { Commentary } from './Commentary';
import { KIND_COLOURS, kindOf, symbolOf } from './symbols';

/** The balls of the current over, with empty places for those still to come. */
export function OverStrip() {
  const view = useLive((live) => live.view);
  const last = view?.balls.at(-1);
  if (!view || !last) return <Skeleton className="h-24" />;
  const over = view.balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const runs = over.reduce((sum, ball) => sum + ball.runs, 0);
  const left = Math.max(0, 6 - over.filter((ball) => ball.isLegal).length);

  return (
    <>
      <h2 className="mb-2.5 flex justify-between text-lg font-extrabold">
        {`Over ${last.over + 1}`}
        <span className="sr-only">, </span>
        <span className="font-medium text-mute">{`${runs} ${runs === 1 ? 'run' : 'runs'}`}</span>
      </h2>
      <ol className="flex flex-wrap gap-2">
        {over.map((ball) => (
          <motion.li
            key={ball.seq}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 420, damping: 22 }}
            className={cn(
              'numerals grid h-[min(46px,12.6vw)] min-w-[min(46px,12.6vw)] place-items-center rounded-full px-1.5 text-[23px] lg:h-[54px] lg:min-w-[54px]',
              KIND_COLOURS[kindOf(ball)],
              kindOf(ball) === 'six' && 'shadow-[0_0_22px_#fff3cf66]',
            )}
          >
            {symbolOf(ball)}
          </motion.li>
        ))}
        {Array.from({ length: left }, (_, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: identical empty places
            key={index}
            aria-hidden="true"
            className="size-[min(46px,12.6vw)] rounded-full border-2 border-dashed border-line lg:size-[54px]"
          />
        ))}
      </ol>
      {/* Room for the longest line, so the page does not jump with every ball. */}
      <div className="mt-3 min-h-[3lh] text-[17px] leading-snug lg:min-h-[2lh]">
        <Commentary ball={last} />
      </div>
    </>
  );
}
