import { AnimatePresence, motion } from 'motion/react';
import { useLive } from '@/lib/live';
import type { Ball } from '@/lib/match';
import { cn } from '@/lib/utils';
import { describe } from './symbols';

/**
 * The line for one ball. It starts as the one written by code, which comes with the ball, and may
 * change once to the livelier one from the model. That one is marked, so fans know who wrote it.
 */
export function Commentary({ ball, className }: { ball: Ball; className?: string }) {
  const later = useLive((live) => live.lines[ball.seq]);
  // During a release, a page can be newer than the server and get balls with no line.
  const text = later ?? ball.commentary ?? describe(ball);
  const byAi = later !== undefined || ball.commentaryBy === 'ai';
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.p
        key={text}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className={cn('leading-snug', className)}
      >
        {text}
        {byAi && (
          <span className="ml-1.5 inline-block rounded bg-line px-1 py-px align-middle text-xs font-bold text-mute">
            AI<span className="sr-only"> commentary</span>
          </span>
        )}
      </motion.p>
    </AnimatePresence>
  );
}
