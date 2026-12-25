import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { useLive } from '@/lib/live';
import { useReel } from '@/lib/reel';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { Skeleton } from '@/ui/states';
import { Commentary } from './Commentary';
import { KIND_COLOURS, kindOf, symbolOf } from './symbols';

const STEP = 30;

export function Feed() {
  const view = useLive((live) => live.view);
  const [count, setCount] = useState(STEP);
  const play = useReel((reel) => reel.play);
  if (!view) {
    return (
      <div className="grid gap-3">
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-12" />
        ))}
      </div>
    );
  }
  const balls = view.balls.slice(-count).reverse();

  return (
    <>
      <ol>
        <AnimatePresence initial={false}>
          {balls.map((ball) => {
            const kind = kindOf(ball);
            const loud = kind === 'wicket' || kind === 'six' || kind === 'four';
            return (
              <motion.li
                key={ball.seq}
                initial={{ opacity: 0, y: -14 }}
                animate={{ opacity: 1, y: 0 }}
                className="grid grid-cols-[42px_40px_1fr] items-start gap-2.5 border-b border-line py-3"
              >
                <span className="text-mute tabular-nums">{ball.label}</span>
                <button
                  type="button"
                  aria-label={`Replay ball ${ball.label}, ${ball.symbol === '.' ? 'no run' : ball.symbol}`}
                  onClick={() => play([ball])}
                  className={cn(
                    'numerals min-h-8 rounded-md text-center text-[21px] transition hover:scale-110',
                    KIND_COLOURS[kind],
                  )}
                >
                  {symbolOf(ball)}
                </button>
                <Commentary ball={ball} className={cn(loud && 'font-bold')} />
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
      {count < view.balls.length && (
        <Button look="outline" className="mt-4 w-full" onClick={() => setCount(count + STEP * 2)}>
          Show earlier balls
        </Button>
      )}
    </>
  );
}
